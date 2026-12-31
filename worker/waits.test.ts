/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { expect, test } from 'vitest';
import { respond } from './api';
import { sha256, toBase64Url } from './auth/webauthn';
import { authStore } from './data/auth';
import { waitStore } from './data/waits';
import { fixtureFetch } from './github/fixture';

/** D1 on a real SQLite database with our migrations, counting the queries as the free plan does. */
function database() {
  const sqlite = new DatabaseSync(':memory:');
  const folder = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(folder).sort()) sqlite.exec(readFileSync(new URL(file, folder), 'utf8'));
  const count = { queries: 0 };
  const statement = (sql: string, values: SQLInputValue[] = []) => {
    const rows = () => {
      count.queries++;
      return sqlite.prepare(sql).all(...values);
    };
    return {
      bind: (...bound: SQLInputValue[]) => statement(sql, bound),
      all: async () => ({ results: rows() }),
      first: async () => rows()[0] ?? null,
      run: async () => rows(),
    };
  };
  const batch = async (statements: { run: () => Promise<unknown> }[]) => {
    for (const each of statements) await each.run();
  };
  return { db: { prepare: statement, batch } as unknown as D1Database, count };
}

const COUNT = 30;
const COMMITS = 5;
const waiting = (id: number) => ({
  id,
  context: 'gate',
  state: 'pending',
  description: 'Waiting for the approval',
  created_at: '2026-12-29T20:00:00Z',
  creator: { login: 'github-actions[bot]' },
});

/** A repository with many open pull requests, the head of each waiting for approval. */
function fixture() {
  const issues = Array.from({ length: COUNT }, (_, i) => ({
    number: i + 1,
    updated_at: '2026-12-29T20:00:00Z',
    closed_at: null,
    pull_request: {},
  }));
  const repository = {
    id: 7,
    name: 'one',
    full_name: 'owner/one',
    html_url: 'https://github.com/owner/one',
    topics: ['agent-team'],
  };
  return { key: 'key', repositories: [{ ...repository, owner: { login: 'owner' } }], issues: { 'owner/one': issues } };
}

