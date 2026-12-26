import { describe, expect, test } from "bun:test";

import { PublicCliError } from "../src/errors.ts";
import { ConnectorClientError } from "../src/mcp/client.ts";
import * as f from "../src/finance-key/formats.ts";
import { DeviceKeyStore, type SecretBackend } from "../src/finance-key/keystore.ts";
import { explainGrantRefusal, grantDevice, listWaitingDevices, waitingDevicesText, withoutGrantMaterial } from "../src/finance-key/grant.ts";
import { assertKeyOptionTaken } from "../src/commands/finance-connector.ts";
import vectors from "./fixtures/finance-crypto-vectors.json" with { type: "json" };

// Contract finance-key-grant-cli v1 § 3, § 5, § 6 and § 8 (T1 for the command, T2, T3):
// `comvenio finance grant` gives a waiting device access to the club key.

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Call = { action_id: string; input: Record<string, Json> };

const CLUB_SECRET = f.utf8(JSON.stringify({ v: 1, club_id: vectors.club_id, sk: vectors.club_sk_pkcs8, dek: vectors.dek }));
const OWN_GRANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TARGET_USER = "12121212-1212-4212-8212-121212121212";
const TARGET_DEVICE = "DDDDDDDD-dddd-4ddd-8ddd-dddddddddddd";

function memoryBackend(): SecretBackend {
  const entries = new Map<string, string>();
  return {
    async get(name) { return entries.get(name) ?? null; },
    async set(name, value) { entries.set(name, value); },
    async delete(name) { return entries.delete(name); },
  };
}

function refusal(code: string, detail?: string): ConnectorClientError {
  return new ConnectorClientError("abgelehnt", { error: code.toLowerCase(), code, ...(detail ? { detail } : {}) });
}

/** This CLI paired and granted (its own grant seals the club secret), plus a waiting target device. */
async function scene() {
  const backend = memoryBackend();
  const store = new DeviceKeyStore("dev", () => backend);
  const own = await f.generateDeviceKey();
  const ownDevice = "0b7c2f7e-1111-4a2b-9c3d-222233334444";
  await store.save({ v: 1, device_id: ownDevice, user_id: null, sk: f.b64u(own.privatePkcs8), public_key: f.b64u(own.publicKey), label: "CLI · Kasse" });
  const ownWrapped = f.b64u(await f.seal(own.publicKey, CLUB_SECRET, f.deviceInfo(ownDevice), f.grantAad(OWN_GRANT)));
  const target = await f.generateDeviceKey();
  const waiting = { id: TARGET_DEVICE, user_id: TARGET_USER, kind: "browser", label: "Browser Prüfer", public_key: f.b64u(target.publicKey), created_at: "2026-12-15T08:00:00+00:00" };
  const calls: Call[] = [];
  const client = {
    async callAction(call: Call) {
      calls.push(call);
      if (call.input.operation === "waiting_devices") return { result: { waiting_devices: [waiting] } };
      if (call.input.operation === "grant_mine") return { result: { grants: [{ id: OWN_GRANT, kind: "device", wrapped: ownWrapped }] } };
      if (call.input.operation === "unlock") return { result: { unlocked_until: "2026-12-15T10:00:00+00:00", deferred_pending: 0 } };
      throw new Error(`unerwartet: ${String(call.input.operation)}`);
    },
  };
  return { store, target, waiting, calls, client, ownWrapped };
}

