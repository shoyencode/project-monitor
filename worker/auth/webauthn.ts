/** The server side of passkeys (WebAuthn), with the Web Crypto of the platform. */

/** A request that must be turned down. Its message is shown to the reader. */
export class Refused extends Error {
  constructor(
    message = 'This passkey could not be verified. Try again.',
    readonly status = 400,
  ) {
    super(message);
  }
}

/** COSE numbers of the accepted signatures: ES256 (phones, Macs) and RS256 (Windows Hello). */
const algorithms = {
  [-7]: { key: { name: 'ECDSA', namedCurve: 'P-256' }, signature: { name: 'ECDSA', hash: 'SHA-256' } },
  [-257]: { key: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, signature: { name: 'RSASSA-PKCS1-v1_5' } },
};

export function toBase64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export function fromBase64Url(text: unknown) {
  if (typeof text !== 'string' || !/^[\w-]+$/.test(text) || text.length % 4 === 1) throw new Refused();
  return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
}

export async function sha256(data: Uint8Array<ArrayBuffer> | string) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

/** Checks what the browser says it did, and returns the challenge it answered. */
export function readClientData(encoded: unknown, type: 'webauthn.create' | 'webauthn.get', origin: string) {
  let data: { type?: unknown; origin?: unknown; challenge?: unknown; crossOrigin?: unknown };
  try {
    data = JSON.parse(new TextDecoder().decode(fromBase64Url(encoded)));
  } catch {
    throw new Refused();
  }
  if (data?.type !== type || data.origin !== origin || data.crossOrigin === true) throw new Refused();
  if (typeof data.challenge !== 'string') throw new Refused();
  return data.challenge;
}

/** The authenticator must have worked for this site, with the reader present and recognized (face, finger, PIN). */
export async function checkAuthenticatorData(encoded: unknown, rpId: string) {
  const data = fromBase64Url(encoded);
  const expected = await sha256(rpId);
  if (data.length < 37 || expected.some((byte, i) => data[i] !== byte)) throw new Refused();
  const userPresentAndVerified = 0x01 | 0x04;
  if (((data[32] ?? 0) & userPresentAndVerified) !== userPresentAndVerified) throw new Refused();
  return data;
}

export async function importPublicKey(publicKey: unknown, algorithm: unknown) {
  const accepted = algorithm === -7 || algorithm === -257 ? algorithms[algorithm] : undefined;
  if (!accepted) throw new Refused();
  try {
    const key = await crypto.subtle.importKey('spki', fromBase64Url(publicKey), accepted.key, false, ['verify']);
    return { key, signature: accepted.signature };
  } catch {
    throw new Refused();
  }
}

/** ECDSA signatures arrive in DER (two integers); Web Crypto wants the two numbers side by side, 32 bytes each. */
function derToRaw(der: Uint8Array) {
  const raw = new Uint8Array(64);
  let at = 2;
  for (const end of [32, 64]) {
    const length = der[at + 1] ?? 0;
    let number = der.subarray(at + 2, at + 2 + length);
    while (number.length > 32 && number[0] === 0) number = number.subarray(1);
    if (der[at] !== 0x02 || number.length > 32) throw new Refused();
    raw.set(number, end - number.length);
    at += 2 + length;
  }
  return raw;
}

export async function verifySignature(
  passkey: { publicKey: string; algorithm: number },
  authenticatorData: Uint8Array,
  clientDataJSON: unknown,
  signature: unknown,
) {
  const { key, signature: parameters } = await importPublicKey(passkey.publicKey, passkey.algorithm);
  const signed = new Uint8Array([...authenticatorData, ...(await sha256(fromBase64Url(clientDataJSON)))]);
  const received = fromBase64Url(signature);
  const bytes = passkey.algorithm === -7 ? derToRaw(received) : received;
  if (!(await crypto.subtle.verify(parameters, key, bytes, signed))) throw new Refused();
}
