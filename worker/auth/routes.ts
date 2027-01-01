import type { AuthStore, Purpose } from '../data/auth';
import {
  checkAuthenticatorData,
  importPublicKey,
  Refused,
  readClientData,
  sha256,
  toBase64Url,
  verifySignature,
} from './webauthn';

/** The name a device shows next to the passkey. Devices are tied to the address (rpId), never to this name. */
const PASSKEY_NAME = 'Project Monitor';
const COOKIE = '__Host-session';
const CHALLENGE_LIFE = 5 * 60_000;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const SETUP_CODE_LENGTH = 16;

type Body = Record<string, unknown>;
type Context = { store: AuthStore; setupCode: string | undefined; url: URL };

const random = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));

function sessionToken(request: Request) {
  return request.headers.get('cookie')?.match(new RegExp(`(?:^|; )${COOKIE}=([\\w-]+)`))?.[1];
}

export async function isSignedIn(request: Request, store: AuthStore) {
  const token = sessionToken(request);
  return token ? store.hasSession(toBase64Url(await sha256(token))) : false;
}

function withSessionCookie(token: string, maxAge: number) {
  const cookie = `${COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
  return Response.json({ signedIn: maxAge > 0 }, { headers: { 'set-cookie': cookie } });
}

async function openSession(store: AuthStore) {
  const token = random();
  await store.saveSession(toBase64Url(await sha256(token)), Date.now() + SESSION_SECONDS * 1000);
  return withSessionCookie(token, SESSION_SECONDS);
}

/** Without a long enough SETUP_CODE secret, nobody can register. Hashes are compared, in constant time. */
async function checkSetupCode(code: unknown, setupCode: string | undefined) {
  if (!setupCode || setupCode.trim().length < SETUP_CODE_LENGTH) {
    const reason = `the server needs a setup code of at least ${SETUP_CODE_LENGTH} characters.`;
    throw new Refused(`Setting up a device is closed: ${reason}`, 403);
  }
  // Anything but text is compared as an empty code, which is always wrong.
  const [given, expected] = await Promise.all([sha256(typeof code === 'string' ? code : ''), sha256(setupCode)]);
  if (given.reduce((difference, byte, i) => difference | (byte ^ (expected[i] ?? 0)), 0) !== 0) {
    throw new Refused('That setup code is wrong.', 403);
  }
}

async function newChallenge({ store, url }: Context, purpose: Purpose) {
  const challenge = random();
  await store.saveChallenge(challenge, purpose, Date.now() + CHALLENGE_LIFE);
  return Response.json({ challenge, rpId: url.hostname, rpName: PASSKEY_NAME });
}

async function consumeChallenge({ store, url }: Context, body: Body, purpose: Purpose) {
  const type = purpose === 'register' ? 'webauthn.create' : 'webauthn.get';
  const challenge = readClientData(body.clientDataJSON, type, url.origin);
  if (!(await store.takeChallenge(challenge, purpose))) throw new Refused('This request has expired. Try again.');
}

const actions: Record<string, (context: Context, body: Body) => Promise<Response>> = {
  async 'register/options'(context, body) {
    await checkSetupCode(body.code, context.setupCode);
    return newChallenge(context, 'register');
  },

  async register(context, body) {
    await checkSetupCode(body.code, context.setupCode);
    await consumeChallenge(context, body, 'register');
    await checkAuthenticatorData(body.authenticatorData, context.url.hostname);
    await importPublicKey(body.publicKey, body.algorithm);
    const { id, publicKey, algorithm } = body;
    if (typeof id !== 'string' || !id) throw new Refused();
    await context.store.savePasskey({ id, publicKey: String(publicKey), algorithm: Number(algorithm) });
    return openSession(context.store);
  },

  async 'sign-in/options'(context) {
    return newChallenge(context, 'sign-in');
  },

  async 'sign-in'(context, body) {
    await consumeChallenge(context, body, 'sign-in');
    if (typeof body.id !== 'string') throw new Refused();
    const passkey = await context.store.findPasskey(body.id);
    if (!passkey) throw new Refused('This passkey is not registered here. Set up this device first.', 401);
    const data = await checkAuthenticatorData(body.authenticatorData, context.url.hostname);
    await verifySignature(passkey, data, body.clientDataJSON, body.signature);
    return openSession(context.store);
  },
};

/** Everything under /api/auth/: the only addresses a visitor who is not signed in can use. */
export async function handleAuth(request: Request, store: AuthStore, setupCode: string | undefined) {
  const url = new URL(request.url);
  const name = url.pathname.slice('/api/auth/'.length);
  if (name === 'session' && request.method === 'GET') {
    return Response.json({ signedIn: await isSignedIn(request, store) });
  }
  const action = Object.hasOwn(actions, name) ? actions[name] : undefined;
  if (request.method !== 'POST' || (!action && name !== 'sign-out')) {
    return Response.json({ error: 'Unknown address' }, { status: 404 });
  }
  // Only our own pages may change anything.
  if (request.headers.get('origin') !== url.origin) {
    return Response.json({ error: 'Request refused' }, { status: 403 });
  }
  if (!action) {
    const token = sessionToken(request);
    if (token) await store.deleteSession(toBase64Url(await sha256(token)));
    return withSessionCookie('', 0);
  }
  try {
    const body: unknown = await request.json().catch(() => null);
    if (typeof body !== 'object' || body === null) throw new Refused();
    return await action({ store, setupCode, url }, body as Body);
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return Response.json({ error: error.message }, { status: error.status });
  }
}
