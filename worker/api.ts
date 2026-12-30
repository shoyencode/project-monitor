import { handleAuth, isSignedIn } from './auth/routes';
import type { AuthStore } from './data/auth';
import type { WaitStore } from './data/waits';
import { answerHistory, answerProject, answerProjects, answerWaits, type GitHubBindings } from './github/answer';

/**
 * Entry point of the API. Everything under /api/ comes here; the rest is served as static files.
 * Whatever is added below the session check is closed to visitors.
 */
export async function respond(
  request: Request,
  store: AuthStore,
  setupCode?: string,
  github: GitHubBindings = {},
  waits?: WaitStore,
): Promise<Response> {
  const { pathname, origin } = new URL(request.url);
  if (pathname === '/api/health') return Response.json({ ok: true });
  if (pathname.startsWith('/api/auth/')) return handleAuth(request, store, setupCode);
  if (!(await isSignedIn(request, store))) return Response.json({ error: 'Sign in first' }, { status: 401 });
  if (pathname === '/api/projects' && request.method === 'GET') return answerProjects(github);
  if (pathname === '/api/history' && request.method === 'GET') return answerHistory(github, waits);
  const name = pathname.match(/^\/api\/projects\/([\w.-]+)$/)?.[1];
  if (name && request.method === 'GET') return answerProject(name, github);
  if (waits && pathname === '/api/waits/sync' && request.method === 'POST') {
    // It writes to the database: only our own pages may ask for it.
    if (request.headers.get('origin') !== origin) return Response.json({ error: 'Request refused' }, { status: 403 });
    return answerWaits(github, waits);
  }
  return Response.json({ error: 'Unknown address' }, { status: 404 });
}
