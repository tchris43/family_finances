import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Key check for /api/assistant (Claude reading balances and logging purchases
 * over plain HTTPS).
 *
 * Vercel holds only the key's SHA-256 (ASSISTANT_API_KEY_SHA256), never the
 * key itself, plus the login whose household the key acts for
 * (ASSISTANT_USER_EMAIL). With either unset the API is off and every
 * request gets 404, so it does nothing until Taylor turns it on.
 * Make a key with `npm run assistant:key`.
 */
export type AssistantAuth =
  | { ok: true; email: string }
  | { ok: false; status: 401 | 404 };

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function checkAssistantKey(
  authorization: string | null,
  env: { keySha256?: string; email?: string } = {
    keySha256: process.env.ASSISTANT_API_KEY_SHA256,
    email: process.env.ASSISTANT_USER_EMAIL,
  },
): AssistantAuth {
  const expected = env.keySha256?.trim().toLowerCase();
  const email = env.email?.trim().toLowerCase();
  if (!expected || !email || !/^[0-9a-f]{64}$/.test(expected)) {
    return { ok: false, status: 404 };
  }

  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? "");
  // Short keys are refused outright: the generator makes 43-character ones.
  if (!match || match[1].length < 32) return { ok: false, status: 401 };

  // Compare fixed-length digests in constant time, so response timing
  // doesn't leak how much of a guess was right.
  const given = Buffer.from(sha256Hex(match[1]), "hex");
  const want = Buffer.from(expected, "hex");
  if (!timingSafeEqual(given, want)) return { ok: false, status: 401 };

  return { ok: true, email };
}
