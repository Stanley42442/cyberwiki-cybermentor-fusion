// api/ingest/[...slug].js
// Vercel Edge Function — proxies ALL PostHog requests (GET and POST) to PostHog's servers.
// Vercel's vercel.json rewrites only work for GET when the destination is external,
// so this function handles the full proxy including event ingestion (POST).

export const config = { runtime: 'edge' };

export default async function handler(req) {
  const url = new URL(req.url);

  // Strip the /api/ingest prefix to get the real PostHog path
  const posthogPath = url.pathname.replace(/^\/api\/ingest/, '') || '/';

  // Static assets come from a different host than event/flag endpoints
  const isStatic = posthogPath.startsWith('/static/');
  const targetHost = isStatic
    ? 'https://us-assets.i.posthog.com'
    : 'https://us.i.posthog.com';

  const targetUrl = `${targetHost}${posthogPath}${url.search}`;

  // Forward all headers except host (must be overridden to the target)
  const headers = new Headers(req.headers);
  headers.set('host', isStatic ? 'us-assets.i.posthog.com' : 'us.i.posthog.com');

  const response = await fetch(targetUrl, {
    method : req.method,
    headers,
    // Pass body for POST/PUT/PATCH — null for GET/HEAD/OPTIONS
    body   : ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? null : req.body,
  });

  // Return the upstream response as-is (status, headers, body)
  return new Response(response.body, {
    status : response.status,
    headers: response.headers,
  });
}
