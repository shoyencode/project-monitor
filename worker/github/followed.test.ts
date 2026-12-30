import { expect, test } from 'vitest';
import { isFollowed } from './followed';
import { readOverview } from './overview';

test('a followed project has the factory topic and is not archived', () => {
  expect(isFollowed({ topics: ['website', 'agent-team'], archived: false })).toBe(true);
  expect(isFollowed({ topics: ['website'], archived: false })).toBe(false);
  expect(isFollowed({ topics: ['agent-team'], archived: true })).toBe(false);
  expect(isFollowed({})).toBe(false);
  expect(isFollowed({ name: 'projects-management', topics: [] })).toBe(true);
  expect(isFollowed({ name: 'another-tool', topics: [] })).toBe(false);
});

// The factory marks a pause with the variable STATE of the repository only: its topic and archived state stay.
test('a paused project stays on the dashboard', async () => {
  const node = {
    id: '1',
    name: 'paused',
    url: 'https://github.com/owner/paused',
    isArchived: false,
    repositoryTopics: { nodes: [{ topic: { name: 'agent-team' } }] },
    left: { totalCount: 1 },
    blocked: { totalCount: 0 },
    inProgress: { nodes: [] },
    closed: { nodes: [], pageInfo: { hasNextPage: false } },
  };
  const repositories = { nodes: [node], pageInfo: { hasNextPage: false } };
  const projects = await readOverview('key', async () => Response.json({ data: { viewer: { repositories } } }));
  expect(projects.map(({ name }) => name)).toEqual(['paused']);
});
