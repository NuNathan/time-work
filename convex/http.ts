import { httpRouter } from 'convex/server';
import { httpAction } from './_generated/server';
import { handleWebhook, verifyWebhook } from './plaid';

const http = httpRouter();

// Plaid's webhooks: new transactions, and banks that need signing in again.
// Each request must carry Plaid's signature over its exact body.
http.route({
  path: '/plaid/webhook',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const body = await request.text();
    if (body.length > 100_000) return new Response(null, { status: 413 });
    if (!(await verifyWebhook(body, request.headers.get('Plaid-Verification'))))
      return new Response(null, { status: 401 });
    await handleWebhook(ctx, JSON.parse(body));
    return new Response(null, { status: 200 });
  }),
});

export default http;
