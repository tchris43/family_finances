import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { checkAssistantKey } from "@/lib/assistant-auth";

const NO_STORE = { "Cache-Control": "no-store" };

export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

/** Runs `handle` only for a request with the right key; 404 while the API is off. */
export async function withAssistantKey(
  request: Request,
  handle: (user: { id: string; email: string; householdId: string }) => Promise<Response>,
): Promise<Response> {
  const result = checkAssistantKey(request.headers.get("authorization"));
  if (!result.ok) {
    return result.status === 404
      ? new Response("Not found", { status: 404, headers: NO_STORE })
      : json({ error: "Unauthorized" }, 401);
  }
  // Look the household up each time, so removing or moving that login
  // switches the API off with it.
  const [user] = await getDb()
    .select({ id: users.id, email: users.email, householdId: users.householdId })
    .from(users)
    .where(eq(users.email, result.email))
    .limit(1);
  if (!user) return new Response("Not found", { status: 404, headers: NO_STORE });
  return handle(user);
}

/** After a write, so the family's open pages show it on next load. */
export function refreshPages() {
  revalidatePath("/");
  revalidatePath("/plan");
  revalidatePath("/accounts");
  revalidatePath("/trends");
}
