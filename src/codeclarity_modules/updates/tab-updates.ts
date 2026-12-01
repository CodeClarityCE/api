import type { DeclaredDependency } from "./declared-dependencies";
import { heldRows } from "./held-rows";
import { tooNewNotes, tooNewTarget } from "./too-new";
import type { UpdateGroupRef } from "./update-group-patterns";
import { shareKey, splitHeld } from "./update-holds";
import { compareRows, type WorkspaceUpdate } from "./update-rows";
import { type PublishedVersion, updateTargets } from "./update-targets";
import {
  type AvailableUpdate,
  type UpdateHoldView,
  UpdatesTab,
} from "./updates.types";

/** Every update of a declared dependency: its eligible targets, else its too-new target. */
export function dependencyUpdates(
  dependency: DeclaredDependency,
  versions: PublishedVersion[],
  minimumAgeDays: number,
  now: Date,
  group: UpdateGroupRef | null,
): WorkspaceUpdate[] {
  const resolved = dependency.version;
  let targets = updateTargets(resolved, versions, minimumAgeDays, now);
  if (targets.length === 0) {
    const waiting = tooNewTarget(resolved, versions, minimumAgeDays, now);
    targets = waiting ? [waiting] : [];
  }
  const notes = tooNewNotes(resolved, versions, minimumAgeDays, now, targets);
  return targets.map((target, i) => ({
    dependency,
    target,
    too_new_note: notes[i] ?? null,
    group,
  }));
}

/** The updates a tab shows: the free ones, and in the Held tab the held ones by hold. */
export interface TabItems {
  free: WorkspaceUpdate[];
  held: Map<UpdateHoldView, WorkspaceUpdate[]>;
}

/**
 * Splits updates for a tab. Held updates leave the other tabs. A group's share of a project
 * waits in Too new while any of its targets is too new, so a group is never half eligible.
 */
export function tabItems(
  tab: UpdatesTab,
  items: WorkspaceUpdate[],
  holds: UpdateHoldView[],
  now: Date,
): TabItems {
  const { free, held } = splitHeld(items, holds, now);
  if (tab === UpdatesTab.Held) return { free: [], held };
  const waiting = new Set(
    free.filter((i) => i.target.eligible_on > now).map(shareKey),
  );
  const tooNew = (i: WorkspaceUpdate): boolean =>
    i.group ? waiting.has(shareKey(i)) : i.target.eligible_on > now;
  return {
    free: free.filter((i) => tooNew(i) === (tab === UpdatesTab.TooNew)),
    held: new Map(),
  };
}

/** A tab's rows; Held tab rows name their hold. */
export function tabRows(
  { free, held }: TabItems,
  build: (items: WorkspaceUpdate[]) => AvailableUpdate[],
): AvailableUpdate[] {
  return [...build(free), ...heldRows(held, build)];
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
