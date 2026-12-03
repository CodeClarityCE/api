import type { DeclaredDependency } from "./declared-dependencies";
import { heldRows } from "./held-rows";
import { tooNewNotes, tooNewTarget } from "./too-new";
import type { UpdateGroupRef } from "./update-group-patterns";
import { shareKey, splitHeld } from "./update-holds";
import { compareRows, rowKey, type WorkspaceUpdate } from "./update-rows";
import { type PublishedVersion, updateTargets } from "./update-targets";
import {
  type AvailableUpdate,
  type AvailableUpdatesList,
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
  const context = {
    resolved: dependency.version,
    versions,
    minimumAgeDays,
    now,
  };
  let targets = updateTargets(context);
  if (targets.length === 0) {
    const waiting = tooNewTarget(context);
    targets = waiting ? [waiting] : [];
  }
  const notes = tooNewNotes(context, targets);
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

/** How many rows the Too new tab has, and the soonest date one of them becomes eligible. */
export function tooNewSummary(
  items: WorkspaceUpdate[],
): Pick<AvailableUpdatesList, "too_new_count" | "too_new_eligible_on"> {
  // A row is eligible once all its items are, as updateRows dates it.
  const rows = new Map<string, number>();
  for (const item of items) {
    const key = rowKey(item);
    rows.set(
      key,
      Math.max(rows.get(key) ?? 0, item.target.eligible_on.getTime()),
    );
  }
  const dates = [...rows.values()];
  return {
    too_new_count: dates.length,
    too_new_eligible_on: dates.length ? new Date(Math.min(...dates)) : null,
  };
}
