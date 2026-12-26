// Datenhoheit Stufe 2 in the CLI (R-06, D-04, D-08, AK-08): the finance data of the
// club open only with this device's paired key. Before every finance command the CLI
// fetches its device grant, opens the club secret locally with the private key from
// the OS key store and unlocks the club for this user at the finance-service — over
// cai.finance.40.crypto, like every other finance call. It never locks afterwards:
// that would end the browser session of the same person; the service forgets the
// key after 30 minutes without activity anyway.
import { hostname } from "node:os";

import { PublicCliError } from "../errors.ts";
import { ConnectorClientError, type CliConnectorClient } from "../mcp/client.ts";
import { b64u, deviceInfo, generateDeviceKey, grantAad, loadPrivate, openSealed, unb64u } from "./formats.ts";
import type { DeviceKeyRecord, DeviceKeyStore } from "./keystore.ts";

export const CRYPTO_ACTION = "cai.finance.40.crypto";
const CRYPTO_TOOL = "cv_finance_40_crypto";
const WEB_PATH = "Web-App → Admin-Bereich → Datenhoheit → Verschlüsselung";
// Only a club admin sees that part of the web app; a treasurer without that right gives the access
// with the CLI, and whoever only reads asks one of the two (B-2026-12-22-28-387).
const accessFor = (device = "<Kennung>") => `Zugang gibt ein Kassier oder der Vereinsadmin: mit „comvenio finance grant --device ${device}“; der Vereinsadmin auch in der ${WEB_PATH}.`;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };
type Client = Pick<CliConnectorClient, "callAction">;

const isObject = (value: unknown): value is JsonObject => value !== null && typeof value === "object" && !Array.isArray(value);
const inner = (answer: JsonObject): JsonObject => (isObject(answer.result) ? answer.result : answer);

function conflict(message: string, detail: string): PublicCliError {
  return new PublicCliError("CONFLICT", message, { detail, explains: true });
}

