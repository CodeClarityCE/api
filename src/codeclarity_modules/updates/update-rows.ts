import { compareVersions } from "src/codeclarity_modules/remediations/fix-versions";
import {
  type RemediationCommand,
  toPackageManager,
  updateCommand,
  upgradeCommand,
} from "src/codeclarity_modules/remediations/package-manager-commands";

import { satisfiesConstraint } from "./declared-constraint";
import type { DeclaredDependency } from "./declared-dependencies";
import { rowTooNewNote } from "./too-new";
import type { UpdateGroupRef } from "./update-group-patterns";
import type { UnsignalledRow } from "./update-signals";
import { largestJump, type UpdateTarget, versionJump } from "./update-targets";
import {
  type AvailableUpdate,
  type AvailableUpdateMember,
  type AvailableUpdateWorkspace,
  type TooNewNote,
  UpdateChange,
  UpdateRowKind,
  UpdateTargetKind,
} from "./updates.types";

/** One target of one declared dependency: a workspace's share of a row. */
export interface WorkspaceUpdate {
  dependency: DeclaredDependency;
  target: UpdateTarget;
  /** The newest version above the target that is still too new */
  too_new_note?: TooNewNote | null;
  /** The update group the package belongs to; its updates share a row */
  group?: UpdateGroupRef | null;
}

/** What a row says beyond its packages and projects, from data loaded apart (see update-details.ts). */
export interface RowDescriber {
  /** The row's impact and the vulnerabilities it resolves */
  row(
    items: WorkspaceUpdate[],
  ): Pick<
    AvailableUpdate,
    | "impact"
    | "impact_reasons"
    | "resolved_vulnerability_count"
    | "resolved_vulnerability_id"
  >;
  /** One member's review links and new dependencies, from that member's items */
  member(
    items: WorkspaceUpdate[],
  ): Pick<
    AvailableUpdateMember,
    | "changelog_url"
    | "source_changes"
    | "published_changes_command"
    | "new_dependencies"
  >;
}

/** The row a workspace update belongs to: package, target kind and target version, or group, ecosystem and target kind. */
export const rowKey = ({
  dependency,
  target,
  group,
}: WorkspaceUpdate): string =>
  group
    ? [UpdateRowKind.Group, group.id, dependency.ecosystem, target.kind].join(
        ":",
      )
    : [
        UpdateRowKind.Package,
        dependency.ecosystem,
        dependency.name,
        target.kind,
        target.version,
      ].join(":");

// The updates of a row by member: package and target version, by package.
function byMember(items: WorkspaceUpdate[]): WorkspaceUpdate[][] {
  const members = new Map<string, WorkspaceUpdate[]>();
  for (const item of items) {
    const key = `${item.dependency.ecosystem}:${item.dependency.name}:${item.target.version}`;
    members.set(key, [...(members.get(key) ?? []), item]);
  }
  return [...members.values()].sort(
    (a, b) =>
      a[0]!.dependency.name.localeCompare(b[0]!.dependency.name) ||
      compareVersions(a[0]!.target.version, b[0]!.target.version),
  );
}

// One member of a row, from its updates.
function memberOf(
  items: WorkspaceUpdate[],
  describe: RowDescriber,
): AvailableUpdateMember {
  const { dependency, target } = items[0]!;
  const resolved = [...new Set(items.map((i) => i.dependency.version))].sort(
    compareVersions,
  );
  return {
    package: dependency.name,
    ecosystem: dependency.ecosystem,
    resolved_versions: resolved,
    target_version: target.version,
    published_on: target.published_on,
    jump: largestJump(resolved.map((v) => versionJump(v, target.version))),
    ...describe.member(items),
  };
}

