/** The browser side of passkeys: asks the server for a challenge, lets the device answer it, sends the answer. */

import { SERVER_PROBLEM } from './projects';

function encode(buffer: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

function decode(text: string) {
  return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
}

/** A message the server wrote for the reader. */
export class ServerError extends Error {}

export async function post<Answer>(path: string, body: object = {}): Promise<Answer> {
  const response = await fetch(`/api/auth/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const answer = await response.json().catch(() => null);
  if (!response.ok || !answer) throw new ServerError(answer?.error ?? SERVER_PROBLEM);
  return answer;
}

type Options = { challenge: string; rpId: string; rpName: string };

export async function register(code: string) {
  const { challenge, rpId, rpName } = await post<Options>('register/options', { code });
  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: decode(challenge),
      rp: { id: rpId, name: rpName },
      // One owner: registering a device again replaces its passkey.
      user: { id: new TextEncoder().encode('owner'), name: 'owner', displayName: 'Owner' },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    },
  })) as PublicKeyCredential;
  const response = credential.response as AuthenticatorAttestationResponse;
  await post('register', {
    code,
    id: credential.id,
    clientDataJSON: encode(response.clientDataJSON),
    authenticatorData: encode(response.getAuthenticatorData()),
    publicKey: encode(response.getPublicKey() ?? new ArrayBuffer(0)),
    algorithm: response.getPublicKeyAlgorithm(),
  });
}

export async function signIn() {
  const { challenge, rpId } = await post<Options>('sign-in/options');
  const credential = (await navigator.credentials.get({
    publicKey: { challenge: decode(challenge), rpId, userVerification: 'required' },
  })) as PublicKeyCredential;
  const response = credential.response as AuthenticatorAssertionResponse;
  await post('sign-in', {
    id: credential.id,
    clientDataJSON: encode(response.clientDataJSON),
    authenticatorData: encode(response.authenticatorData),
    signature: encode(response.signature),
  });
}
