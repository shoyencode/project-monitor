import { expect, test, vi } from 'vitest';
import { readHistory } from './history';
import type { GitHubPost } from './overview';

type Fake = { updated: number; events?: [string, number, string?][]; created?: number; merged?: number };

const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 3_600_000).toISOString();

const item = (number: number, { updated, events = [], created = 0, merged }: Fake) => ({
  number,
  title: `Item ${number}`,
  url: 'u',
  createdAt: day(created),
  updatedAt: day(updated),
  mergedAt: merged === undefined ? null : day(merged),
  timelineItems: {
    nodes: events.map(([__typename, at, name]) => ({ __typename, createdAt: day(at), label: name && { name } })),
  },
});

const page = (items: Fake[], from: number) => ({
  nodes: items.slice(from, from + 20).map((each, i) => item(from + i + 1, each)),
  pageInfo: { hasNextPage: from + 20 < items.length, endCursor: String(from + 20) },
});

/** A GitHub with these repositories, their issues and pull requests last changed first. */
type Repo = { issues?: Fake[]; pulls?: Fake[]; name?: string; topics?: string[]; archived?: boolean };

function github(repositories: Repo[]) {
  const lists = (i: number, from = 0) => ({
    issues: page(repositories[i]?.issues ?? [], from),
    pullRequests: page(repositories[i]?.pulls ?? [], from),
  });
  return vi.fn<GitHubPost>(async (_url, { body }) => {
    const { query, variables } = JSON.parse(body);
    if (query.startsWith('query History')) {
      const from = Number(variables.after ?? 0);
      const nodes = repositories
        .slice(from, from + 50)
        .map(({ name, topics = ['agent-team'], archived = false }, i) => ({
          id: String(from + i),
          name: name ?? `repo-${from + i}`,
          isArchived: archived,
          repositoryTopics: { nodes: topics.map((topic) => ({ topic: { name: topic } })) },
          ...lists(from + i),
        }));
      const pageInfo = { hasNextPage: from + 50 < repositories.length, endCursor: String(from + 50) };
      return Response.json({ data: { viewer: { repositories: { nodes, pageInfo } } } });
    }
    const data: Record<string, unknown> = {};
    for (let i = 0; `id${i}` in variables; i++)
      data[`r${i}`] = lists(Number(variables[`id${i}`]), Number(variables[`after${i}`]));
    return Response.json({ data });
  });
}

/** `count` issues opened one after the other, the last one first. */
const opened = (count: number, last: number) =>
  Array.from({ length: count }, (_, i) => ({ updated: last - i, created: last - i }));

test('reads on while a list can still hold one of the latest 50 events, then stops', async () => {
  const post = github([{ issues: opened(200, 1000) }, { issues: opened(200, 100) }]);
  const { events, partial } = await readHistory('key', post);
  expect(events.map(({ at }) => at)).toEqual(opened(50, 1000).map(({ created }) => day(created)));
  expect(partial).toBe(false);
  // The first page, then two more pages of the first repository only.
  expect(post).toHaveBeenCalledTimes(3);
});

test('finds an old issue changed lately behind others that changed without an event', async () => {
  const quiet = Array.from({ length: 60 }, (_, i) => ({ updated: 900 - i, created: 1 }));
  const post = github([
    { issues: [...quiet, { updated: 800, created: 1, events: [['LabeledEvent', 800, 'blocked']] }] },
    { issues: opened(60, 500) },
  ]);
  const { events } = await readHistory('key', post);
  expect(events[0]).toMatchObject({ project: 'repo-0', kind: 'blocked', at: day(800) });
});

test('stays within the request limit with any number of repositories and says when it stopped early', async () => {
  const all = await readHistory('key', github(Array.from({ length: 500 }, () => ({ issues: opened(1, 1) }))));
  expect(all.partial).toBe(false);
  const post = github(Array.from({ length: 2500 }, () => ({ issues: opened(1, 1) })));
  expect((await readHistory('key', post)).partial).toBe(true);
  expect(post).toHaveBeenCalledTimes(40);
});

test('counts a merge once, and keeps a closing that came before it', async () => {
  const pulls: Fake[] = [
    {
      updated: 4,
      created: 1,
      merged: 4,
      events: [
        ['ClosedEvent', 2],
        ['ReopenedEvent', 3],
        ['ClosedEvent', 4],
      ],
    },
  ];
  const { events } = await readHistory('key', github([{ pulls }]));
  expect(events.map(({ kind }) => kind)).toEqual(['merged', 'closed', 'opened']);
});

test('shows followed projects and the tool only, and reads no further in the others', async () => {
  const post = github([
    { name: 'followed', issues: opened(1, 1) },
    { name: 'projects-management', topics: [], issues: opened(1, 2) },
    { name: 'no-topic', topics: ['website'], issues: opened(30, 900) },
    { name: 'closed-project', archived: true, issues: opened(30, 900) },
  ]);
  const { events } = await readHistory('key', post);
  expect(events.map(({ project }) => project)).toEqual(['projects-management', 'followed']);
  expect(post).toHaveBeenCalledTimes(1);
});

test('stays within the request limit when the repositories used it up and a list is still due', async () => {
  const busy = Array.from({ length: 400 }, (_, i) => ({ updated: 900 - i, created: 1 }));
  const others = Array.from({ length: 2499 }, () => ({ issues: opened(1, 1) }));
  const post = github([{ issues: busy }, ...others]);
  expect((await readHistory('key', post)).partial).toBe(true);
  expect(post).toHaveBeenCalledTimes(40);
});

test('shows the approval asked on a pull request that no list was read down to, or says one is missing', async () => {
  // The first page of the second repository already holds 50 events, all newer than what follows its 20 pulls.
  const events = (at: number): Fake => ({ updated: at, created: at, merged: at, events: [['ReopenedEvent', at]] });
  const pulls = Array.from({ length: 21 }, (_, i) => events(900 - i));
  const fake = github([{ pulls }, { issues: opened(60, 1000) }]);
  const post = vi.fn<GitHubPost>(async (url, init) => {
    const { query, variables } = JSON.parse(init.body);
    if (query.startsWith('query WaitedPulls')) {
      const pullRequest = variables.n0 === 99 ? { number: 99, title: 'Old pull', url: 'u99' } : null;
      return Response.json({ data: { p0: { name: 'repo-0', pullRequest } } });
    }
    const response = await fake(url, init);
    const body = (await response.json()) as {
      data: { viewer?: { repositories: { nodes: { databaseId?: number }[] } } };
    };
    for (const [i, node] of (body.data.viewer?.repositories.nodes ?? []).entries()) node.databaseId = i;
    return Response.json(body);
  });
  const asked = (number: number) => async () => {
    const at = Date.parse(day(2000));
    const status = {
      repoId: 0,
      number,
      source: 'status' as const,
      githubId: 1,
      sha: 'a',
      kind: 'waiting' as const,
      at,
    };
    return [{ repoId: 0, number, facts: [status], shas: ['a'], heads: ['a'], others: [] }];
  };
  const found = await readHistory('key', post, asked(99));
  expect(found.events[0]).toMatchObject({ project: 'repo-0', title: 'Old pull', kind: 'approval_asked' });
  expect(found.partial).toBe(false);
  expect((await readHistory('key', post, asked(98))).partial).toBe(true);
});
