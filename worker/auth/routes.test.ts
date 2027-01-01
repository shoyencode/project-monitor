import { describe, expect, test, vi } from 'vitest';
import { respond } from '../api';
import { memoryStore } from './memory-store';
import { sha256, toBase64Url } from './webauthn';

const origin = 'https://monitor.test';
const code = 'the-long-setup-code';
const text = (value: string) => toBase64Url(new TextEncoder().encode(value));

function post(store: ReturnType<typeof memoryStore>, path: string, body: object, setupCode: string | undefined = code) {
  const request = new Request(`${origin}/api/auth/${path}`, {
    method: 'POST',
    headers: { origin },
    body: JSON.stringify(body),
  });
  return respond(request, store, setupCode);
}

async function challengeFrom(response: Response) {
  return ((await response.json()) as { challenge: string }).challenge;
}

async function authenticatorData(rpId = 'monitor.test', flags = 0x05) {
  return new Uint8Array([...(await sha256(rpId)), flags, 0, 0, 0, 0]);
}

/** Web Crypto signs as two numbers side by side; a real authenticator sends them in DER. */
function der(raw: Uint8Array) {
  const integer = (part: Uint8Array) => [2, part.length + 1, 0, ...part];
  const body = [...integer(raw.subarray(0, 32)), ...integer(raw.subarray(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

/** The two signatures a device may use: ES256 on phones and Macs, RS256 for Windows Hello. */
const signatures = {
  ES256: {
    number: -7,
    key: { name: 'ECDSA', namedCurve: 'P-256' },
    signing: { name: 'ECDSA', hash: 'SHA-256' },
    sent: der,
  },
  RS256: {
    number: -257,
    key: { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    signing: { name: 'RSASSA-PKCS1-v1_5' },
    sent: (signature: Uint8Array) => signature,
  },
};

/** A registered device that can answer a sign-in, rightly or wrongly. */
async function device(type: keyof typeof signatures = 'ES256') {
  const { number, key, signing, sent } = signatures[type];
  const keys = (await crypto.subtle.generateKey(key, true, ['sign', 'verify'])) as CryptoKeyPair;
  const publicKey = toBase64Url(new Uint8Array((await crypto.subtle.exportKey('spki', keys.publicKey)) as ArrayBuffer));
  const store = memoryStore();
  const challenge = await challengeFrom(await post(store, 'register/options', { code }));
  const registered = await post(store, 'register', {
    code,
    id: 'device-1',
    publicKey,
    algorithm: number,
    authenticatorData: toBase64Url(await authenticatorData()),
    clientDataJSON: text(JSON.stringify({ type: 'webauthn.create', challenge, origin })),
  });
  expect(registered.status).toBe(200);

  async function answer(change: { origin?: string; challenge?: string; rpId?: string; flags?: number } = {}) {
    const issued = await challengeFrom(await post(store, 'sign-in/options', {}));
    const client = JSON.stringify({ type: 'webauthn.get', challenge: issued, origin, ...change });
    const data = await authenticatorData(change.rpId, change.flags);
    const signed = new Uint8Array([...data, ...(await sha256(client))]);
    const signature = await crypto.subtle.sign(signing, keys.privateKey, signed);
    return {
      id: 'device-1',
      clientDataJSON: text(client),
      authenticatorData: toBase64Url(data),
      signature: toBase64Url(sent(new Uint8Array(signature))),
    };
  }
  return { store, answer, registered };
}

describe('registration', () => {
  test.each([undefined, ''])('is closed without the SETUP_CODE secret (%j)', async (setupCode) => {
    for (const path of ['register/options', 'register']) {
      const request = new Request(`${origin}/api/auth/${path}`, {
        method: 'POST',
        headers: { origin },
        body: JSON.stringify({ code: String(setupCode) }),
      });
      expect((await respond(request, memoryStore(), setupCode)).status).toBe(403);
    }
  });

  test.each(['guess', { toString: 1 }, ['the-long-setup-code']])('refuses the wrong code %j', async (wrong) => {
    expect((await post(memoryStore(), 'register/options', { code: wrong })).status).toBe(403);
  });

  test.each(['1', ' '.repeat(20), 'fifteen-letters'])('is closed when the secret is too short (%j)', async (short) => {
    expect((await post(memoryStore(), 'register/options', { code: short }, short)).status).toBe(403);
  });
});

describe('sign-in', () => {
  test('accepts a right answer and opens a session that sign-out ends', async () => {
    const { store, answer } = await device();
    const response = await post(store, 'sign-in', await answer());
    expect(response.status).toBe(200);
    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('HttpOnly; Secure; SameSite=Strict');

    const headers = { origin, cookie: cookie.split(';')[0] ?? '' };
    const unknown = () => respond(new Request(`${origin}/api/nothing`, { headers }), store);
    expect((await unknown()).status).toBe(404);
    await respond(new Request(`${origin}/api/auth/sign-out`, { method: 'POST', headers }), store);
    expect((await unknown()).status).toBe(401);
  });

  test('accepts the RS256 signature of Windows Hello, and only a matching one', async () => {
    const { store, answer, registered } = await device('RS256');
    expect(registered.status).toBe(200);
    const [first, second] = [await answer(), await answer()];
    expect((await post(store, 'sign-in', { ...first, signature: second.signature })).status).toBe(400);
    expect((await post(store, 'sign-in', await answer())).status).toBe(200);
  });

  test.each([
    ['another origin', { origin: 'https://evil.test' }],
    ['a challenge it did not issue', { challenge: 'made-up' }],
    ['another site', { rpId: 'evil.test' }],
    ['a reader who was not recognized', { flags: 0x01 }],
  ])('refuses %s', async (_, change) => {
    const { store, answer } = await device();
    expect((await post(store, 'sign-in', await answer(change))).status).toBe(400);
  });

  test.each([undefined, 5, ['device-1'], { toString: 1 }])('refuses the malformed passkey id %j', async (id) => {
    const { store, answer } = await device();
    expect((await post(store, 'sign-in', { ...(await answer()), id })).status).toBe(400);
  });

  test('names the passkey "Project Monitor" and ties it to the address alone', async () => {
    const options = await (await post(memoryStore(), 'sign-in/options', {})).json();
    expect(options).toMatchObject({ rpName: 'Project Monitor', rpId: 'monitor.test' });
  });

  test('refuses a signature that does not match', async () => {
    const { store, answer } = await device();
    const [first, second] = [await answer(), await answer()];
    expect((await post(store, 'sign-in', { ...first, signature: second.signature })).status).toBe(400);
  });

  test('refuses the same answer twice, and an answer that came too late', async () => {
    const { store, answer } = await device();
    const once = await answer();
    expect((await post(store, 'sign-in', once)).status).toBe(200);
    expect((await post(store, 'sign-in', once)).status).toBe(400);

    const late = await answer();
    vi.useFakeTimers({ now: Date.now() + 6 * 60_000 });
    expect((await post(store, 'sign-in', late)).status).toBe(400);
    vi.useRealTimers();
  });

  test('refuses a request sent by another page', async () => {
    const request = new Request(`${origin}/api/auth/sign-in/options`, {
      method: 'POST',
      headers: { origin: 'https://evil.test' },
    });
    expect((await respond(request, memoryStore())).status).toBe(403);
  });
});