describe("T2: the grant opens like a grant of the web app (seal → openSealed)", () => {
  test("the target device opens the club secret with info fin-device-v1|<id> and aad grant:<grant_id>", async () => {
    const { store, target, calls, client } = await scene();
    const writes: Record<string, Json>[] = [];
    const result = await grantDevice(client as never, async (_action, input) => { writes.push(input); return { result: { id: input.grant_id as string, kind: "device" } }; }, store, TARGET_DEVICE);
    expect(writes).toHaveLength(1);
    const sent = writes[0]!;
    expect(Object.keys(sent).sort()).toEqual(["device_id", "grant_id", "operation", "user_id", "wrapped"]);
    expect(sent).toMatchObject({ operation: "grant_add", user_id: TARGET_USER, device_id: TARGET_DEVICE });
    // The web app's literal values (web-page financeCrypto/formats.ts: deviceInfo, grantAad).
    const info = new TextEncoder().encode(`fin-device-v1|${TARGET_DEVICE.toLowerCase()}`);
    const aad = new TextEncoder().encode(`grant:${String(sent.grant_id).toLowerCase()}`);
    const opened = await f.openSealed(await f.loadPrivate(target.privatePkcs8), f.unb64u(sent.wrapped as string), info, aad);
    expect(opened).toEqual(CLUB_SECRET);
    // Bound to its grant: another grant id does not open it.
    await expect(f.openSealed(await f.loadPrivate(target.privatePkcs8), f.unb64u(sent.wrapped as string), info, f.grantAad(OWN_GRANT))).rejects.toThrow("does not open");
    expect((sent.wrapped as string).length).toBeLessThanOrEqual(4096);
    // The giver opened its own grant and unlocked before the grant was sent.
    expect(calls.map((c) => c.input.operation)).toEqual(["waiting_devices", "grant_mine", "unlock"]);
    expect(result).toMatchObject({ granted: true, device_id: TARGET_DEVICE, user_id: TARGET_USER, label: "Browser Prüfer" });
  });

  test("a grant of the web app (same format) opens with the CLI's openSealed", async () => {
    const device = await f.generateDeviceKey();
    const grant = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const wrapped = await f.seal(device.publicKey, CLUB_SECRET, f.deviceInfo(vectors.device_id), f.grantAad(grant));
    expect(wrapped[0]).toBe(0x02);
    expect(wrapped.length).toBe(1 + 65 + 12 + CLUB_SECRET.length + 16);
    expect(await f.openSealed(await f.loadPrivate(device.privatePkcs8), wrapped, f.deviceInfo(vectors.device_id), f.grantAad(grant))).toEqual(CLUB_SECRET);
  });
});

describe("T3: neither the club secret nor wrapped in any output", () => {
  test("answer and text output (also --json) carry neither value — also when the answer echoes them", async () => {
    const { store, client, calls } = await scene();
    let wrapped = "";
    const echo = async (_action: string, input: Record<string, Json>) => {
      wrapped = input.wrapped as string;
      return { result: { id: input.grant_id as string, kind: "device", user_id: TARGET_USER, device_id: TARGET_DEVICE, wrapped, note: `x${wrapped}y` } };
    };
    const result = await grantDevice(client as never, echo, store, TARGET_DEVICE);
    const secret = calls.find((c) => c.input.operation === "unlock")!.input.secret as string;
    const printed = [JSON.stringify(result, null, 2), JSON.stringify(result)];
    for (const text of printed) {
      expect(text).not.toContain(wrapped);
      expect(text).not.toContain(secret);
      expect(text).not.toContain(new TextDecoder().decode(CLUB_SECRET));
    }
  });

  test("with --no-confirm the preview is shown without wrapped", async () => {
    const { store, client } = await scene();
    let wrapped = "";
    const preview = async (_action: string, input: Record<string, Json>) => {
      wrapped = input.wrapped as string;
      return { confirmation_required: true, idempotency_key: "k", result: { confirmation_required: true, preview: { preview_id: "p", confirmation_token: "t", input: { wrapped } } } };
    };
    const result = await grantDevice(client as never, preview, store, TARGET_DEVICE);
    expect(result).toMatchObject({ granted: false, confirmation_required: true, idempotency_key: "k" });
    expect(JSON.stringify(result)).not.toContain(wrapped);
  });

  test("an error carries neither value", async () => {
    const { store, client } = await scene();
    let wrapped = "";
    const error = await grantDevice(client as never, async (_a, input) => { wrapped = input.wrapped as string; throw refusal("PERMISSION_DENIED", "grant_manage_required"); }, store, TARGET_DEVICE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PublicCliError);
    expect(`${(error as Error).message} ${(error as PublicCliError).detail}`).not.toContain(wrapped);
  });

  test("withoutGrantMaterial removes the keys and every string that contains a value", () => {
    expect(withoutGrantMaterial({ a: "ok", wrapped: "W", secret: "S", nested: [{ text: "..W.." }] }, ["W"])).toEqual({ a: "ok", nested: [{ text: "[entfernt]" }] });
  });

  test("the list shows person, label, kind and id — no public key", async () => {
    const { client, waiting } = await scene();
    const listed = await listWaitingDevices(client as never);
    expect(listed).toEqual({ waiting_devices: [{ id: TARGET_DEVICE, user_id: TARGET_USER, label: "Browser Prüfer", kind: "browser", created_at: "2026-12-15T08:00:00+00:00" }], next: "comvenio finance grant --device <id>" });
    const text = waitingDevicesText(listed);
    expect(text).toContain(TARGET_USER);
    expect(text).toContain("Browser Prüfer");
    expect(text).toContain("Browser");
    expect(text).toContain(TARGET_DEVICE);
    expect(text + JSON.stringify(listed)).not.toContain(waiting.public_key);
    expect(waitingDevicesText({ waiting_devices: [] })).toContain("Kein Gerät wartet");
  });
});

