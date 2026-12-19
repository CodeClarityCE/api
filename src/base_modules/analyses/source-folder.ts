import { ValidationFailed } from "src/types/error.types";

type AnalysisConfig = Record<string, Record<string, unknown>>;

/** What names an analysis's source folder on the download volume. */
export interface AnalysisSource {
  organizationId: string;
  projectId: string;
  branch: string;
  commitHash?: string | undefined;
  /** Whether the source was uploaded rather than cloned. */
  uploaded: boolean;
}

// The commit ids the downloader accepts. It names the folder in the letter case sent.
const COMMIT_ID = /^[0-9a-fA-F]{4,64}$/;

/** Whether a plugin reads the source folder named in its config. */
function readsSource(plugin: string): boolean {
  return plugin === "codeql" || plugin.endsWith("-sbom");
}

/**
 * Returns the config with every `project` set to the analysis's own source folder.
 * That is the folder the downloader fills: the commit's if one is set, else the branch's.
 * An upload always uses its branch folder.
 * @param config The config as sent or stored
 * @param plugins The plugins the analysis runs
 * @param source The analysis's own organization, project, branch and commit
 * @throws {ValidationFailed} If the branch would name a folder outside the project
 */
export function withSourceFolder(
  config: AnalysisConfig,
  plugins: string[],
  source: AnalysisSource,
): AnalysisConfig {
  const { organizationId, projectId, commitHash, uploaded } = source;
  // The downloader extracts an upload without a branch into "main"
  const branch = source.branch || "main";
  if (branch.split("/").some((part) => part === "." || part === "..")) {
    throw new ValidationFailed([
      {
        property: "branch",
        constraints: { branch: "branch must be a valid branch name" },
      },
    ]);
  }
  const folder =
    !uploaded && commitHash && COMMIT_ID.test(commitHash) ? commitHash : branch;
  const project = `${organizationId}/projects/${projectId}/${folder}`;

  const result = new Map(Object.entries(config));
  for (const plugin of plugins.filter(readsSource)) {
    if (!result.get(plugin)) result.set(plugin, {});
  }
  for (const [plugin, options] of result) {
    if (typeof options !== "object" || options === null) continue;
    if (!readsSource(plugin) && !Object.hasOwn(options, "project")) continue;
    result.set(plugin, { ...options, project });
  }
  return Object.fromEntries(result);
}