/** The reviewed code of a refusal (public-tool-error.ts PUBLIC_DETAIL_CODES), if any. */
export function refusalCode(error: unknown): string | null {
  if (!(error instanceof ConnectorClientError) || !isObject(error.details)) return null;
  const detail = error.details.detail;
  return typeof detail === "string" ? detail.split(/[\s(]/u)[0] ?? null : null;
}

function publicCode(error: unknown): string | null {
  if (!(error instanceof ConnectorClientError) || !isObject(error.details)) return null;
  return typeof error.details.code === "string" ? error.details.code : null;
}

/** "Tool cv_finance_40_crypto not found", uncoded from the protocol layer (as toolNotOffered in commands/action.ts). */
function cryptoToolNotOffered(error: unknown): boolean {
  return error instanceof ConnectorClientError && publicCode(error) === null
    && error.message.includes(`Tool ${CRYPTO_TOOL} not found`);
}

/** Turns a key-state refusal of any finance call into the next step; anything else stays. */
export function explainKeyRefusal(error: unknown): unknown {
  // A sign-in without the finance area (no finance right, or finance.read missing): the
  // connector does not offer the tool at all. An assigned auditor reads the year in the web
  // app; reading as auditor is not part of the CLI (finance-audit-assignment v1 § 8).
  if (cryptoToolNotOffered(error)) {
    return new PublicCliError("PERMISSION_DENIED", "Dein Zugang sieht den Finanzbereich dieses Vereins nicht.", {
      explains: true,
      detail: "Die finance-Befehle brauchen ein Finanzrecht im Verein und den Scope finance.read. Wer als Kassenprüferin oder Kassenprüfer ein Jahr prüft, liest und bestätigt es in der Web-App unter Finanzen → Prüfung.",
    });
  }
  switch (refusalCode(error)) {
    case "finance_locked":
      return conflict("Die Finanzdaten des Vereins sind für dich gesperrt.", "Das CLI entsperrt vor jedem finance-Befehl selbst; ist die Entsperrung inzwischen abgelaufen, den Befehl einfach wiederholen. Hilft das nicht: „comvenio finance key-status“.");
    case "club_encryption_not_set_up":
      return conflict("Der Verein hat die Verschlüsselung der Finanzdaten noch nicht eingerichtet.", "Der Vereinsadmin richtet sie einmal im Finance Hub der Web-App ein; danach „comvenio finance pair“.");
    case "unlock_invalid":
      return conflict("Der Zugang dieses Geräts passt nicht zum Schlüssel des Vereins.", `Der Zugang ist veraltet. „comvenio finance unpair“, dann „comvenio finance pair“. ${accessFor()}`);
    case "device_revoked":
      return conflict("Dieses Gerät wurde für die Finanzdaten abgemeldet.", "„comvenio finance unpair“ entfernt den alten Schlüssel, „comvenio finance pair“ meldet das Gerät neu an.");
    default:
      return error;
  }
}

async function requireRecord(store: DeviceKeyStore): Promise<DeviceKeyRecord & { device_id: string }> {
  const record = await store.load();
  if (!record?.device_id) {
    throw conflict("Dieses Gerät ist für die Finanzdaten des Vereins nicht gekoppelt.", `Führe „comvenio finance pair“ aus. ${accessFor()}`);
  }
  return record as DeviceKeyRecord & { device_id: string };
}

async function deviceGrant(client: Client, record: DeviceKeyRecord & { device_id: string }): Promise<{ id: string; wrapped: string } | null> {
  try {
    const answer = inner(await client.callAction({ action_id: CRYPTO_ACTION, input: { operation: "grant_mine", device_id: record.device_id } }) as JsonObject);
    const grants = Array.isArray(answer.grants) ? answer.grants.filter(isObject) : [];
    const grant = grants.find((g) => typeof g.id === "string" && typeof g.wrapped === "string");
    return grant ? { id: grant.id as string, wrapped: grant.wrapped as string } : null;
  } catch (error) {
    if (publicCode(error) === "NOT_FOUND") return null;
    throw explainKeyRefusal(error);
  }
}

/**
 * Opens the club secret with this device's key (grant_mine, openSealed) — only in memory. The
 * caller overwrites it with fill(0) when done; it never goes into an answer, an error or a file.
 */
export async function openClubSecret(client: Client, store: DeviceKeyStore): Promise<Uint8Array> {
  const record = await requireRecord(store);
  const grant = await deviceGrant(client, record);
  if (!grant) {
    throw conflict("Dieses Gerät hat noch keinen Zugang zu den Finanzdaten des Vereins.", accessFor(record.device_id));
  }
  try {
    return await openSealed(await loadPrivate(unb64u(record.sk)), unb64u(grant.wrapped), deviceInfo(record.device_id), grantAad(grant.id));
  } catch {
    throw conflict("Der Zugang dieses Geräts lässt sich mit seinem Schlüssel nicht öffnen.", `Der Schlüssel im Schlüsselbund passt nicht zum Zugang. „comvenio finance unpair“, dann „comvenio finance pair“. ${accessFor()}`);
  }
}

/** Unlocks the club for this user at the finance-service with an opened secret; does not clear it. */
export async function unlockWithSecret(client: Client, secret: Uint8Array): Promise<{ unlocked_until: string | null }> {
  try {
    const answer = inner(await client.callAction({ action_id: CRYPTO_ACTION, input: { operation: "unlock", secret: b64u(secret) } }) as JsonObject);
    return { unlocked_until: typeof answer.unlocked_until === "string" ? answer.unlocked_until : null };
  } catch (error) {
    throw explainKeyRefusal(error);
  }
}

/** Opens the club secret with the device key and unlocks the club for this user (D-08). */
export async function ensureFinanceUnlocked(client: Client, store: DeviceKeyStore): Promise<{ unlocked_until: string | null }> {
  const secret = await openClubSecret(client, store);
  try {
    return await unlockWithSecret(client, secret);
  } finally {
    secret.fill(0);
  }
}

/**
 * Before a finance command: unlock where the club has set up its key (AK-08), run as
 * before where it has not. A connector or finance-service without Stufe 2 (PROD until
 * its release) answers NOT_FOUND — then there is no key state to honour, and a CLI
 * release must not break every finance command there.
 */
export async function unlockIfSetUp(client: Client, store: DeviceKeyStore): Promise<{ unlocked_until: string | null; skipped?: "not_available" | "not_set_up" }> {
  let status: JsonObject;
  try {
    status = inner(await client.callAction({ action_id: CRYPTO_ACTION, input: { operation: "status" } }) as JsonObject);
  } catch (error) {
    if (publicCode(error) === "NOT_FOUND") return { unlocked_until: null, skipped: "not_available" };
    throw explainKeyRefusal(error);
  }
  if (status.set_up !== true) return { unlocked_until: null, skipped: "not_set_up" };
  return ensureFinanceUnlocked(client, store);
}

type WriteCall = (actionId: string, input: JsonObject) => Promise<JsonObject>;

/** comvenio finance pair: create the device key, keep it in the OS key store, register it. */
export async function pairDevice(write: WriteCall, store: DeviceKeyStore, label?: string): Promise<JsonObject> {
  let record = await store.load();
  if (!record) {
    const key = await generateDeviceKey();
    record = { v: 1, device_id: null, user_id: null, sk: b64u(key.privatePkcs8), public_key: b64u(key.publicKey), label: (label ?? `CLI · ${hostname()}`).slice(0, 120) };
    key.privatePkcs8.fill(0);
    // The key store first: a key store that cannot hold it stops before anything is registered.
    await store.save(record);
  }
  let device: JsonObject;
  try {
    // The same public key again answers with the same device (idempotent at the service).
    device = inner(await write(CRYPTO_ACTION, { operation: "device_register", label: record.label, public_key: record.public_key }));
  } catch (error) {
    throw explainKeyRefusal(error);
  }
  if (typeof device.id !== "string") throw new Error("Die Anmeldung des Geräts kam ohne Kennung zurück.");
  const paired: DeviceKeyRecord = { ...record, device_id: device.id, user_id: typeof device.user_id === "string" ? device.user_id : null };
  await store.save(paired);
  return {
    paired: true,
    device_id: device.id,
    label: paired.label,
    next: `${accessFor(device.id)} Danach liest „comvenio finance …“ die Finanzdaten.`,
  };
}

/** comvenio finance unpair: deregister the device and forget its key. */
export async function unpairDevice(write: WriteCall, store: DeviceKeyStore): Promise<JsonObject> {
  const record = await store.load();
  if (!record) return { paired: false, removed: false };
  if (record.device_id) {
    try {
      // device_revoke is a critical write (decision 2026-12-07): the typed command confirms it
      // itself; with --no-confirm it stops at the preview and the device is still registered,
      // so the key stays in the key store.
      const answer = await write(CRYPTO_ACTION, { operation: "device_revoke", device_id: record.device_id });
      if (answer.confirmation_required === true) return { ...answer, paired: true, removed: false, device_id: record.device_id };
    } catch (error) {
      // Already gone at the service: forgetting the key locally is still right.
      if (publicCode(error) !== "NOT_FOUND") throw explainKeyRefusal(error);
    }
  }
  await store.remove();
  return { paired: false, removed: true, device_id: record.device_id };
}

/** comvenio finance key-status: paired, granted, set up, unlocked — without unlocking. */
export async function keyStatus(client: Client, store: DeviceKeyStore): Promise<JsonObject> {
  const record = await store.load();
  if (!record?.device_id) return { paired: false, next: "comvenio finance pair" };
  const answer = await client.callAction({ action_id: CRYPTO_ACTION, input: { operation: "status" } }).catch((error: unknown) => { throw explainKeyRefusal(error); });
  const status = inner(answer as JsonObject);
  const grant = status.set_up === true ? await deviceGrant(client, record as DeviceKeyRecord & { device_id: string }) : null;
  return {
    paired: true,
    device_id: record.device_id,
    label: record.label,
    club_set_up: status.set_up === true,
    device_has_access: grant !== null,
    unlocked: status.unlocked === true,
    unlocked_until: typeof status.unlocked_until === "string" ? status.unlocked_until : null,
    ...(grant ? {} : { next: status.set_up === true ? accessFor(record.device_id) : "Der Vereinsadmin richtet die Verschlüsselung im Finance Hub ein." }),
  };
}
