import {
  compareVersions,
  inCurrentMajor,
} from "src/codeclarity_modules/remediations/fix-versions";

import {
  newerReleases,
  type PublishedVersion,
  type UpdateTarget,
} from "./update-targets";
import { type TooNewNote, UpdateTargetKind } from "./updates.types";

/**
 * The note for each target: the newest version above it that is still too new.
 * A same-major target only looks in its own major when a later-major target has its own row.
 */
export function tooNewNotes(
  resolved: string,
  versions: PublishedVersion[],
  minimumAgeDays: number,
  now: Date,
  targets: UpdateTarget[],
): (TooNewNote | null)[] {
  const waiting = newerReleases(resolved, versions, minimumAgeDays).filter(
    (v) => v.eligible_on > now,
  );
  const hasLatest = targets.some((t) => t.kind === UpdateTargetKind.Latest);
  return targets.map((target) => {
    const sameMajorOnly =
      target.kind === UpdateTargetKind.SameMajor && hasLatest;
    const above = waiting.filter(
      (v) =>
        compareVersions(v.version, target.version) > 0 &&
        (!sameMajorOnly || inCurrentMajor(resolved, v.version)),
    );
    const newest = above.at(-1);
    return newest
      ? { version: newest.version, eligible_on: newest.eligible_on }
      : null;
  });
}

/**
 * The too-new target of a resolved version whose newer releases are all too new: the one
 * that becomes eligible first (the newest of those on the same day). Null when any is eligible.
 */
export function tooNewTarget(
  resolved: string,
  versions: PublishedVersion[],
  minimumAgeDays: number,
  now: Date,
): UpdateTarget | null {
  const newer = newerReleases(resolved, versions, minimumAgeDays);
  if (newer.length === 0 || newer.some((v) => v.eligible_on <= now)) {
    return null;
  }
  const first = newer.reduce((soonest, v) =>
    v.eligible_on <= soonest.eligible_on ? v : soonest,
  );
  return {
    kind: inCurrentMajor(resolved, first.version)
      ? UpdateTargetKind.SameMajor
      : UpdateTargetKind.Latest,
    ...first,
  };
}

/** A row's note: the newest noted version across its workspaces, with its latest eligibility date. */
export function rowTooNewNote(
  notes: (TooNewNote | null | undefined)[],
): TooNewNote | null {
  let row: TooNewNote | null = null;
  for (const note of notes) {
    if (!note) continue;
    const order = row ? compareVersions(note.version, row.version) : 1;
    if (order > 0 || (order === 0 && note.eligible_on > row!.eligible_on)) {
      row = note;
    }
  }
  return row;
}
