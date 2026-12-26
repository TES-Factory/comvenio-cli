import { describe, expect, test } from "bun:test";

import { PublicCliError } from "../src/errors.ts";
import { ConnectorClientError } from "../src/mcp/client.ts";
import * as f from "../src/finance-key/formats.ts";
import { DeviceKeyStore, type SecretBackend } from "../src/finance-key/keystore.ts";
import { ensureFinanceUnlocked, explainKeyRefusal, keyStatus, pairDevice, unlockIfSetUp, unpairDevice } from "../src/finance-key/unlock.ts";
import { FINANCE_KEY_ACTIONS } from "../src/commands/finance.ts";
import vectors from "./fixtures/finance-crypto-vectors.json" with { type: "json" };

// Datenhoheit Stufe 2 in the CLI (R-06, D-04, D-08, AK-08/TC-08). The vectors come
// from finance-service app/crypto/formats.py (same file as web-page's formats test).

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Call = { action_id: string; input: Record<string, Json> };

function memoryBackend(): SecretBackend & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    async get(name) { return entries.get(name) ?? null; },
    async set(name, value) { entries.set(name, value); },
    async delete(name) { return entries.delete(name); },
  };
}

function refusal(code: string, detail?: string): ConnectorClientError {
  return new ConnectorClientError("abgelehnt", { error: code.toLowerCase(), code, ...(detail ? { detail } : {}) });
}

async function pairedStore() {
  const backend = memoryBackend();
  const store = new DeviceKeyStore("dev", () => backend);
  const key = await f.generateDeviceKey();
  const deviceId = "0b7c2f7e-1111-4a2b-9c3d-222233334444";
  await store.save({ v: 1, device_id: deviceId, user_id: null, sk: f.b64u(key.privatePkcs8), public_key: f.b64u(key.publicKey), label: "CLI · test" });
  return { store, backend, key, deviceId };
}

describe("Formate (Testvektoren aus Python)", () => {
  test("öffnet einen versiegelten Betrag mit dem Vereinsschlüssel", async () => {
    const sk = await f.loadPrivate(f.unb64u(vectors.club_sk_pkcs8));
    const pt = await f.openSealed(sk, f.unb64u(vectors.sealed_amount), f.sealInfo(vectors.club_id), f.valueAad(vectors.club_id, "booking_entries", "revenue_cents"));
    expect(new TextDecoder().decode(pt)).toBe("98765");
  });

  test("öffnet eine Mitgliedskopie mit dem Geräteschlüssel", async () => {
    const sk = await f.loadPrivate(f.unb64u(vectors.device_sk_pkcs8));
    const pt = await f.openSealed(sk, f.unb64u(vectors.member_copy), f.memberInfo(vectors.device_id), f.utf8("expense:abc"));
    expect(JSON.parse(new TextDecoder().decode(pt))).toEqual({ title: "Kreide" });
  });

  test("HKDF wie in Python, mit und ohne Salz", async () => {
    const ikm = f.unb64u(vectors.hkdf_ikm);
    expect(f.b64u(await f.hkdf(ikm, f.utf8(vectors.hkdf_info), f.unb64u(vectors.hkdf_salt)))).toBe(vectors.hkdf_out);
    expect(f.b64u(await f.hkdf(ikm, f.utf8("fin-seal-v1|x")))).toBe(vectors.hkdf_nosalt_out);
  });

  test("falsche AAD öffnet nicht", async () => {
    const sk = await f.loadPrivate(f.unb64u(vectors.device_sk_pkcs8));
    await expect(f.openSealed(sk, f.unb64u(vectors.member_copy), f.memberInfo(vectors.device_id), f.utf8("expense:x"))).rejects.toThrow("does not open");
  });
});