/** How one workspace takes the update: in its lockfile when the target fits the declared range. */
function workspaceOf({
  dependency,
  target,
}: WorkspaceUpdate): AvailableUpdateWorkspace {
  const lockfile = satisfiesConstraint(
    dependency.ecosystem,
    dependency.constraint,
    target.version,
  );
  const manager = toPackageManager(dependency.package_manager);
  const spec = { workspace: dependency.workspace, name: dependency.name };
  let command: RemediationCommand | null = null;
  if (manager) {
    command = lockfile
      ? updateCommand(manager, spec)
      : upgradeCommand(manager, {
          ...spec,
          version: target.version,
          dev: dependency.dev,
        });
  }
  return {
    workspace: dependency.workspace,
    package: dependency.name,
    resolved_version: dependency.version,
    constraint: dependency.constraint,
    dev: dependency.dev,
    change: lockfile ? UpdateChange.Lockfile : UpdateChange.Manifest,
    command: command?.command ?? null,
    manifest_edit: command?.manifest_edit ?? null,
  };
}

// The projects of a row, by name, each with its workspaces.
function projectsOf(items: WorkspaceUpdate[]): UnsignalledRow["projects"] {
  const byProject = new Map<string, WorkspaceUpdate[]>();
  for (const item of items) {
    const id = item.dependency.project_id;
    byProject.set(id, [...(byProject.get(id) ?? []), item]);
  }
  return [...byProject.values()]
    .map((own) => ({
      project_id: own[0]!.dependency.project_id,
      project_name: own[0]!.dependency.project_name,
      workspaces: own
        .map(workspaceOf)
        .sort(
          (a, b) =>
            a.workspace.localeCompare(b.workspace) ||
            a.package.localeCompare(b.package),
        ),
    }))
    .sort(
      (a, b) =>
        a.project_name.localeCompare(b.project_name) ||
        a.project_id.localeCompare(b.project_id),
    );
}

/**
 * One row per package, target kind and target version across projects; an update group's
 * packages share one row per ecosystem and target kind, with a member per package and target version.
 */
export function updateRows(
  items: WorkspaceUpdate[],
  describe: RowDescriber,
): UnsignalledRow[] {
  const byRow = new Map<string, WorkspaceUpdate[]>();
  for (const item of items) {
    const key = rowKey(item);
    byRow.set(key, [...(byRow.get(key) ?? []), item]);
  }
  return [...byRow.entries()].map(([key, rowItems]) => {
    const { target, group } = rowItems[0]!;
    const members = byMember(rowItems).map((own) => memberOf(own, describe));
    const projects = projectsOf(rowItems);
    return {
      // A group row's key names each member's target, so it changes with any of them.
      key: group
        ? `${key}:${members.map((m) => `${m.ecosystem}/${m.package}@${m.target_version}`).join(",")}`
        : key,
      kind: group ? UpdateRowKind.Group : UpdateRowKind.Package,
      update_group_id: group?.id ?? null,
      update_group_name: group?.name ?? null,
      target_kind: target.kind,
      members,
      // Projects may wait different ages; the row is eligible once all of them are.
      eligible_on: new Date(
        Math.max(...rowItems.map((i) => i.target.eligible_on.getTime())),
      ),
      ...describe.row(rowItems),
      too_new_note: rowTooNewNote(rowItems.map((i) => i.too_new_note)),
      project_count: projects.length,
      projects,
      hold: null,
    };
  });
}

const KIND_ORDER = [UpdateTargetKind.SameMajor, UpdateTargetKind.Latest];

// What a row is sorted by: its group's name, else its package.
const rowName = (row: AvailableUpdate): string =>
  row.update_group_name ?? row.members[0]!.package;

/** Newest eligibility date first, then by package or group and target. */
export function compareRows(a: AvailableUpdate, b: AvailableUpdate): number {
  const [left, right] = [a.members[0]!, b.members[0]!];
  return (
    b.eligible_on.getTime() - a.eligible_on.getTime() ||
    rowName(a).localeCompare(rowName(b)) ||
    KIND_ORDER.indexOf(a.target_kind) - KIND_ORDER.indexOf(b.target_kind) ||
    compareVersions(left.target_version, right.target_version)
  );
}
