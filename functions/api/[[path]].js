// Cloudflare Pages Function: every /api/* request goes to the app router.
import { handle } from '../../src/server/app.js';

export const onRequest = (context) => handle(context.request, context.env);
