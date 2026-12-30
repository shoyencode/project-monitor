import { expect, test, vi } from 'vitest';
import { type GitHubPost, readOverview } from './overview';
import { API } from './projects';

/** `count` closed issues served 100 at a time, the first `notPlanned` of them as not planned. */
function closed(count: number, notPlanned: number, from = 0) {
  const nodes = [...Array(Math.min(100, count - from)).keys()].map((i) => ({
    stateReason: from + i < notPlanned ? 'NOT_PLANNED' : 'COMPLETED',
  }));
  const end = from + nodes.length;
  return { nodes, pageInfo: { hasNextPage: end < count, endCursor: String(end) } };
}

type Sizes = { closed: number; notPlanned?: number; open?: number; blocked?: number; inProgress?: number };

/** A GitHub with these repositories, answering both queries. */
function github(sizes: Sizes[]) {
  const node = (i: number) => {
    const { closed: count, notPlanned = 0, open = 0, blocked = 0, inProgress = 0 } = sizes[i] as Sizes;
    const issues = [...Array(inProgress).keys()].map((n) => ({ number: n + 1, title: `Issue ${n + 1}`, url: 'u' }));
    return {
      id: String(i),
      name: `repo-${i}`,
      url: `https://github.com/owner/repo-${i}`,
      left: { totalCount: open },
      blocked: { totalCount: blocked },
      isArchived: false,
      repositoryTopics: { nodes: [{ topic: { name: 'agent-team' } }] },
      inProgress: { nodes: issues },
      closed: closed(count, notPlanned),
    };
  };
  return vi.fn<GitHubPost>(async (_url, { body }) => {
    const { query, variables } = JSON.parse(body);
    if (query.startsWith('query Repositories')) {
      const from = Number(variables.after ?? 0);
      const nodes = sizes.slice(from, from + 50).map((_, i) => node(from + i));
      const pageInfo = { hasNextPage: from + 50 < sizes.length, endCursor: String(from + 50) };
      return Response.json({ data: { viewer: { repositories: { nodes, pageInfo } } } });
    }
    const data: Record<string, unknown> = {};
    for (let i = 0; `id${i}` in variables; i++) {
      const { closed: count, notPlanned = 0 } = sizes[Number(variables[`id${i}`])] as Sizes;
      data[`r${i}`] = { closed: closed(count, notPlanned, Number(variables[`after${i}`])) };
    }
    return Response.json({ data });
  });
}

test('reads 100 repositories with many issues within 50 requests', async () => {
  const post = github(Array.from({ length: 100 }, () => ({ closed: 1000 })));
  const projects = await readOverview('key', post);
  expect(projects).toHaveLength(100);
  expect(projects.every(({ done }) => done === 1000)).toBe(true);
  // 2 pages of repositories, then 9 more pages of closed issues for 2 batches of 50 repositories.
  expect(post).toHaveBeenCalledTimes(20);
});

test('counts and orders the states as the dashboard rules say', async () => {
  const post = github([
    { closed: 250, notPlanned: 120, open: 3, inProgress: 1 },
    { closed: 0, open: 2, blocked: 1, inProgress: 1 },
    { closed: 0, open: 1 },
    { closed: 1 },
  ]);
  const projects = await readOverview('key', post);
  expect(projects.map(({ state, done, left }) => [state, done, left])).toEqual([
    ['In progress', 130, 3],
    ['Blocked', 0, 2],
    ['To do', 0, 1],
    ['Done', 1, 0],
  ]);
  expect(projects[0]?.currentWork).toEqual([{ number: 1, title: 'Issue 1', url: 'u' }]);
});

test('counts an issue closed as a duplicate as done, and one closed as not planned not', async () => {
  const reasons = ['COMPLETED', 'DUPLICATE', null, 'NOT_PLANNED'];
  const node = {
    id: '1',
    left: { totalCount: 0 },
    blocked: { totalCount: 0 },
    isArchived: false,
    repositoryTopics: { nodes: [{ topic: { name: 'agent-team' } }] },
    inProgress: { nodes: [] },
    closed: { nodes: reasons.map((stateReason) => ({ stateReason })), pageInfo: { hasNextPage: false } },
  };
  const post: GitHubPost = async () =>
    Response.json({ data: { viewer: { repositories: { nodes: [node], pageInfo: { hasNextPage: false } } } } });
  expect((await readOverview('key', post))[0]?.done).toBe(3);
});

test('sends the key to GitHub only, and fails on a refusal or a partial answer', async () => {
  const post = github([{ closed: 0 }]);
  await readOverview('key', post);
  expect(post.mock.calls[0]?.[0]).toBe(`${API}/graphql`);

  const refused: GitHubPost = async () => new Response(null, { status: 401 });
  await expect(readOverview('key', refused)).rejects.toMatchObject({ status: 401 });

  const partial: GitHubPost = async () => Response.json({ data: {}, errors: [{ message: 'private name' }] });
  await expect(readOverview('key', partial)).rejects.toThrow('GitHub answered 200');
});

test('counts the finished issues of each of the last 8 weeks, over every page', async () => {
  const now = Date.parse('2026-06-30T12:00:00Z');
  vi.useFakeTimers({ now });
  const ago = (days: number, stateReason = 'COMPLETED') => ({
    stateReason,
    closedAt: new Date(now - days * 24 * 60 * 60 * 1000).toISOString(),
  });
  const first = [ago(-0.01), ago(6.9), ago(7), ago(1, 'NOT_PLANNED'), ago(1, 'DUPLICATE'), ago(55.9), ago(56)];
  const node = {
    id: '1',
    left: { totalCount: 0 },
    blocked: { totalCount: 0 },
    isArchived: false,
    repositoryTopics: { nodes: [{ topic: { name: 'agent-team' } }] },
    inProgress: { nodes: [] },
    closed: { nodes: first, pageInfo: { hasNextPage: true, endCursor: 'next' } },
  };
  const post: GitHubPost = async (_url, { body }) => {
    if (JSON.parse(body).query.startsWith('query MoreClosed'))
      return Response.json({ data: { r0: { closed: { nodes: [ago(8)], pageInfo: { hasNextPage: false } } } } });
    const pageInfo = { hasNextPage: false };
    return Response.json({ data: { viewer: { repositories: { nodes: [node], pageInfo } } } });
  };
  const [project] = await readOverview('key', post);
  vi.useRealTimers();
  expect(project?.pace).toEqual([1, 0, 0, 0, 0, 0, 2, 2]);
  expect(project?.done).toBe(7);
});
