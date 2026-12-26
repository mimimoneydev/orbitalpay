/**
 * Public origin + share-code helpers for links the app hands out
 * (`challengeUrl`, `payUrl`, x402 `resource.url`).
 *
 * Locally the request's Host header is `localhost:3000` and is used directly.
 * Behind the WorkBuddy publishing proxy the upstream Host is the loopback
 * address without a port (`127.0.0.1`), so the configured public origin
 * (`NEXT_PUBLIC_APP_URL`) is used instead. When the app is served behind a
 * share-code link, `NEXT_PUBLIC_SHARE_CODE` is appended so the generated links
 * work for browsers/agents that have not visited the share link yet.
 */
export function publicOrigin(request: Request): string {
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || request.headers.get('host')?.trim() || '';
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const loopbackWithoutPort = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(host);
  const configured = (process.env.PUBLIC_ORIGIN || process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '');
  if (host && !loopbackWithoutPort) {
    const proto = forwardedProto || (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) ? 'http' : 'https');
    return `${proto}://${host}`;
  }
  if (configured) return configured;
  if (host) return `${forwardedProto || 'http'}://${host}`;
  return new URL(request.url).origin;
}

/** `?sharecode=…` / `&sharecode=…` when the published app is behind a share link. */
export function shareQuery(separator: '?' | '&' = '?'): string {
  const code = process.env.NEXT_PUBLIC_SHARE_CODE;
  return code ? `${separator}sharecode=${encodeURIComponent(code)}` : '';
}