describe("Geräteschlüssel im Schlüsselbund", () => {
  test("liegt nur im Schlüsselbund, je Profil und Umgebung", async () => {
    const { backend } = await pairedStore();
    expect([...backend.entries.keys()]).toEqual(["default|dev"]);
  });

  test("ohne Schlüsselbund kein Schlüssel und kein Ausweichen auf eine Datei", async () => {
    const store = new DeviceKeyStore("dev", () => { throw new Error("libsecret fehlt"); });
    const error = await store.save({ v: 1, device_id: null, user_id: null, sk: "x", public_key: "y", label: "z" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PublicCliError);
    expect((error as PublicCliError).code).toBe("CONFIG_INVALID");
    expect((error as PublicCliError).detail).toContain("auch nicht in einer Datei");
  });

  test("ein Schlüsselbund, der den Eintrag verliert, gilt nicht als gekoppelt", async () => {
    const backend = memoryBackend();
    backend.set = async () => undefined;
    const store = new DeviceKeyStore("dev", () => backend);
    await expect(store.save({ v: 1, device_id: null, user_id: null, sk: "x", public_key: "y", label: "z" })).rejects.toThrow("Schlüsselbund");
  });
});

describe("Entsperren vor jedem finance-Befehl (D-08, AK-08)", () => {
  test("holt den Gerätezugang, öffnet ihn lokal und entsperrt mit dem Vereinsgeheimnis", async () => {
    const { store, key, deviceId } = await pairedStore();
    const secret = f.utf8(JSON.stringify({ v: 1, club_id: vectors.club_id, sk: vectors.club_sk_pkcs8, dek: vectors.dek }));
    const grantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const wrapped = await f.seal(key.publicKey, secret, f.deviceInfo(deviceId), f.grantAad(grantId));
    const calls: Call[] = [];
    const client = {
      async callAction(input: Call) {
        calls.push(input);
        if (input.input.operation === "grant_mine") return { result: { grants: [{ id: grantId, kind: "device", wrapped: f.b64u(wrapped) }] } };
        return { result: { unlocked_until: "2026-12-05T15:00:00+00:00", deferred_pending: 0 } };
      },
    };
    const result = await ensureFinanceUnlocked(client as never, store);
    expect(result).toEqual({ unlocked_until: "2026-12-05T15:00:00+00:00" });
    expect(calls.map((c) => c.input.operation)).toEqual(["grant_mine", "unlock"]);
    expect(calls[0]!.input.device_id).toBe(deviceId);
    expect(calls[1]!.action_id).toBe("cai.finance.40.crypto");
    expect(f.unb64u(calls[1]!.input.secret as string)).toEqual(secret);
    // The answer carries only the time — never the secret.
    expect(JSON.stringify(result)).not.toContain(calls[1]!.input.secret as string);
  });

  test("ohne Kopplung kein Aufruf, sondern der Weg zu „finance pair“", async () => {
    const store = new DeviceKeyStore("dev", () => memoryBackend());
    const calls: Call[] = [];
    const error = await ensureFinanceUnlocked({ async callAction(c: Call) { calls.push(c); return {}; } } as never, store).catch((e: unknown) => e);
    expect((error as PublicCliError).code).toBe("CONFLICT");
    expect((error as PublicCliError).detail).toContain("comvenio finance pair");
    expect(calls).toHaveLength(0);
  });

  test("ohne Zugang des Geräts: wer ihn gibt und mit welchem Befehl, kein Entsperren", async () => {
    const { store } = await pairedStore();
    const calls: Call[] = [];
    const client = { async callAction(c: Call) { calls.push(c); throw refusal("NOT_FOUND"); } };
    const error = await ensureFinanceUnlocked(client as never, store).catch((e: unknown) => e);
    expect((error as PublicCliError).message).toContain("noch keinen Zugang");
    // Only the club admin sees that part of the web app: the command comes first (B-2026-12-22-28-387).
    const record = await store.load();
    expect((error as PublicCliError).detail).toContain(`Kassier oder der Vereinsadmin: mit „comvenio finance grant --device ${record!.device_id}“`);
    expect((error as PublicCliError).detail).toContain("der Vereinsadmin auch in der Web-App");
    const status = await keyStatus({ async callAction(c: Call) { if (c.input.operation === "status") return { set_up: true, unlocked: false }; throw refusal("NOT_FOUND"); } } as never, store);
    expect(status.next).toContain(`comvenio finance grant --device ${record!.device_id}`);
    expect(calls.map((c) => c.input.operation)).toEqual(["grant_mine"]);
  });

  test("ein Zugang für einen anderen Schlüssel öffnet nicht und wird nicht gesendet", async () => {
    const { store, deviceId } = await pairedStore();
    const other = await f.generateDeviceKey();
    const wrapped = await f.seal(other.publicKey, f.utf8("x"), f.deviceInfo(deviceId), f.grantAad("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"));
    const calls: Call[] = [];
    const client = { async callAction(c: Call) { calls.push(c); return { result: { grants: [{ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", wrapped: f.b64u(wrapped) }] } }; } };
    const error = await ensureFinanceUnlocked(client as never, store).catch((e: unknown) => e);
    expect((error as PublicCliError).message).toContain("nicht öffnen");
    expect(calls.map((c) => c.input.operation)).toEqual(["grant_mine"]);
  });

  test("423 finance_locked und 409 club_encryption_not_set_up werden zum nächsten Schritt", () => {
    const locked = explainKeyRefusal(refusal("CONFLICT", "finance_locked")) as PublicCliError;
    expect(locked.code).toBe("CONFLICT");
    expect(locked.message).toContain("gesperrt");
    const notSetUp = explainKeyRefusal(refusal("CONFLICT", "club_encryption_not_set_up")) as PublicCliError;
    expect(notSetUp.detail).toContain("Finance Hub");
    const other = refusal("CONFLICT", "tab_changed");
    expect(explainKeyRefusal(other)).toBe(other);
  });
});

describe("Entsperren nur, wo der Verein eingerichtet ist", () => {
  test("ein Dienst ohne Stufe 2 (NOT_FOUND) lässt den Befehl wie bisher laufen — auch ungekoppelt", async () => {
    const store = new DeviceKeyStore("dev", () => memoryBackend());
    const calls: Call[] = [];
    const client = { async callAction(c: Call) { calls.push(c); throw refusal("NOT_FOUND"); } };
    expect(await unlockIfSetUp(client as never, store)).toEqual({ unlocked_until: null, skipped: "not_available" });
    expect(calls.map((c) => c.input.operation)).toEqual(["status"]);
  });

  test("ein Verein ohne Einrichtung entsperrt nichts", async () => {
    const store = new DeviceKeyStore("dev", () => memoryBackend());
    const calls: Call[] = [];
    const client = { async callAction(c: Call) { calls.push(c); return { result: { set_up: false } }; } };
    expect(await unlockIfSetUp(client as never, store)).toEqual({ unlocked_until: null, skipped: "not_set_up" });
    expect(calls).toHaveLength(1);
  });

  test("ein eingerichteter Verein verlangt das gekoppelte Gerät (AK-08)", async () => {
    const store = new DeviceKeyStore("dev", () => memoryBackend());
    const client = { async callAction() { return { result: { set_up: true } }; } };
    const error = await unlockIfSetUp(client as never, store).catch((e: unknown) => e);
    expect((error as PublicCliError).detail).toContain("comvenio finance pair");
  });

  test("ohne Finanzbereich im Zugang (Prüfer ohne Finanzrecht) eine klare Meldung statt UNKNOWN_ERROR", async () => {
    // Befund B-2026-12-19-5-01: the connector does not offer cv_finance_40_crypto to a sign-in
    // without a finance right and answers on the protocol layer, uncoded.
    const store = new DeviceKeyStore("dev", () => memoryBackend());
    const client = { async callAction() { throw new ConnectorClientError("MCP error -32602: Tool cv_finance_40_crypto not found"); } };
    const error = await unlockIfSetUp(client as never, store).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PublicCliError);
    expect((error as PublicCliError).code).toBe("PERMISSION_DENIED");
    expect((error as PublicCliError).detail).toContain("Web-App");
    expect((error as PublicCliError).detail).toContain("Prüfung");
  });

  test("pair, unpair und key-status sagen dasselbe statt UNKNOWN_ERROR (B-2026-12-22-28-389)", async () => {
    const { store } = await pairedStore();
    const notOffered = async () => { throw new ConnectorClientError("MCP error -32602: Tool cv_finance_40_crypto not found"); };
    const fresh = new DeviceKeyStore("dev", () => memoryBackend());
    for (const step of [() => pairDevice(notOffered, fresh), () => unpairDevice(notOffered, store), () => keyStatus({ callAction: notOffered } as never, store)]) {
      const error = await step().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PublicCliError);
      expect((error as PublicCliError).code).toBe("PERMISSION_DENIED");
      expect((error as PublicCliError).message).toBe("Dein Zugang sieht den Finanzbereich dieses Vereins nicht.");
    }
    // The device stays registered at the service, so its key stays too.
    expect((await store.load())?.device_id).toBeTruthy();
  });

  test("andere Fehler beim Status werden nicht verschluckt", async () => {
    const store = new DeviceKeyStore("dev", () => memoryBackend());
    const client = { async callAction() { throw refusal("UPSTREAM_UNAVAILABLE"); } };
    const error = await unlockIfSetUp(client as never, store).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectorClientError);
  });
});

describe("finance pair, unpair, key-status", () => {
  test("pair legt den Schlüssel vor der Anmeldung im Schlüsselbund ab und meldet das Gerät an", async () => {
    const backend = memoryBackend();
    const store = new DeviceKeyStore("dev", () => backend);
    const writes: { actionId: string; input: Record<string, Json> }[] = [];
    let savedBeforeRegister = false;
    const write = async (actionId: string, input: Record<string, Json>) => {
      savedBeforeRegister = backend.entries.size === 1;
      writes.push({ actionId, input });
      return { result: { id: "0b7c2f7e-1111-4a2b-9c3d-222233334444", user_id: "77777777-7777-4777-8777-777777777777", kind: "cli", label: input.label as string } };
    };
    const result = await pairDevice(write, store, "Laptop");
    expect(savedBeforeRegister).toBe(true);
    expect(writes[0]!.input).toMatchObject({ operation: "device_register", label: "Laptop" });
    expect(f.unb64u(writes[0]!.input.public_key as string)).toHaveLength(65);
    expect(result).toMatchObject({ paired: true, device_id: "0b7c2f7e-1111-4a2b-9c3d-222233334444" });
    expect((await store.load())?.device_id).toBe("0b7c2f7e-1111-4a2b-9c3d-222233334444");
    // The private key never leaves the key store in a command's answer or request.
    const sk = (await store.load())!.sk;
    expect(JSON.stringify([result, writes])).not.toContain(sk);

    // A second pair registers the same public key again (idempotent at the service).
    await pairDevice(write, store);
    expect(writes[1]!.input.public_key).toBe(writes[0]!.input.public_key);
  });

  test("unpair meldet das Gerät ab und vergisst den Schlüssel, auch wenn es beim Dienst schon fehlt", async () => {
    const { store, backend, deviceId } = await pairedStore();
    const writes: Record<string, Json>[] = [];
    const result = await unpairDevice(async (_id, input) => { writes.push(input); throw refusal("NOT_FOUND"); }, store);
    expect(writes).toEqual([{ operation: "device_revoke", device_id: deviceId }]);
    expect(result).toMatchObject({ removed: true });
    expect(backend.entries.size).toBe(0);
  });

  // device_revoke is a critical write (decision 2026-12-07): with --no-confirm the command stops
  // at the preview. The device is still registered, so the key must stay in the key store.
  test("unpair mit --no-confirm hält an der Vorschau an und behält den Schlüssel", async () => {
    const { store, backend, deviceId } = await pairedStore();
    const preview = { confirmation_required: true, idempotency_key: "k", result: { confirmation_required: true, preview: { preview_id: "p", confirmation_token: "t" } } };
    const result = await unpairDevice(async () => preview as never, store);
    expect(result).toMatchObject({ paired: true, removed: false, device_id: deviceId, confirmation_required: true });
    expect(backend.entries.size).toBe(1);
  });

  test("key-status entsperrt nicht", async () => {
    const { store } = await pairedStore();
    const calls: Call[] = [];
    const client = {
      async callAction(c: Call) {
        calls.push(c);
        if (c.input.operation === "status") return { result: { set_up: true, unlocked: false, unlocked_until: null } };
        throw refusal("NOT_FOUND");
      },
    };
    const status = await keyStatus(client as never, store);
    expect(status).toMatchObject({ paired: true, club_set_up: true, device_has_access: false, unlocked: false });
    expect(calls.map((c) => c.input.operation)).toEqual(["status", "grant_mine"]);
  });

  test("die Schlüsselbefehle brauchen keine Entsperrung", () => {
    expect([...FINANCE_KEY_ACTIONS].sort()).toEqual(["grant", "key-status", "pair", "unpair"]);
  });
});
