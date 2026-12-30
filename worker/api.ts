import { handleAuth, isSignedIn } from './auth/routes';
import type { AuthStore } from './data/auth';
import { answerProject, answerProjects, type GitHubBindings } from './github/answer';

/**
 * Entry point of the API. Everything under /api/ comes here; the rest is served as static files.
 * Whatever is added below the session check is closed to visitors.
 */
export async function respond(
  request: Request,
  store: AuthStore,
  setupCode?: string,
  github: GitHubBindings = {},
): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/health') return Response.json({ ok: true });
  if (pathname.startsWith('/api/auth/')) return handleAuth(request, store, setupCode);
  if (!(await isSignedIn(request, store))) return Response.json({ error: 'Sign in first' }, { status: 401 });
  if (pathname === '/api/projects' && request.method === 'GET') return answerProjects(github);
  const name = pathname.match(/^\/api\/projects\/([\w.-]+)$/)?.[1];
  if (name && request.method === 'GET') return answerProject(name, github);
  return Response.json({ error: 'Unknown address' }, { status: 404 });
}
