import { appOrigin } from "./env.ts";

// 004 research R11. Behind a TLS-terminating proxy the container sees plain
// HTTP, so the request URL can't tell us the public origin. When APP_ORIGIN
// is set it is the only trusted origin. Otherwise use the request, as before.
type RequestLike = {
  nextUrl: { protocol: string };
  headers: Headers;
};

export function expectedOrigin(request: RequestLike) {
  const configured = appOrigin();
  if (configured) return configured;
  const host = request.headers.get("host");
  return host ? request.nextUrl.protocol + "//" + host : undefined;
}

export function isSameOrigin(request: RequestLike) {
  const expected = expectedOrigin(request);
  return Boolean(expected) && request.headers.get("origin") === expected;
}

export function secureCookies(request: RequestLike) {
  return expectedOrigin(request)?.startsWith("https:") ?? false;
}
