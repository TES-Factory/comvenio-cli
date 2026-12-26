// Contract finance-key-grant-cli v1 § 3: `comvenio finance grant` gives a waiting device access to
// the club key, as the web app does under Datenhoheit → Verschlüsselung. Without --device it lists
// the waiting devices; with --device it opens the club secret with this device's own grant, seals
// it for the target device in the web app's format (seal with deviceInfo(device_id) and
// grantAad(grant_id), grant_id new) and sends grant_add, whose preview the command confirms itself
// (--no-confirm stops at the preview).
//
// The club secret lives only in memory and is overwritten with fill(0) right after sealing. Neither
// the secret nor the sealed grant (`wrapped`) appears in an answer, also not with --json, in an
// error text or in a file. A refusal of the service ends the command; it never retries with
// another input (§ 6 A4).
import { randomUUID } from "node:crypto";

import { PublicCliError } from "../errors.ts";
import type { CliConnectorClient } from "../mcp/client.ts";
import { b64u, deviceInfo, grantAad, seal, unb64u } from "./formats.ts";
import type { DeviceKeyStore } from "./keystore.ts";
import { CRYPTO_ACTION, explainKeyRefusal, openClubSecret, refusalCode, unlockWithSecret } from "./unlock.ts";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };
type Client = Pick<CliConnectorClient, "callAction">;
type WriteCall = (actionId: string, input: JsonObject) => Promise<JsonObject>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const isObject = (value: unknown): value is JsonObject => value !== null && typeof value === "object" && !Array.isArray(value);
const inner = (answer: JsonObject): JsonObject => (isObject(answer.result) ? answer.result : answer);

export type WaitingDevice = { id: string; user_id: string; kind: string; label: string; public_key: string; created_at: string | null };

function waitingRows(answer: JsonObject): WaitingDevice[] {
  const rows = Array.isArray(inner(answer).waiting_devices) ? inner(answer).waiting_devices as Json[] : [];
  return rows.filter(isObject).flatMap((row) => typeof row.id === "string" && typeof row.user_id === "string" && typeof row.public_key === "string"
    ? [{ id: row.id, user_id: row.user_id, kind: typeof row.kind === "string" ? row.kind : "", label: typeof row.label === "string" ? row.label : "",
      public_key: row.public_key, created_at: typeof row.created_at === "string" ? row.created_at : null }]
    : []);
}

/** The next step for a refusal of the grant (contract § 5); key-state refusals as everywhere. */
export function explainGrantRefusal(error: unknown): unknown {
  switch (refusalCode(error)) {
    case "grant_manage_required":
      return new PublicCliError("PERMISSION_DENIED", "Du darfst keinen Zugang zum Finanzschlüssel des Vereins geben.", {
        explains: true,
        detail: "Zugang gibt, wer Finanzen oder den Verein verwaltet: ein Kassier oder der Vereinsadmin. Ein Kassenprüfer gibt keinen Zugang weiter.",
      });
    case "target_has_no_finance_right":
      return new PublicCliError("PERMISSION_DENIED", "Die Person mit dem wartenden Gerät hat weder ein Finanzrecht noch eine wirksame Prüferzuweisung.", {
        explains: true,
        detail: "Erst ein Finanzrecht über eine Rolle geben oder ein Haushaltsjahr zur Prüfung zuweisen („comvenio finance run audit-assignment create“), dann „comvenio finance grant --device <id>“ erneut.",
      });
    case "device_not_waiting":
      return notWaiting();
    // finance-audit-assignment v2.2 § 5 no. 3: the device went away between the list and the grant.
    case "device_unknown":
      return new PublicCliError("VALIDATION_FAILED", "Dieses Gerät ist im Verein nicht angemeldet und bekommt keinen Zugang.", {
        explains: true,
        detail: "Es wurde entfernt, gehört zu einem anderen Verein oder die Kennung stimmt nicht. „comvenio finance grant“ ohne Angabe listet die Geräte, die jetzt warten.",
      });
    default:
      return explainKeyRefusal(error);
  }
}

function notWaiting(): PublicCliError {
  return new PublicCliError("NOT_FOUND", "Das Gerät wartet in diesem Verein nicht auf einen Zugang; es wurde nichts gesendet.", {
    explains: true,
    detail: "„comvenio finance grant“ ohne Angabe listet die wartenden Geräte mit ihrer Kennung.",
  });
}

