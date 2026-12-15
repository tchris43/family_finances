import { encode, getToken } from "next-auth/jwt";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  SESSION_COOKIE_NAME,
  SESSION_COOKIE_SECURE,
  SESSION_MAX_AGE_SECONDS,
  SESSION_RENEW_AFTER_SECONDS,
} from "@/lib/session-cookie";

/**
 * Edge-safe auth gate (no full NextAuth import — that was crashing on Vercel
 * with MIDDLEWARE_INVOCATION_FAILED).
 */
export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  // Sign-in pages bounce a signed-in user home; /reset, /forgot and /privacy
  // stay open to everyone (a reset link must work even if some other login is
  // active).
  const isAuthPage =
    pathname.startsWith("/login") || pathname.startsWith("/signup");
  const isOpen =
    isAuthPage ||
    pathname.startsWith("/reset") ||
    pathname.startsWith("/forgot") ||
    pathname.startsWith("/privacy");

  const token = await getToken({
    req,
    secret: process.env.AUTH_SECRET,
    secureCookie: SESSION_COOKIE_SECURE,
  });

  const isLoggedIn = !!token;

  if (!isLoggedIn && !isOpen) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(url);
  }

  if (isLoggedIn && isAuthPage) {
    const url = req.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }

  const res = NextResponse.next();
  if (token) await renewSessionCookie(token, res);
  return res;
}

/**
 * Sliding sign-in: once a day, re-issue the session cookie with a fresh
 * expiry so the household stays signed in as long as they keep using the app.
 * The token's contents (user id, household id) are carried over unchanged;
 * only iat/exp move. AUDIT: if AUTH_SECRET is rotated, getToken fails to
 * decode the old cookie, so there is nothing to renew and everyone signs in
 * again, same as before.
 */
async function renewSessionCookie(
  token: Awaited<ReturnType<typeof getToken>> & object,
  res: NextResponse,
) {
  const secret = process.env.AUTH_SECRET;
  const issuedAt = typeof token.iat === "number" ? token.iat : 0;
  const now = Math.floor(Date.now() / 1000);
  if (!secret || now - issuedAt < SESSION_RENEW_AFTER_SECONDS) return;

  const value = await encode({
    token,
    secret,
    salt: SESSION_COOKIE_NAME,
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  res.cookies.set(SESSION_COOKIE_NAME, value, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: SESSION_COOKIE_SECURE,
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export const config = {
  // Icons and manifests stay public: browsers fetch the manifest without
  // cookies, so gating it sent "Add to Home Screen" a login page instead.
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|svg|ico|webmanifest)$).*)",
  ],
};
