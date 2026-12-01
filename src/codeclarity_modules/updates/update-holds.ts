import {
  compareVersions,
  inCurrentMajor,
} from "src/codeclarity_modules/remediations/fix-versions";

import type { DeclaredDependency } from "./declared-dependencies";
import type { WorkspaceUpdate } from "./update-rows";
import { HoldBoundKind, type UpdateHoldView } from "./updates.types";

/** True when the hold's bound still covers an update to `target`. */
export function boundCovers(
  hold: Pick<UpdateHoldView, "held_version" | "bound_kind" | "bound_date">,
  target: string,
  now: Date,
): boolean {
  const order = compareVersions(target, hold.held_version);
  switch (hold.bound_kind) {
    case HoldBoundKind.Version:
      return order === 0;
    case HoldBoundKind.Major:
      return order >= 0 && inCurrentMajor(hold.held_version, target);
    default:
      // A date bound holds until its date.
      return order >= 0 && hold.bound_date !== null && now < hold.bound_date;
  }
}

/**
 * The active hold on a dependency's update to `target`, if any: a hold on this project
 * wins over one on every project, then the oldest.
 */
export function holdOn(
  holds: UpdateHoldView[],
  dependency: Pick<DeclaredDependency, "project_id" | "ecosystem" | "name">,
  target: string,
  now: Date,
): UpdateHoldView | null {
  return (
    holds
      .filter(
        (h) =>
          h.package === dependency.name &&
          h.ecosystem === dependency.ecosystem &&
          (h.project_id === null || h.project_id === dependency.project_id) &&
          boundCovers(h, target, now),
      )
      .sort(
        (a, b) =>
          Number(a.project_id === null) - Number(b.project_id === null) ||
          new Date(a.created_on).getTime() - new Date(b.created_on).getTime(),
      )[0] ?? null
  );
}

/** Workspace updates split into those no hold covers and those held, by hold. */
export function splitHeld(
  items: WorkspaceUpdate[],
  holds: UpdateHoldView[],
  now: Date,
): { free: WorkspaceUpdate[]; held: Map<UpdateHoldView, WorkspaceUpdate[]> } {
  const free: WorkspaceUpdate[] = [];
  const held = new Map<UpdateHoldView, WorkspaceUpdate[]>();
  for (const item of items) {
    const hold = holdOn(holds, item.dependency, item.target.version, now);
    if (hold) held.set(hold, [...(held.get(hold) ?? []), item]);
    else free.push(item);
  }
  return { free, held };
}
