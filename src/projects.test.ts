import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchProjects, openedProject } from './projects';

function serverAnswers(response: Response) {
  vi.stubGlobal('fetch', async () => response);
}

afterEach(() => vi.unstubAllGlobals());

describe('fetchProjects', () => {
  it('gives the projects of the server', async () => {
    const project = { name: 'alpha', url: 'u', state: 'Done', currentWork: [], done: 1, left: 0 };
    serverAnswers(Response.json({ projects: [project] }));
    expect(await fetchProjects()).toEqual([project]);
  });

  it('says when the session has ended', async () => {
    serverAnswers(Response.json({ error: 'Sign in first' }, { status: 401 }));
    expect(await fetchProjects()).toBe('signed-out');
  });

  it('passes on the sentence the server wrote for the reader', async () => {
    serverAnswers(Response.json({ error: 'The GitHub key is not set up yet.' }, { status: 503 }));
    await expect(fetchProjects()).rejects.toThrow('The GitHub key is not set up yet.');
  });

  it('says that the server had a problem when the answer is not one of the application', async () => {
    for (const response of [new Response('<html>', { status: 502 }), Response.json(null), Response.json({})]) {
      serverAnswers(response);
      await expect(fetchProjects()).rejects.toThrow('The server had a problem. Try again later.');
    }
  });

  it('asks to check the connection when the request cannot be sent', async () => {
    vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(fetchProjects()).rejects.toThrow('Check your connection, then try again.');
  });
});

describe('openedProject', () => {
  it('reads the name in the address, even a malformed one', () => {
    expect(openedProject('#/a%2Db')).toBe('a-b');
    expect(openedProject('#/100%')).toBe('100%');
    expect(openedProject('')).toBe('');
  });
});
