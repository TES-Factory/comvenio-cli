// The CLI's finance device key (Datenhoheit Stufe 2, D-04): only in the key store of
// the operating system — Windows Credential Manager, macOS Keychain, Secret Service
// on Linux (Bun.secrets). There is no file fallback: without a key store the CLI
// keeps no device key and says so (a key in a file could be copied with the disk).
import { cliProfile } from "../profile.ts";
import { PublicCliError } from "../errors.ts";

const SERVICE = "comvenio-cli-finance-key";

export type DeviceKeyRecord = {
  v: 1;
  /** Null between the first save and the registration at the finance-service. */
  device_id: string | null;
  user_id: string | null;
  /** PKCS#8 of the private P-256 key, base64url. */
  sk: string;
  /** Uncompressed public point, base64url. */
  public_key: string;
  label: string;
};

export interface SecretBackend {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<boolean>;
}

function osBackend(): SecretBackend {
  const secrets = (globalThis as { Bun?: { secrets?: typeof Bun.secrets } }).Bun?.secrets;
  if (!secrets) throw unavailable(new Error("Bun.secrets fehlt"));
  return {
    get: (name) => secrets.get({ service: SERVICE, name }),
    set: (name, value) => secrets.set({ service: SERVICE, name, value }),
    delete: (name) => secrets.delete({ service: SERVICE, name }),
  };
}

function unavailable(cause: unknown): PublicCliError {
  return new PublicCliError("CONFIG_INVALID", "Der Schlüsselbund des Betriebssystems ist nicht erreichbar.", {
    explains: true,
    detail: "Der Geräteschlüssel für die Finanzdaten liegt nur im Schlüsselbund des Betriebssystems"
      + " (Windows-Anmeldeinformationen, macOS-Schlüsselbund, unter Linux Secret Service/libsecret)."
      + ` Ohne ihn speichert das CLI keinen Schlüssel — auch nicht in einer Datei. (${(cause as Error)?.message ?? "unbekannt"})`,
  });
}

function validate(raw: string): DeviceKeyRecord {
  const value = JSON.parse(raw) as DeviceKeyRecord;
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
  if (value?.v !== 1 || typeof value.sk !== "string" || typeof value.public_key !== "string"
    || typeof value.label !== "string"
    || (value.device_id !== null && !id.test(String(value.device_id)))) {
    throw new Error("Der Eintrag im Schlüsselbund hat nicht die erwartete Form.");
  }
  return value;
}

/**
 * The device key of a CLI state. A test persona (COMVENIO_AS_PERSONA) has its own key, apart from
 * the admin's, and independent of the CLI profile: deleting the persona removes it wherever it was paired.
 */
export function deviceKeyStoreFor(state: { environment: string; persona?: string }): DeviceKeyStore {
  return state.persona ? personaDeviceKeyStore(state.persona) : new DeviceKeyStore(state.environment);
}

/** The finance device key of a test persona (DEV only). */
export function personaDeviceKeyStore(id: string, backend: () => SecretBackend = osBackend): DeviceKeyStore {
  return new DeviceKeyStore("dev", backend, `persona|dev|${id}`);
}

/** One device key per CLI profile and environment (the same person may sign in on DEV and PROD). */
export class DeviceKeyStore {
  constructor(
    private readonly environment: string,
    private readonly backend: () => SecretBackend = osBackend,
    private readonly fixedName?: string,
  ) {}

  private get name(): string {
    return this.fixedName ?? `${cliProfile()}|${this.environment}`;
  }

  async load(): Promise<DeviceKeyRecord | null> {
    let raw: string | null;
    try {
      raw = await this.backend().get(this.name);
    } catch (error) {
      throw error instanceof PublicCliError ? error : unavailable(error);
    }
    return raw ? validate(raw) : null;
  }

  async save(record: DeviceKeyRecord): Promise<void> {
    try {
      const backend = this.backend();
      await backend.set(this.name, JSON.stringify(record));
      // Read back: a key store that drops the entry silently must not pass as paired.
      if ((await backend.get(this.name)) !== JSON.stringify(record)) throw new Error("Der Eintrag kam nicht unverändert zurück.");
    } catch (error) {
      throw error instanceof PublicCliError ? error : unavailable(error);
    }
  }

  async remove(): Promise<void> {
    try {
      await this.backend().delete(this.name);
    } catch (error) {
      throw error instanceof PublicCliError ? error : unavailable(error);
    }
  }
}