test('one call makes at most 50 database queries, the session check included, however much it reads', async () => {
  const { db, count } = database();
  const store = authStore(db);
  await store.saveSession(toBase64Url(await sha256('token')), Date.now() + 60_000);
  const fake = fixtureFetch(fixture());
  const realFetch = globalThis.fetch;
  // The fake GitHub of the tests has no commits: these pages add them, and a waiting status on each head.
  globalThis.fetch = (async (url: string, init: { headers: Record<string, string> }) => {
    const pull = url.match(/pulls\/(\d+)\/commits/)?.[1];
    if (pull) return Response.json(Array.from({ length: COMMITS }, (_, i) => ({ sha: `${pull}-${i}` })));
    const head = url.match(/commits\/(\d+)-4\/statuses/)?.[1];
    return head ? Response.json([waiting(Number(head))]) : fake(url, init);
  }) as typeof fetch;
  try {
    const call = async () => {
      count.queries = 0;
      const request = new Request('https://example.test/api/waits/sync', {
        method: 'POST',
        headers: { origin: 'https://example.test', cookie: '__Host-session=token' },
      });
      const response = await respond(request, store, undefined, { GITHUB_TOKEN: 'key' }, waitStore(db));
      expect(response.status).toBe(200);
      expect(count.queries).toBeLessThanOrEqual(50);
      return (await response.json()) as { waits: { number: number; url: string; since: string }[]; more: boolean };
    };
    let answer = await call();
    expect(answer.more).toBe(true);
    for (let calls = 1; answer.more && calls < 40; calls++) answer = await call();
    expect(answer.more).toBe(false);
    expect(answer.waits).toHaveLength(COUNT);
    expect(answer.waits[0]).toEqual({
      repository: 'one',
      number: 1,
      url: 'https://github.com/owner/one/pull/1',
      since: '2026-12-29T20:00:00.000Z',
    });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('refuses to start a reading for a visitor or for another site', async () => {
  const { db } = database();
  const store = authStore(db);
  await store.saveSession(toBase64Url(await sha256('token')), Date.now() + 60_000);
  const post = async (headers: Record<string, string>) => {
    const request = new Request('https://example.test/api/waits/sync', { method: 'POST', headers });
    return (await respond(request, store, undefined, {}, waitStore(db))).status;
  };
  expect(await post({ origin: 'https://example.test' })).toBe(401);
  expect(await post({ origin: 'https://other.test', cookie: '__Host-session=token' })).toBe(403);
});

test('waits stored for a project that is no longer followed are not listed, and stay stored', async () => {
  const { db } = database();
  const store = authStore(db);
  await store.saveSession(toBase64Url(await sha256('token')), Date.now() + 60_000);
  const data = fixture();
  data.issues['owner/one'].length = 1;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { headers: Record<string, string> }) => {
    if (url.includes('/pulls/1/commits')) return Response.json([{ sha: 'head' }]);
    if (url.includes('/commits/head/statuses')) return Response.json([waiting(1)]);
    return fixtureFetch(data)(url, init);
  }) as typeof fetch;
  const call = async () => {
    const request = new Request('https://example.test/api/waits/sync', {
      method: 'POST',
      headers: { origin: 'https://example.test', cookie: '__Host-session=token' },
    });
    const response = await respond(request, store, undefined, { GITHUB_TOKEN: 'key' }, waitStore(db));
    return ((await response.json()) as { waits: unknown[] }).waits;
  };
  try {
    expect(await call()).toHaveLength(1);
    // The common case first: not archived, without the topic. Then a closed project.
    for (const change of [{ topics: [] }, { topics: ['agent-team'], archived: true }]) {
      Object.assign(data.repositories[0] as object, change);
      expect(await call()).toEqual([]);
    }
    expect(await waitStore(db).readOpen()).toHaveLength(1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('the tool stays listed with its waiting pull request, another repository without the topic does not', async () => {
  const { db } = database();
  const store = authStore(db);
  await store.saveSession(toBase64Url(await sha256('token')), Date.now() + 60_000);
  const [one] = fixture().repositories;
  const names = ['projects-management', 'delta'];
  const data = {
    key: 'key',
    repositories: names.map((name, id) => ({ ...one, id, name, full_name: `owner/${name}`, topics: [] })),
    issues: Object.fromEntries(names.map((name) => [`owner/${name}`, fixture().issues['owner/one'].slice(0, 1)])),
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { headers: Record<string, string> }) => {
    if (url.includes('/pulls/1/commits')) return Response.json([{ sha: 'head' }]);
    if (url.includes('/commits/head/statuses')) return Response.json([waiting(1)]);
    return fixtureFetch(data)(url, init);
  }) as typeof fetch;
  const ask = async (path: string, method: string) => {
    const headers = { origin: 'https://example.test', cookie: '__Host-session=token' };
    const request = new Request(`https://example.test${path}`, { method, headers });
    const env = { GITHUB_TOKEN: 'key' };
    return (await respond(request, store, undefined, env, waitStore(db))).json();
  };
  try {
    const { projects } = (await ask('/api/projects', 'GET')) as { projects: { name: string }[] };
    expect(projects.map(({ name }) => name)).toEqual(['projects-management']);
    const { waits } = (await ask('/api/waits/sync', 'POST')) as { waits: { repository: string }[] };
    expect(waits.map(({ repository }) => repository)).toEqual(['projects-management']);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a failure to read the tool is said, and the other waits are still listed', async () => {
  const { db } = database();
  const store = authStore(db);
  await store.saveSession(toBase64Url(await sha256('token')), Date.now() + 60_000);
  const data = fixture();
  data.issues['owner/one'].length = 1;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { headers: Record<string, string>; body?: string }) => {
    if (String(init.body).includes('query ToolWaits')) return new Response(null, { status: 502 });
    if (url.includes('/pulls/1/commits')) return Response.json([{ sha: 'head' }]);
    if (url.includes('/commits/head/statuses')) return Response.json([waiting(1)]);
    return fixtureFetch(data)(url, init);
  }) as typeof fetch;
  try {
    const request = new Request('https://example.test/api/waits/sync', {
      method: 'POST',
      headers: { origin: 'https://example.test', cookie: '__Host-session=token' },
    });
    const response = await respond(request, store, undefined, { GITHUB_TOKEN: 'key' }, waitStore(db));
    expect(await response.json()).toMatchObject({ waits: [{ repository: 'one', number: 1 }], toolUnread: true });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a pull request of the tool that both readings find is listed once, with the time of the gate', async () => {
  const { db } = database();
  const store = authStore(db);
  await store.saveSession(toBase64Url(await sha256('token')), Date.now() + 60_000);
  const data = fixture();
  data.issues['owner/one'].length = 1;
  const [repository] = data.repositories;
  Object.assign(repository as object, { name: 'projects-management', topics: [] });
  const found = { number: 1, autoMerge: '2026-12-29T21:00:00Z', head: 'head', committed: '2026-12-29T19:00:00Z' };
  const fake = fixtureFetch({ ...data, pulls: { 'owner/one': [found] } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { headers: Record<string, string> }) => {
    if (url.includes('/pulls/1/commits')) return Response.json([{ sha: 'head' }]);
    if (url.includes('/commits/head/statuses')) return Response.json([waiting(1)]);
    return fake(url, init);
  }) as typeof fetch;
  try {
    const request = new Request('https://example.test/api/waits/sync', {
      method: 'POST',
      headers: { origin: 'https://example.test', cookie: '__Host-session=token' },
    });
    const response = await respond(request, store, undefined, { GITHUB_TOKEN: 'key' }, waitStore(db));
    const { waits } = (await response.json()) as { waits: object[] };
    expect(waits).toHaveLength(1);
    expect(waits[0]).toMatchObject({ number: 1, since: '2026-12-29T20:00:00.000Z' });
    expect(waits[0]).not.toHaveProperty('unchecked');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('waits are listed oldest first, those without a start time last', async () => {
  const { db } = database();
  const store = authStore(db);
  await store.saveSession(toBase64Url(await sha256('token')), Date.now() + 60_000);
  const data = fixture();
  Object.assign(data.repositories[0] as object, { name: 'projects-management', topics: [] });
  const pull = (number: number, enabled: string, committed: string) => ({
    number,
    autoMerge: `2026-12-29T${enabled}:00Z`,
    head: `head${number}`,
    committed: `2026-12-29T${committed}:00Z`,
  });
  const pulls = [pull(1, '12:00', '12:30'), pull(2, '14:00', '11:00'), pull(3, '13:00', '11:00')];
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixtureFetch({
    ...data,
    issues: { 'owner/one': [] },
    pulls: { 'owner/one': pulls },
  }) as typeof fetch;
  try {
    const request = new Request('https://example.test/api/waits/sync', {
      method: 'POST',
      headers: { origin: 'https://example.test', cookie: '__Host-session=token' },
    });
    const response = await respond(request, store, undefined, { GITHUB_TOKEN: 'key' }, waitStore(db));
    const { waits } = (await response.json()) as { waits: { number: number }[] };
    expect(waits.map(({ number }) => number)).toEqual([3, 2, 1]);
  } finally {
    globalThis.fetch = realFetch;
  }
});
