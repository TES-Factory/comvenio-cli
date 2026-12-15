// Byte formats of Datenhoheit Stufe 2 the CLI needs (comvenio-tools AI-docs
// concepts/security/datenhoheit/stufe-2-kryptovertrag.md, sections 1-4): its
// own P-256 device key and the `seal` format of a device grant. Same formats as
// finance-service app/crypto/formats.py and web-page src/lib/financeCrypto/formats.ts.
// WebCrypto only, no extra library.

const SYM = 0x01;
const SEALED = 0x02;
const NONCE_LEN = 12;
const PK_LEN = 65;
const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;

export class CryptoFormatError extends Error {}

const enc = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;
// WebCrypto wants a BufferSource backed by a plain ArrayBuffer.
const buf = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer as ArrayBuffer;

export const utf8 = (text: string): Uint8Array => enc.encode(text);
export const b64u = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");
export function unb64u(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/u.test(text)) throw new CryptoFormatError("not base64url");
  return new Uint8Array(Buffer.from(text, "base64url"));
}

export const deviceInfo = (deviceId: string) => utf8(`fin-device-v1|${deviceId.toLowerCase()}`);
export const memberInfo = (deviceId: string) => utf8(`fin-member-v1|${deviceId.toLowerCase()}`);
export const sealInfo = (clubId: string) => utf8(`fin-seal-v1|${clubId.toLowerCase()}`);
export const grantAad = (grantId: string) => utf8(`grant:${grantId.toLowerCase()}`);
export const valueAad = (clubId: string, table: string, column: string) => utf8(`fin-v1|${clubId.toLowerCase()}|${table}.${column}`);

/** HKDF-SHA256, 32 bytes. No salt equals HashLen zero bytes (RFC 5869), as in Python. */
export async function hkdf(ikm: Uint8Array, info: Uint8Array, salt?: Uint8Array): Promise<Uint8Array> {
  const key = await subtle().importKey("raw", buf(ikm), "HKDF", false, ["deriveBits"]);
  const bits = await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt: buf(salt ?? new Uint8Array(32)), info: buf(info) }, key, 256);
  return new Uint8Array(bits);
}

async function aesKey(raw: Uint8Array): Promise<CryptoKey> {
  return subtle().importKey("raw", buf(raw), "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function generateDeviceKey(): Promise<{ privatePkcs8: Uint8Array; publicKey: Uint8Array }> {
  const pair = await subtle().generateKey(CURVE, true, ["deriveBits"]) as CryptoKeyPair;
  return {
    privatePkcs8: new Uint8Array(await subtle().exportKey("pkcs8", pair.privateKey)),
    publicKey: new Uint8Array(await subtle().exportKey("raw", pair.publicKey)),
  };
}

export async function loadPrivate(der: Uint8Array): Promise<CryptoKey> {
  try {
    return await subtle().importKey("pkcs8", buf(der), CURVE, false, ["deriveBits"]);
  } catch {
    throw new CryptoFormatError("private key must be P-256 PKCS#8");
  }
}

async function loadPublic(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.length !== PK_LEN || raw[0] !== 0x04) throw new CryptoFormatError("public key must be an uncompressed P-256 point (65 bytes)");
  return subtle().importKey("raw", buf(raw), CURVE, true, []);
}

/** 0x01 ‖ nonce(12) ‖ ct‖tag — only for the tests' own round trip. */
export async function encSym(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Promise<Uint8Array> {
  const nonce = new Uint8Array(NONCE_LEN);
  globalThis.crypto.getRandomValues(nonce);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: buf(nonce), additionalData: buf(aad) }, await aesKey(key), buf(plaintext)));
  return new Uint8Array([SYM, ...nonce, ...ct]);
}

/** Opens 0x02 ‖ eph_pk(65) ‖ nonce(12) ‖ ct‖tag with key = HKDF(ECDH(sk, eph), info). */
export async function openSealed(sk: CryptoKey, blob: Uint8Array, info: Uint8Array, aad: Uint8Array): Promise<Uint8Array> {
  if (blob[0] !== SEALED || blob.length < 1 + PK_LEN + NONCE_LEN + 16) throw new CryptoFormatError("not a sealed value");
  const eph = await loadPublic(blob.slice(1, 1 + PK_LEN));
  const shared = new Uint8Array(await subtle().deriveBits({ name: "ECDH", public: eph }, sk, 256));
  const key = await hkdf(shared, info);
  shared.fill(0);
  const nonce = blob.slice(1 + PK_LEN, 1 + PK_LEN + NONCE_LEN);
  try {
    return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: buf(nonce), additionalData: buf(aad) }, await aesKey(key), buf(blob.slice(1 + PK_LEN + NONCE_LEN))));
  } catch {
    throw new CryptoFormatError("sealed value does not open");
  } finally {
    key.fill(0);
  }
}

/**
 * seal() as the server and the browser write it. The CLI seals only the club secret for a waiting
 * device (`comvenio finance grant`, finance-key-grant-cli v1 § 3), as wrapForDevice in the web app.
 */
export async function seal(recipientPublic: Uint8Array, plaintext: Uint8Array, info: Uint8Array, aad: Uint8Array): Promise<Uint8Array> {
  const eph = await subtle().generateKey(CURVE, true, ["deriveBits"]) as CryptoKeyPair;
  const shared = new Uint8Array(await subtle().deriveBits({ name: "ECDH", public: await loadPublic(recipientPublic) }, eph.privateKey, 256));
  const body = await encSym(await hkdf(shared, info), plaintext, aad);
  const ephRaw = new Uint8Array(await subtle().exportKey("raw", eph.publicKey));
  return new Uint8Array([SEALED, ...ephRaw, ...body.slice(1)]);
}
