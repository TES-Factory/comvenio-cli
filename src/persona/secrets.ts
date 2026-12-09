// Local secrets of a persona (contract dev-personas-kennwort v1 § 3.3, § 6.2): the grant secret in
// the format of the auth-service and the sign-in password. Both are made here and only their
// hashes leave the CLI when they are set.
import { createHash, randomBytes } from "node:crypto";

import { PersonaError } from "./errors.ts";

/** Format of new_client_secret in the auth-service: prefix plus token_urlsafe(32). */
export function newGrantSecret(random: (size: number) => Buffer = randomBytes): string {
  return `cvgs_${random(32).toString("base64url")}`;
}

/** SHA-256 in hex, as the auth-service stores a grant secret. */
export function grantSecretHash(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

/** 32 random bytes in base64url (§ 3.3). */
export function newPassword(random: (size: number) => Buffer = randomBytes): string {
  return random(32).toString("base64url");
}

// § 3.2: the only form the user-service accepts.
export const PASSWORD_HASH_FORM = /^\$2b\$12\$[./A-Za-z0-9]{21}[.Oeu][./A-Za-z0-9]{30}[.CGKOSWaeimquy26]$/u;

/** bcrypt with cost 12; anything but the accepted form is refused before it is sent. */
export async function passwordHash(password: string): Promise<string> {
  const hash = await Bun.password.hash(password, { algorithm: "bcrypt", cost: 12 });
  if (!PASSWORD_HASH_FORM.test(hash)) throw new PersonaError("PERSONA_HASH_INVALID");
  return hash;
}
