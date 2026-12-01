import type { WorkspaceUpdate } from "./update-rows";
import type { AvailableUpdate, UpdateHoldView } from "./updates.types";

/** The Held tab's rows: one per hold and row it covers, each naming its hold. */
export function heldRows(
  held: Map<UpdateHoldView, WorkspaceUpdate[]>,
  build: (items: WorkspaceUpdate[]) => AvailableUpdate[],
): AvailableUpdate[] {
  return [...held.entries()].flatMap(([hold, items]) =>
    build(items).map((row) => ({
      ...row,
      key: `${row.key}:hold:${hold.id}`,
      hold,
    })),
  );
}
