import { NextResponse, type NextRequest } from 'next/server';

/*
 * docs/02 §11: a nonce-based Content-Security-Policy on every response, and a fast
 * redirect to /sign-in when there is no session cookie at all. This is NOT the security
 * boundary: every page, Server Action and Route Handler checks the session itself.
 */

// Either name of the session cookie (auth/cookies.ts): secure on https, plain on localhost.
const sessionCookies = ['__Host-session', 'worklog_session'];
// The sync route checks its own shared secret (BR-56); it never has a session cookie.
const publicPaths = ['/sign-in', '/auth/github', '/auth/github/callback', '/api/github-sync'];

export function contentSecurityPolicy(
  nonce: string,
  { isDevelopment, isHttps, r2AccountId }: { readonly isDevelopment: boolean; readonly isHttps: boolean; readonly r2AccountId?: string | undefined },
): string {
  // BR-63: the browser uploads reported issues' files straight to this account's R2 endpoint.
  const r2 = r2AccountId !== undefined && /^[a-f0-9]{32}$/.test(r2AccountId) ? ` https://${r2AccountId}.r2.cloudflarestorage.com` : '';
  return [
    "default-src 'self'",
    // 'strict-dynamic' lets Next.js's nonce'd bootstrap load its own chunks.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDevelopment ? " 'unsafe-eval'" : ''}`,
    `style-src 'self'${isDevelopment ? " 'unsafe-inline'" : ` 'nonce-${nonce}'`}`,
    // BR-62: GitHub avatars on the Members page.
    "img-src 'self' data: blob: https://avatars.githubusercontent.com",
    "font-src 'self'",
    `connect-src 'self'${r2}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // Only on https: on http://localhost, Safari would upgrade the app's own assets and break.
    ...(isHttps ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const isPublic = publicPaths.includes(pathname) || pathname.startsWith('/preview');
  if (!isPublic && !sessionCookies.some((name) => request.cookies.has(name))) {
    const signIn = new URL('/sign-in', request.url);
    // Only the path is carried over; /auth/github validates it again (open-redirect safe).
    signIn.searchParams.set('next', `${pathname}${search}`);
    return NextResponse.redirect(signIn);
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = contentSecurityPolicy(nonce, {
    isDevelopment: process.env.NODE_ENV === 'development',
    isHttps: process.env['APP_URL']?.startsWith('https://') ?? true,
    r2AccountId: process.env['R2_ACCOUNT_ID'],
  });
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  // Next.js reads the policy from the request to put the nonce on its own scripts.
  headers.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: '/((?!_next/static|_next/image|favicon.ico).*)',
      missing: [{ type: 'header', key: 'next-router-prefetch' }],
    },
  ],
};
