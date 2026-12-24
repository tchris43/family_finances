import { getDb } from "@/db";
import { assistantUndo } from "@/lib/assistant";
import { json, refreshPages, withAssistantKey } from "../../respond";

/** DELETE /api/assistant/transactions/:id: undo an entry the assistant added. */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return withAssistantKey(request, async ({ householdId }) => {
    const { id } = await params;
    const deleted = await assistantUndo(getDb(), householdId, id);
    if (!deleted) {
      return json(
        { error: "No entry with that id that was added by Claude" },
        404,
      );
    }
    refreshPages();
    return json({ deleted: id });
  });
}
