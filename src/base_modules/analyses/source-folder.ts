import { ValidationFailed } from "src/types/error.types";

type AnalysisConfig = Record<string, Record<string, unknown>>;

/** What names an analysis's source folder on the download volume. */
export interface AnalysisSource {
  organizationId: string;
  projectId: string;
  branch: string;
  commitHash?: string | undefined;
}

// The commit ids the downloader accepts
const COMMIT_ID = /^[0-9a-f]{4,64}$/i;

/** Whether a plugin reads the source folder named in its config. */
function readsSource(plugin: string): boolean {
  return plugin === "codeql" || plugin.endsWith("-sbom");
}

/**
 * Returns the config with every `project` set to the analysis's own source folder.
 * A sent value only chooses between the branch folder and the analysis's own commit folder.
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
  const { organizationId, projectId, commitHash } = source;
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
  const projectFolder = `${organizationId}/projects/${projectId}`;
  const branchFolder = `${projectFolder}/${branch}`;
  const commitFolder =
    commitHash && COMMIT_ID.test(commitHash)
      ? `${projectFolder}/${commitHash}`
      : branchFolder;

  const result = new Map(Object.entries(config));
  for (const plugin of plugins.filter(readsSource)) {
    if (!result.get(plugin)) result.set(plugin, {});
  }
  for (const [plugin, options] of result) {
    if (typeof options !== "object" || options === null) continue;
    if (!readsSource(plugin) && !Object.hasOwn(options, "project")) continue;
    const project =
      options["project"] === commitFolder ? commitFolder : branchFolder;
    result.set(plugin, { ...options, project });
  }
  return Object.fromEntries(result);
}
