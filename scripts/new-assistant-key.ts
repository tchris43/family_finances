/**
 * Makes a key for /api/assistant. Prints the key (save it in the Claude
 * project's environment) and its SHA-256 (put that in Vercel as
 * ASSISTANT_API_KEY_SHA256). Vercel never sees the key itself.
 *   npm run assistant:key
 */
import { randomBytes } from "node:crypto";
import { sha256Hex } from "../src/lib/assistant-auth";

const key = randomBytes(32).toString("base64url");
console.log(`Key (Claude environment, FAMILY_FINANCES_API_KEY):\n  ${key}\n`);
console.log(`SHA-256 (Vercel, ASSISTANT_API_KEY_SHA256):\n  ${sha256Hex(key)}`);
