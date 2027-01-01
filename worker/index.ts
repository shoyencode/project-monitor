import { respond } from './api';
import { authStore } from './data/auth';
import { waitStore } from './data/waits';
import type { GitHubBindings } from './github/answer';

/** SETUP_CODE is a secret set by hand online: it can be missing, and registration is then closed. */
type Bindings = GitHubBindings & { DB: D1Database; SETUP_CODE?: string };

export default {
  async fetch(request, env) {
    const response = await respond(request, authStore(env.DB), env.SETUP_CODE, env, waitStore(env.DB));
    response.headers.set('cache-control', 'no-store');
    // public/_headers only covers the static files. An answer of the API is data: nothing in it may load or run.
    response.headers.set('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    response.headers.set('x-content-type-options', 'nosniff');
    return response;
  },
} satisfies ExportedHandler<Bindings>;
