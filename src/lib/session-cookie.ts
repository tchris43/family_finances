/**
 * How long a sign-in lasts, and the session cookie's name. Shared by the
 * Auth.js config (which writes the cookie at sign-in) and the middleware
 * (which renews it), so the two can't drift apart.
 *
 * Before this, the cookie expired 30 days after sign-in no matter how often
 * the app was used: nothing renewed it (the middleware only read it, and
 * server components can't write cookies). Now each visit pushes the expiry
 * out again, so a phone that opens the app at least once every 180 days
 * stays signed in.
 */
export const SESSION_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;

/** Renew at most once a day, not on every request. */
export const SESSION_RENEW_AFTER_SECONDS = 24 * 60 * 60;

export const SESSION_COOKIE_SECURE = process.env.NODE_ENV === "production";

export const SESSION_COOKIE_NAME = SESSION_COOKIE_SECURE
  ? "__Secure-authjs.session-token"
  : "authjs.session-token";
