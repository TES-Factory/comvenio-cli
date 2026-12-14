// The persona entries in the key store of the operating system (contract dev-personas-kennwort v1
// § 6.1): service comvenio-cli-persona, name dev|<user_id>. There is no file fallback for them
// (as for the finance key, finance-key/keystore.ts). The key store cannot list its entries, so a
// small index file names the user ids; it holds no secret.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { stateHome } from "../auth.ts";
import { PersonaError } from "./errors.ts";

const SERVICE = "comvenio-cli-persona";
const ENVIRONMENT = "dev";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export type PersonaRecord = {
  client_id: string;
  client_secret: string;
  email: string;
  club_id: string;
  password_current: string | null;
  password_pending: string | null;
};

/** A grant secret stored before 01/04 is sent; it becomes a record once the answer names the persona. */
export type PendingCreate = {
  client_secret: string;
  idempotency_key: string;
  /** Hash of the request (kind, names, club), so only the same command resumes it. */
  fingerprint: string;
  created_at: number;
};

/**
 * persona-grant-reissue v1 § 9 Nr. 2: the new grant secret, stored before the reissue is sent, under
 * its own name `dev|reissue|<user_id>`. A repeat for the same persona continues with this secret;
 * the auth-service recognises the order by its hash.
 */
export type PendingReissue = {
  user_id: string;
  client_secret: string;
  created_at: number;
};

export interface PersonaSecretBackend {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<boolean>;
}

export interface PersonaIndex {
  read(): { personas: string[]; pending: string[] };
  write(value: { personas: string[]; pending: string[] }): void;
}

export function osSecretBackend(): PersonaSecretBackend {
  const secrets = (globalThis as { Bun?: { secrets?: typeof Bun.secrets } }).Bun?.secrets;
  if (!secrets) throw new PersonaError("PERSONA_KEYCHAIN_UNAVAILABLE");
  return {
    get: (name) => secrets.get({ service: SERVICE, name }),
    set: (name, value) => secrets.set({ service: SERVICE, name, value }),
    delete: (name) => secrets.delete({ service: SERVICE, name }),
  };
}

