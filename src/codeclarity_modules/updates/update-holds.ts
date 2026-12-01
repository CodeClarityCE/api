import {
  compareVersions,
  inCurrentMajor,
} from "src/codeclarity_modules/remediations/fix-versions";

import type { DeclaredDependency } from "./declared-dependencies";
import type { WorkspaceUpdate } from "./update-rows";
import { HoldBoundKind, type UpdateHoldView } from "./updates.types";

// A date bound holds until its date.
const beforeBoundDate = (
  hold: Pick<UpdateHoldView, "bound_date">,
  now: Date,
): boolean => hold.bound_date !== null && now < hold.bound_date;

/** True when the hold's bound, from `held`, still covers an update to `target`. */
export function boundCovers(
  hold: Pick<UpdateHoldView, "bound_kind" | "bound_date">,
  held: string,
  target: string,
  now: Date,
): boolean {
  const order = compareVersions(target, held);
  switch (hold.bound_kind) {
    case HoldBoundKind.Version:
      return order === 0;
    case HoldBoundKind.Major:
      return order >= 0 && inCurrentMajor(held, target);
    default:
      return order >= 0 && beforeBoundDate(hold, now);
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
          h.held_version !== null &&
          boundCovers(h, h.held_version, target, now),
      )
      .sort(firstHold)[0] ?? null
  );
}

// A hold on the project wins over one on every project, then the oldest.
function firstHold(a: UpdateHoldView, b: UpdateHoldView): number {
  return (
    Number(a.project_id === null) - Number(b.project_id === null) ||
    new Date(a.created_on).getTime() - new Date(b.created_on).getTime()
  );
}

/**
 * The active hold on a project's share of a group row: it covers the share when its bound
 * covers each member's target from that member's held version. A member the hold does not
 * name escapes a version or major bound; a date bound holds the whole group until its date.
 */
export function groupHoldOn(
  holds: UpdateHoldView[],
  groupId: string,
  projectId: string,
  share: WorkspaceUpdate[],
  now: Date,
): UpdateHoldView | null {
  const covers = (h: UpdateHoldView, item: WorkspaceUpdate): boolean => {
    const held = h.held_versions?.find(
      (m) =>
        m.package === item.dependency.name &&
        m.ecosystem === item.dependency.ecosystem,
    );
    if (!held) {
      return h.bound_kind === HoldBoundKind.Date && beforeBoundDate(h, now);
    }
    return boundCovers(h, held.version, item.target.version, now);
  };
  return (
    holds
      .filter(
        (h) =>
          h.update_group_id === groupId &&
          (h.project_id === null || h.project_id === projectId) &&
          share.every((item) => covers(h, item)),
      )
      .sort(firstHold)[0] ?? null
  );
}

/** Which share of a row an update is: a group's per ecosystem, project and target kind, else the update itself. */
export function shareKey(item: WorkspaceUpdate): string {
  const { dependency, target, group } = item;
  return group
    ? `group:${group.id}:${dependency.ecosystem}:${target.kind}:${dependency.project_id}`
    : `package:${dependency.project_id}:${dependency.workspace}:${dependency.ecosystem}:${dependency.name}:${target.kind}`;
}

/**
 * Workspace updates split into those no hold covers and those held, by hold. A package in
 * an update group is held only with its group.
 */
export function splitHeld(
  items: WorkspaceUpdate[],
  holds: UpdateHoldView[],
  now: Date,
): { free: WorkspaceUpdate[]; held: Map<UpdateHoldView, WorkspaceUpdate[]> } {
  const shares = new Map<string, WorkspaceUpdate[]>();
  for (const item of items) {
    if (!item.group) continue;
    const key = shareKey(item);
    shares.set(key, [...(shares.get(key) ?? []), item]);
  }
  const shareHolds = new Map(
    [...shares].map(([key, share]) => [
      key,
      groupHoldOn(
        holds,
        share[0]!.group!.id,
        share[0]!.dependency.project_id,
        share,
        now,
      ),
    ]),
  );

  const free: WorkspaceUpdate[] = [];
  const held = new Map<UpdateHoldView, WorkspaceUpdate[]>();
  for (const item of items) {
    const hold = item.group
      ? (shareHolds.get(shareKey(item)) ?? null)
      : holdOn(holds, item.dependency, item.target.version, now);
    if (hold) held.set(hold, [...(held.get(hold) ?? []), item]);
    else free.push(item);
  }
  return { free, held };
}
