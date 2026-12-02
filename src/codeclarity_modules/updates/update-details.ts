import type { DataSource } from "typeorm";

import {
  compareVersions,
  covered,
} from "src/codeclarity_modules/remediations/fix-versions";
import {
  type Remediation,
  RemediationKind,
} from "src/codeclarity_modules/remediations/remediation.types";
import type { RemediationsService } from "src/codeclarity_modules/remediations/remediations.service";
import { worstVulnerability } from "src/codeclarity_modules/remediations/worst-vulnerability";
import {
  type PublishedVersion,
  registryDiffCommand,
  sourceChangesLink,
} from "src/codeclarity_modules/vulnerability_instances/diff-links";
import type { VersionRange } from "src/codeclarity_modules/vulnerability_instances/organization-vulnerabilities.types";

import { type PackageFacts, packageFacts } from "./package-facts";
import { packageKey } from "./published-versions";
import { impactOf, type ImpactSignals, newDependencies } from "./update-impact";
import type { RowDescriber, WorkspaceUpdate } from "./update-rows";
import { versionJump } from "./update-targets";
import { type AvailableUpdateMember, UpdateEcosystem } from "./updates.types";
import { vulnerableRanges } from "./vulnerable-ranges";

const keyOf = ({ dependency }: WorkspaceUpdate): string =>
  packageKey(dependency.ecosystem, dependency.name);

/** What the rows' impact, changelog and vulnerability counts are computed from. */
interface UpdateDetailsData {
  facts: Map<string, PackageFacts>;
  vulnerable: Map<string, VersionRange[]>;
  /** By project id */
  remediations: Map<string, Remediation[]>;
}

// The impact signals of one workspace's update.
function signalsOf(
  item: WorkspaceUpdate,
  data: UpdateDetailsData,
): ImpactSignals {
  const { dependency, target } = item;
  const versions = data.facts.get(keyOf(item))?.versions;
  return {
    dev: dependency.dev,
    jump: versionJump(dependency.version, target.version),
    resolved: versions?.get(dependency.version),
    target: versions?.get(target.version),
    vulnerable_target: covered(
      target.version,
      data.vulnerable.get(keyOf(item)) ?? [],
    ),
  };
}

// The direct upgrades of the workspace's package that the update reaches or passes.
const resolvedBy = (
  item: WorkspaceUpdate,
  data: UpdateDetailsData,
): Remediation[] =>
  (data.remediations.get(item.dependency.project_id) ?? []).filter(
    (r) =>
      r.kind === RemediationKind.UpgradeDirect &&
      r.workspace === item.dependency.workspace &&
      r.package.toLowerCase() === item.dependency.name.toLowerCase() &&
      compareVersions(r.target_version, item.target.version) <= 0,
  );

// A member's source and published changes, from its oldest resolved version to its target.
function changesOf(
  items: WorkspaceUpdate[],
  data: UpdateDetailsData,
): Pick<AvailableUpdateMember, "source_changes" | "published_changes_command"> {
  const { dependency, target } = items[0]!;
  const facts = data.facts.get(keyOf(items[0]!));
  const [oldest] = items
    .map((item) => item.dependency.version)
    .sort(compareVersions);
  const published = (version: string): PublishedVersion => ({
    version,
    commit: facts?.versions.get(version)?.commit ?? null,
  });
  return {
    source_changes: sourceChangesLink(
      facts?.repository ?? null,
      published(oldest!),
      published(target.version),
    ),
    published_changes_command:
      dependency.ecosystem === UpdateEcosystem.Npm
        ? (registryDiffCommand(dependency.name, "npm", oldest!, target.version)
            ?.command ?? null)
        : null,
  };
}

/** Describes rows from data already loaded. */
function describeUpdates(data: UpdateDetailsData): RowDescriber {
  return {
    row: (items) => {
      const instances = items
        .flatMap((item) => resolvedBy(item, data))
        .flatMap((r) => r.instances);
      return {
        ...impactOf(items.map((item) => signalsOf(item, data))),
        resolved_vulnerability_count: new Set(
          instances.map((i) => i.vulnerability_id),
        ).size,
        resolved_vulnerability_id:
          instances.length > 0 ? worstVulnerability(instances) : null,
      };
    },
    member: (items) => ({
      changelog_url: data.facts.get(keyOf(items[0]!))?.changelog_url ?? null,
      ...changesOf(items, data),
      new_dependencies: [
        ...new Set(
          items.flatMap((item) => newDependencies(signalsOf(item, data))),
        ),
      ].sort(),
    }),
  };
}

/** Loads what the rows of these workspace updates are described from. */
export async function loadUpdateDetails(
  knowledge: DataSource,
  remediations: RemediationsService,
  orgId: string,
  items: WorkspaceUpdate[],
): Promise<RowDescriber> {
  const wanted = new Map<string, Parameters<typeof packageFacts>[1][number]>();
  for (const { dependency, target } of items) {
    const key = packageKey(dependency.ecosystem, dependency.name);
    const entry = wanted.get(key) ?? {
      ecosystem: dependency.ecosystem,
      name: dependency.name,
      versions: [],
    };
    entry.versions.push(dependency.version, target.version);
    wanted.set(key, entry);
  }
  const projectIds = [...new Set(items.map((i) => i.dependency.project_id))];
  const [facts, vulnerable, projects] = await Promise.all([
    packageFacts(knowledge, [...wanted.values()]),
    vulnerableRanges(knowledge, [...wanted.values()]),
    projectIds.length > 0
      ? remediations.forOrganization(orgId, projectIds)
      : Promise.resolve([]),
  ]);
  return describeUpdates({
    facts,
    vulnerable,
    remediations: new Map(projects.map((p) => [p.project_id, p.remediations])),
  });
}
