// api/ingest/[...slug].js
// Vercel Edge Function — proxies ALL PostHog traffic (GET + POST) through your domain.
//
// Two bugs fixed vs previous version:
// 1. Requests upstream with Accept-Encoding: identity so PostHog returns raw (uncompressed)
//    content. Without this the Edge runtime decompresses the body but keeps the
//    content-encoding: gzip header, causing NS_ERROR_CORRUPTED_CONTENT in the browser.
// 2. Reads POST body as ArrayBuffer before forwarding — passing req.body (a ReadableStream)
//    directly to fetch() fails silently in the Edge runtime.

export const config = { runtime: 'edge' };

export default async function handler(req) {
  const url = new URL(req.url);

  // Strip /api/ingest prefix to get the real PostHog path
  const posthogPath = url.pathname.replace(/^\/api\/ingest/, '') || '/';

  const isStatic  = posthogPath.startsWith('/static/');
  const targetHost = isStatic
    ? 'https://us-assets.i.posthog.com'
    : 'https://us.i.posthog.com';

  const targetUrl = `${targetHost}${posthogPath}${url.search}`;

  const headers = new Headers(req.headers);
  headers.set('host', isStatic ? 'us-assets.i.posthog.com' : 'us.i.posthog.com');
  // Request uncompressed content — prevents double-decompression corruption
  headers.set('accept-encoding', 'identity');

  // Read POST/PUT/PATCH body as ArrayBuffer — ReadableStream forwarding is unreliable
  // in the Edge runtime and causes silent 405s from the upstream
  let body = null;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    body = await req.arrayBuffer();
  }

  const response = await fetch(targetUrl, {
    method : req.method,
    headers,
    body,
  });

  // Strip encoding headers — content is already raw since we requested identity above
  const responseHeaders = new Headers(response.headers);
  responseHeaders.delete('content-encoding');
  responseHeaders.delete('transfer-encoding');

  return new Response(response.body, {
    status : response.status,
    headers: responseHeaders,
  });
}
