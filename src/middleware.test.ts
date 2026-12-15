/**
 * Sliding sign-in: the middleware renews an older session cookie so a phone
 * that keeps using the app stays signed in.
 * Fails if: renewal stops happening, renews on every request, changes who the
 * cookie belongs to, or starts issuing cookies to signed-out visitors.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { decode, encode } from "next-auth/jwt";
import { middleware } from "@/middleware";
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
} from "@/lib/session-cookie";

const SECRET = "test-secret-at-least-32-characters-long!!";
const DAY = 24 * 60 * 60;

beforeAll(() => {
  process.env.AUTH_SECRET = SECRET;
});
afterEach(() => {
  vi.useRealTimers();
});

async function cookieIssuedDaysAgo(days: number) {
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() - days * DAY * 1000);
  const value = await encode({
    token: { sub: "user-1", householdId: "house-1", email: "a@b.c" },
    secret: SECRET,
    salt: SESSION_COOKIE_NAME,
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  vi.useRealTimers();
  return value;
}

function request(path: string, cookie?: string) {
  const req = new NextRequest(new URL(path, "http://localhost:3000"));
  if (cookie) req.cookies.set(SESSION_COOKIE_NAME, cookie);
  return req;
}

describe("session renewal in middleware", () => {
  it("renews a two-day-old session with a fresh 180-day expiry, same user", async () => {
    const res = await middleware(request("/plan", await cookieIssuedDaysAgo(2)));
    const renewed = res.cookies.get(SESSION_COOKIE_NAME);
    expect(renewed?.value).toBeTruthy();
    expect(renewed?.maxAge).toBe(SESSION_MAX_AGE_SECONDS);

    const token = await decode({
      token: renewed!.value,
      secret: SECRET,
      salt: SESSION_COOKIE_NAME,
    });
    expect(token?.sub).toBe("user-1");
    expect(token?.householdId).toBe("house-1");
    const now = Math.floor(Date.now() / 1000);
    expect(token!.exp! - now).toBeGreaterThan(SESSION_MAX_AGE_SECONDS - 60);
  });

  it("leaves a session issued today alone (no cookie on every request)", async () => {
    const res = await middleware(request("/plan", await cookieIssuedDaysAgo(0)));
    expect(res.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
  });

  it("sends a signed-out visitor to login without issuing a cookie", async () => {
    const res = await middleware(request("/plan"));
    expect(res.headers.get("location")).toContain("/login");
    expect(res.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
  });
});
