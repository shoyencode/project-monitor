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
  const count = { queries: 0, rows: 0 };
  const statement = (sql: string, values: SQLInputValue[] = []) => {
    const rows = () => {
      count.queries++;
      const found = sqlite.prepare(sql).all(...values);
      count.rows += found.length;
      return found;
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

/** A repository with `count` open pull requests, the head of each waiting for approval. */
function fixture(count = COUNT) {
  const numbers = Array.from({ length: count }, (_, i) => i + 1);
  const commits = (number: number) => Array.from({ length: COMMITS }, (_, i) => `${number}-${i}`);
  const repository = {
    id: 7,
    name: 'one',
    full_name: 'owner/one',
    html_url: 'https://github.com/owner/one',
    topics: ['agent-team'],
  };
  return {
    key: 'key',
    repositories: [{ ...repository, owner: { login: 'owner' } }],
    issues: {},
    approvals: {
      'owner/one': numbers.map((number) => ({ number, closed_at: null, commits: commits(number), reviews: [] })),
    },
    statuses: Object.fromEntries(numbers.map((number) => [commits(number).at(-1) as string, [waiting(number)]])),
  };
}

test('one call makes at most 50 database queries, the session check included, however much it reads', async () => {
  const { db, count } = database();
  const store = authStore(db);
  await store.saveSession(toBase64Url(await sha256('token')), Date.now() + 60_000);
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixtureFetch(fixture()) as typeof fetch;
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
  const data = fixture(1);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { headers: Record<string, string> }) =>
    fixtureFetch(data)(url, init)) as typeof fetch;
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
    issues: {},
    approvals: Object.fromEntries(names.map((name) => [`owner/${name}`, fixture(1).approvals['owner/one']])),
    statuses: fixture(1).statuses,
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixtureFetch(data) as typeof fetch;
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
  const data = fixture(1);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { headers: Record<string, string>; body?: string }) => {
    if (String(init.body).includes('query ToolWaits')) return new Response(null, { status: 502 });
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
  const data = fixture(1);
  const [repository] = data.repositories;
  Object.assign(repository as object, { name: 'projects-management', topics: [] });
  const found = { number: 1, autoMerge: '2026-12-29T21:00:00Z', head: 'head', committed: '2026-12-29T19:00:00Z' };
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixtureFetch({ ...data, pulls: { 'owner/one': [found] } }) as typeof fetch;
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
    approvals: {},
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

test('opening the history reads few stored rows, however much is stored', async () => {
  const { db, count } = database();
  const store = authStore(db);
  await store.saveSession(toBase64Url(await sha256('token')), Date.now() + 60_000);
  // 300 pull requests of a followed repository, each approved one minute after it was asked.
  const base = Date.now() - 24 * 3_600_000;
  const numbers = Array.from({ length: 300 }, (_, i) => i + 1);
  const waits = waitStore(db);
  await waits.save({
    facts: numbers.flatMap((number) => {
      const at = base + number * 120_000;
      const fact = { repoId: 7, number, sha: `head-${number}` };
      return [
        { ...fact, source: 'status' as const, githubId: number, kind: 'waiting' as const, at },
        { ...fact, source: 'review' as const, githubId: number, kind: 'approved' as const, at: at + 60_000 },
      ];
    }),
    commits: numbers.map((number) => ({ repoId: 7, number, shas: [`head-${number}`], seenAt: base, closed: true })),
    syncs: [],
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixtureFetch(fixture(0)) as typeof fetch;
  try {
    const call = async (method: string, path: string) => {
      const request = new Request(`https://example.test${path}`, {
        method,
        headers: { origin: 'https://example.test', cookie: '__Host-session=token' },
      });
      const response = await respond(request, store, undefined, { GITHUB_TOKEN: 'key' }, waits);
      expect(response.status).toBe(200);
      return response.json();
    };
    let calls = 0;
    while (((await call('POST', '/api/waits/sync')) as { more: boolean }).more && calls < 40) calls++;
    count.rows = 0;
    const history = (await call('GET', '/api/history')) as { waits: object };
    expect(history.waits).toEqual({ count: 300, median: 60_000, longest: 60_000 });
    expect(count.rows).toBeLessThanOrEqual(150);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('counts the waits that ended in the last 30 days, with their median and longest', async () => {
  const day = 24 * 3_600_000;
  const now = 100 * day;
  const store = waitStore(database().db);
  const wait = (since: number, until: number | null, number: number, repoId = 7) => ({
    repoId,
    number,
    waits: [{ since, until, approved: false }],
  });
  // Only a pull request marked to compute has its waits written: storing a fact marks it.
  let stored = 0;
  const compute = async (pulls: ReturnType<typeof wait>[]) => {
    stored++;
    const fact = { source: 'pull' as const, githubId: stored, sha: null, kind: 'opened' as const, at: 1 };
    const facts = pulls.map(({ repoId, number }) => ({ ...fact, repoId, number }));
    await store.save({ facts, commits: [], syncs: [] });
    const marked = await store.readStale(30);
    await store.saveWaits(
      pulls.map((pull) => {
        const found = marked.find(({ repoId, number }) => repoId === pull.repoId && number === pull.number);
        return { ...pull, version: found?.version ?? -1 };
      }),
    );
  };
  const stats = async () => (await store.readPast([7], 0, now - 30 * day, now)).stats;
  expect(await stats()).toEqual({ count: 0, median: 0, longest: 0 });
  await compute([
    wait(now - 8, now - 7, 1),
    wait(now - 9, now - 4, 2),
    wait(now - 9, now - 6, 3),
    wait(now - 2, null, 4),
    wait(0, now - 31 * day, 5),
    wait(now - 50, now - 1, 6, 8),
  ]);
  expect(await stats()).toEqual({ count: 3, median: 3, longest: 5 });
  await compute([wait(now - 20, now - 9, 5)]);
  expect(await stats()).toEqual({ count: 4, median: 4, longest: 11 });
  // Counted in full when it started before the 30 days and ended inside them.
  await compute([wait(60 * day, 75 * day, 5)]);
  expect((await stats()).longest).toBe(15 * day);
});

test('computes again only the pull requests of which something new is stored', async () => {
  const store = waitStore(database().db);
  const fact = { repoId: 7, source: 'status' as const, kind: 'waiting' as const, at: 1 };
  const batch = {
    facts: [{ ...fact, number: 1, githubId: 1, sha: 'a' }],
    commits: [{ repoId: 7, number: 1, shas: ['a'], seenAt: 1, closed: false }],
    syncs: [],
  };
  const done = async () => {
    const stale = await store.readStale(30);
    await store.saveWaits(stale.map(({ repoId, number, version }) => ({ repoId, number, version, waits: [] })));
    return stale.map(({ number }) => number);
  };
  await store.save(batch);
  expect(await done()).toEqual([1]);
  await store.save(batch);
  expect(await done()).toEqual([]);
  // The head of another pull request is a commit this one has a status of.
  await store.save({ ...batch, facts: [{ ...fact, number: 1, githubId: 2, sha: 'b' }], commits: [] });
  expect(await done()).toEqual([1]);
  await store.save({ ...batch, facts: [], commits: [{ repoId: 7, number: 2, shas: ['b'], seenAt: 2, closed: false }] });
  expect((await done()).sort()).toEqual([1, 2]);
  // Stored to while being computed: still to compute.
  await store.save({ ...batch, facts: [{ ...fact, number: 1, githubId: 3, sha: 'a' }] });
  const read = await store.readStale(30);
  await store.save({ ...batch, facts: [{ ...fact, number: 1, githubId: 4, sha: 'a' }] });
  await store.saveWaits(read.map(({ repoId, number, version }) => ({ repoId, number, version, waits: [] })));
  expect(await done()).toEqual([1]);
});

test('a reading that computed on less than is stored now does not replace newer waits', async () => {
  const store = waitStore(database().db);
  const fact = { repoId: 7, number: 1, source: 'status' as const, sha: 'a', kind: 'waiting' as const, at: 1 };
  const save = (githubId: number) => store.save({ facts: [{ ...fact, githubId }], commits: [], syncs: [] });
  const computed = async (until: number | null) => {
    const stale = await store.readStale(30);
    const waits = [{ since: 1, until, approved: until !== null }];
    return stale.map(({ repoId, number, version }) => ({ repoId, number, version, waits }));
  };
  const stored = async () => (await store.readPast([7], 0, 0, 100)).waits.map(({ until }) => until);
  await save(1);
  const slow = await computed(null);
  await save(2);
  await store.saveWaits(await computed(5));
  await store.saveWaits(slow);
  expect(await stored()).toEqual([5]);
  // The same once it was computed and then marked again.
  await save(3);
  await store.saveWaits(slow);
  expect(await stored()).toEqual([5]);
});