describe("T1 (command): the device of the list, refusals without a second try (A4)", () => {
  test("a device that is not waiting: nothing opened, nothing sent", async () => {
    const { store, client, calls } = await scene();
    const writes: unknown[] = [];
    const error = await grantDevice(client as never, async (_a, input) => { writes.push(input); return {}; }, store, "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee").catch((e: unknown) => e);
    expect((error as PublicCliError).code).toBe("NOT_FOUND");
    expect((error as PublicCliError).detail).toContain("comvenio finance grant");
    expect(calls.map((c) => c.input.operation)).toEqual(["waiting_devices"]);
    expect(writes).toHaveLength(0);
  });

  test("no UUID: refused before any call", async () => {
    const { store, client, calls } = await scene();
    const error = await grantDevice(client as never, async () => ({}), store, "geraet").catch((e: unknown) => e);
    expect((error as PublicCliError).code).toBe("USAGE_ERROR");
    expect(calls).toHaveLength(0);
  });

  for (const [code, detail, publicCode, words] of [
    ["PERMISSION_DENIED", "grant_manage_required", "PERMISSION_DENIED", "Kassier"],
    ["PERMISSION_DENIED", "target_has_no_finance_right", "PERMISSION_DENIED", "audit-assignment"],
    ["CONFLICT", "finance_locked", "CONFLICT", "wiederholen"],
    ["CONFLICT", "club_encryption_not_set_up", "CONFLICT", "Finance Hub"],
    ["NOT_FOUND", "device_not_waiting", "NOT_FOUND", "comvenio finance grant"],
    // finance-audit-assignment v2.2 § 5 no. 3: a removed, foreign or unknown device.
    ["VALIDATION_FAILED", "device_unknown", "VALIDATION_FAILED", "comvenio finance grant"],
  ] as const) {
    test(`${detail}: one grant_add, then the next step`, async () => {
      const { store, client } = await scene();
      const writes: Record<string, Json>[] = [];
      const error = await grantDevice(client as never, async (_a, input) => { writes.push(input); throw refusal(code, detail); }, store, TARGET_DEVICE).catch((e: unknown) => e);
      expect(writes).toHaveLength(1);
      expect(error).toBeInstanceOf(PublicCliError);
      expect((error as PublicCliError).code).toBe(publicCode);
      expect(`${(error as Error).message} ${(error as PublicCliError).detail}`).toContain(words);
    });
  }

  test("other refusals stay as they are", () => {
    const other = refusal("CONFLICT", "grant_exists");
    expect(explainGrantRefusal(other)).toBe(other);
  });

  test("a refused unlock sends no grant", async () => {
    const { store, client } = await scene();
    const failing = { async callAction(call: Call) { if (call.input.operation === "unlock") throw refusal("CONFLICT", "unlock_invalid"); return client.callAction(call); } };
    const writes: unknown[] = [];
    const error = await grantDevice(failing as never, async (_a, input) => { writes.push(input); return {}; }, store, TARGET_DEVICE).catch((e: unknown) => e);
    expect((error as PublicCliError).code).toBe("CONFLICT");
    expect(writes).toHaveLength(0);
  });

  test("--idempotency-key is refused for finance grant", () => {
    expect(() => assertKeyOptionTaken("grant", { idempotencyKey: "12345678-1234-4234-8234-123456789012" })).toThrow("finance grant");
  });
});
