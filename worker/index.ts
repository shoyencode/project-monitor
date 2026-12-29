import { respond } from './api';
import { authStore } from './data/auth';

/** SETUP_CODE is a secret set by hand online: it can be missing, and registration is then closed. */
type Bindings = { DB: D1Database; SETUP_CODE?: string };

export default {
  async fetch(request, env) {
    const response = await respond(request, authStore(env.DB), env.SETUP_CODE);
    response.headers.set('cache-control', 'no-store');
    return response;
  },
} satisfies ExportedHandler<Bindings>;