export function fileIndex(path: string = join(stateHome(), ".comvenio-cli-personas.json")): PersonaIndex {
  return {
    read() {
      if (!existsSync(path)) return { personas: [], pending: [] };
      try {
        const raw = JSON.parse(readFileSync(path, "utf8")) as { personas?: unknown; pending?: unknown };
        const ids = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
        return { personas: ids(raw.personas), pending: ids(raw.pending) };
      } catch {
        return { personas: [], pending: [] };
      }
    },
    write(value) {
      const temp = `${path}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 });
      try {
        renameSync(temp, path);
      } catch (error) {
        rmSync(temp, { force: true });
        throw error;
      }
    },
  };
}

function validRecord(raw: string): PersonaRecord {
  const value = JSON.parse(raw) as Partial<PersonaRecord>;
  const text = (v: unknown) => typeof v === "string" && v.length > 0;
  const optional = (v: unknown) => v === null || text(v);
  if (!text(value.client_id) || !text(value.client_secret) || !text(value.email) || !text(value.club_id)
    || !optional(value.password_current) || !optional(value.password_pending)) {
    throw new Error("Der Eintrag im Schlüsselbund hat nicht die erwartete Form.");
  }
  return {
    client_id: value.client_id!, client_secret: value.client_secret!, email: value.email!, club_id: value.club_id!,
    password_current: value.password_current ?? null, password_pending: value.password_pending ?? null,
  };
}

export class PersonaKeyStore {
  constructor(
    private readonly backend: () => PersonaSecretBackend = osSecretBackend,
    private readonly index: PersonaIndex = fileIndex(),
  ) {}

  private static recordName(userId: string): string {
    if (!UUID.test(userId)) throw new PersonaError("PERSONA_NOT_IN_KEYCHAIN");
    return `${ENVIRONMENT}|${userId}`;
  }

  private static pendingName(key: string): string {
    return `${ENVIRONMENT}|pending|${key}`;
  }

  private async call<T>(run: (backend: PersonaSecretBackend) => Promise<T>): Promise<T> {
    try {
      return await run(this.backend());
    } catch (error) {
      if (error instanceof PersonaError) throw error;
      throw new PersonaError("PERSONA_KEYCHAIN_UNAVAILABLE");
    }
  }

  /** Writes and reads back: a key store that drops an entry silently must not count as stored. */
  private async put(name: string, value: string): Promise<void> {
    await this.call(async (backend) => {
      await backend.set(name, value);
      if ((await backend.get(name)) !== value) throw new Error("not stored");
    });
  }

  async load(userId: string): Promise<PersonaRecord | null> {
    const raw = await this.call((backend) => backend.get(PersonaKeyStore.recordName(userId)));
    if (raw === null) return null;
    try {
      return validRecord(raw);
    } catch {
      throw new PersonaError("PERSONA_KEYCHAIN_UNAVAILABLE");
    }
  }

  async require(userId: string): Promise<PersonaRecord> {
    const record = await this.load(userId);
    if (!record) throw new PersonaError("PERSONA_NOT_IN_KEYCHAIN");
    return record;
  }

  async save(userId: string, record: PersonaRecord): Promise<void> {
    const name = PersonaKeyStore.recordName(userId);
    const value: PersonaRecord = {
      client_id: record.client_id, client_secret: record.client_secret, email: record.email, club_id: record.club_id,
      password_current: record.password_current, password_pending: record.password_pending,
    };
    await this.put(name, JSON.stringify(value));
    const index = this.index.read();
    if (!index.personas.includes(userId)) this.index.write({ ...index, personas: [...index.personas, userId] });
  }

  async remove(userId: string): Promise<void> {
    const name = PersonaKeyStore.recordName(userId);
    await this.call((backend) => backend.delete(name));
    const index = this.index.read();
    this.index.write({ ...index, personas: index.personas.filter((id) => id !== userId) });
  }

  listed(): string[] {
    return this.index.read().personas.filter((id) => UUID.test(id));
  }

  async savePending(entry: PendingCreate): Promise<void> {
    await this.put(PersonaKeyStore.pendingName(entry.idempotency_key), JSON.stringify(entry));
    const index = this.index.read();
    if (!index.pending.includes(entry.idempotency_key)) {
      this.index.write({ ...index, pending: [...index.pending, entry.idempotency_key] });
    }
  }

  async loadPending(): Promise<PendingCreate[]> {
    const found: PendingCreate[] = [];
    for (const key of this.index.read().pending) {
      const raw = await this.call((backend) => backend.get(PersonaKeyStore.pendingName(key)));
      if (!raw) continue;
      try {
        const value = JSON.parse(raw) as PendingCreate;
        if (typeof value.client_secret === "string" && typeof value.idempotency_key === "string"
          && typeof value.fingerprint === "string" && typeof value.created_at === "number") found.push(value);
      } catch {
        // An unreadable pending entry is dropped by forget.
      }
    }
    return found;
  }

  async removePending(key: string): Promise<void> {
    await this.call((backend) => backend.delete(PersonaKeyStore.pendingName(key)));
    const index = this.index.read();
    this.index.write({ ...index, pending: index.pending.filter((entry) => entry !== key) });
  }

  pendingKeys(): string[] {
    return [...this.index.read().pending];
  }

  private static reissueName(userId: string): string {
    if (!UUID.test(userId)) throw new PersonaError("PERSONA_NOT_IN_KEYCHAIN");
    return `${ENVIRONMENT}|reissue|${userId}`;
  }

  async savePendingReissue(entry: PendingReissue): Promise<void> {
    await this.put(PersonaKeyStore.reissueName(entry.user_id), JSON.stringify(entry));
  }

  /** The pending reissue of this persona; an unreadable one counts as unavailable, never as absent. */
  async loadPendingReissue(userId: string): Promise<PendingReissue | null> {
    const raw = await this.call((backend) => backend.get(PersonaKeyStore.reissueName(userId)));
    if (raw === null) return null;
    try {
      const value = JSON.parse(raw) as PendingReissue;
      if (value.user_id === userId && typeof value.client_secret === "string" && value.client_secret.startsWith("cvgs_")
        && typeof value.created_at === "number") return value;
    } catch {
      // fall through
    }
    throw new PersonaError("PERSONA_KEYCHAIN_UNAVAILABLE");
  }

  async removePendingReissue(userId: string): Promise<void> {
    await this.call((backend) => backend.delete(PersonaKeyStore.reissueName(userId)));
  }
}

export function memoryBackend(map: Map<string, string> = new Map()): PersonaSecretBackend {
  return {
    async get(name) { return map.get(name) ?? null; },
    async set(name, value) { map.set(name, value); },
    async delete(name) { return map.delete(name); },
  };
}

export function memoryIndex(): PersonaIndex & { value: { personas: string[]; pending: string[] } } {
  const holder = { value: { personas: [] as string[], pending: [] as string[] } };
  return {
    get value() { return holder.value; },
    read: () => ({ personas: [...holder.value.personas], pending: [...holder.value.pending] }),
    write: (value) => { holder.value = { personas: [...value.personas], pending: [...value.pending] }; },
  };
}
