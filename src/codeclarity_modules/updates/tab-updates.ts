import type { DeclaredDependency } from "./declared-dependencies";
import { heldRows } from "./held-rows";
import { tooNewNotes, tooNewTarget } from "./too-new";
import { splitHeld } from "./update-holds";
import { compareRows, type WorkspaceUpdate } from "./update-rows";
import { type PublishedVersion, updateTargets } from "./update-targets";
import {
  type AvailableUpdate,
  type UpdateHoldView,
  UpdatesTab,
} from "./updates.types";

/** A declared dependency's share of a tab: its eligible targets, or its too-new target. */
export function tabUpdates(
  tab: UpdatesTab,
  dependency: DeclaredDependency,
  versions: PublishedVersion[],
  minimumAgeDays: number,
  now: Date,
): WorkspaceUpdate[] {
  const resolved = dependency.version;
  const targets =
    tab === UpdatesTab.TooNew
      ? [tooNewTarget(resolved, versions, minimumAgeDays, now)].filter(
          (t) => t !== null,
        )
      : updateTargets(resolved, versions, minimumAgeDays, now);
  const notes = tooNewNotes(resolved, versions, minimumAgeDays, now, targets);
  return targets.map((target, i) => ({
    dependency,
    target,
    too_new_note: notes[i] ?? null,
  }));
}

/** The order of a tab: the too-new tab shows the soonest eligible first. */
export function tabOrder(
  tab: UpdatesTab,
): (a: AvailableUpdate, b: AvailableUpdate) => number {
  if (tab !== UpdatesTab.TooNew) return compareRows;
  return (a, b) =>
    a.eligible_on.getTime() - b.eligible_on.getTime() ||
    compareRows({ ...a, eligible_on: b.eligible_on }, b);
}

/** A tab's rows: held updates leave the eligible tab for the Held tab. */
export function tabRows(
  tab: UpdatesTab,
  items: WorkspaceUpdate[],
  holds: UpdateHoldView[],
  now: Date,
  build: (items: WorkspaceUpdate[]) => AvailableUpdate[],
): AvailableUpdate[] {
  if (tab === UpdatesTab.TooNew) return build(items);
  const { free, held } = splitHeld(items, holds, now);
  return tab === UpdatesTab.Held ? heldRows(held, build) : build(free);
}