async function readWaiting(client: Client): Promise<WaitingDevice[]> {
  try {
    return waitingRows(await client.callAction({ action_id: CRYPTO_ACTION, input: { operation: "waiting_devices" } }) as JsonObject);
  } catch (error) {
    throw explainGrantRefusal(error);
  }
}

/** comvenio finance grant: the devices of the club that wait for access (person, label, kind, id). */
export async function listWaitingDevices(client: Client): Promise<JsonObject> {
  const devices = await readWaiting(client);
  return {
    waiting_devices: devices.map((device) => ({ id: device.id, user_id: device.user_id, label: device.label, kind: device.kind, created_at: device.created_at })),
    ...(devices.length ? { next: "comvenio finance grant --device <id>" } : {}),
  };
}

export function waitingDevicesText(result: JsonObject): string {
  const rows = Array.isArray(result.waiting_devices) ? result.waiting_devices.filter(isObject) : [];
  if (rows.length === 0) return "Kein Gerät wartet auf einen Zugang zum Finanzschlüssel des Vereins.";
  const art = (kind: Json | undefined) => (kind === "cli" ? "CLI" : kind === "mobile" ? "App" : kind === "browser" ? "Browser" : String(kind ?? ""));
  return [
    "Wartende Geräte (Person · Bezeichnung · Art · Kennung):",
    ...rows.map((row) => `- ${String(row.user_id)} · ${String(row.label)} · ${art(row.kind)} · ${String(row.id)}${typeof row.created_at === "string" ? ` (angemeldet am ${row.created_at.slice(0, 10)})` : ""}`),
    "Zugang geben: comvenio finance grant --device <Kennung>",
  ].join("\n");
}

/**
 * Removes every trace of the sealed grant and the secret from an answer: keys named `wrapped`
 * or `secret`, and any string that contains one of the given values.
 */
export function withoutGrantMaterial(value: Json, material: readonly string[]): Json {
  if (typeof value === "string") return material.some((item) => item && value.includes(item)) ? "[entfernt]" : value;
  if (Array.isArray(value)) return value.map((entry) => withoutGrantMaterial(entry, material));
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "wrapped" && key !== "secret").map(([key, entry]) => [key, withoutGrantMaterial(entry, material)]));
}

/** comvenio finance grant --device <id>: seal the club secret for the waiting device and send it. */
export async function grantDevice(client: Client, write: WriteCall, store: DeviceKeyStore, deviceId: string): Promise<JsonObject> {
  if (!UUID.test(deviceId)) {
    throw new PublicCliError("USAGE_ERROR", "--device erwartet die Kennung eines wartenden Geräts (UUID).", { explains: true, detail: "„comvenio finance grant“ ohne Angabe listet die wartenden Geräte mit ihrer Kennung." });
  }
  const device = (await readWaiting(client)).find((row) => row.id.toLowerCase() === deviceId.toLowerCase());
  if (!device) throw notWaiting();
  const grantId = randomUUID();
  let wrapped: string;
  // The secret: opened with this device's own grant, unlocked at the service (the giver must be
  // unlocked, § 4), sealed for the target device — and overwritten in every case.
  const secret = await openClubSecret(client, store);
  try {
    await unlockWithSecret(client, secret);
    let target: Uint8Array;
    try {
      target = unb64u(device.public_key);
      wrapped = b64u(await seal(target, secret, deviceInfo(device.id), grantAad(grantId)));
    } catch {
      throw new PublicCliError("CONFLICT", "Der Schlüssel des wartenden Geräts ist ungültig; es wurde nichts gesendet.", {
        explains: true,
        detail: "Das Gerät neu koppeln lassen („comvenio finance pair“ bzw. in der Web-App), dann erneut.",
      });
    }
  } finally {
    secret.fill(0);
  }
  let answer: JsonObject;
  try {
    answer = await write(CRYPTO_ACTION, { operation: "grant_add", grant_id: grantId, user_id: device.user_id, device_id: device.id, wrapped });
  } catch (error) {
    // No second try with another input (§ 6 A4): the refusal is the answer.
    throw explainGrantRefusal(error);
  }
  const safe = withoutGrantMaterial(answer, [wrapped]) as JsonObject;
  const facts = { grant_id: grantId, device_id: device.id, user_id: device.user_id, label: device.label, kind: device.kind };
  if (safe.confirmation_required === true) return { granted: false, ...facts, ...safe };
  return { granted: true, ...facts, result: inner(safe) };
}
