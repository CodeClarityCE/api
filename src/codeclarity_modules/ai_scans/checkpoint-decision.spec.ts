import { checkDecision } from "./checkpoint-decision";

const recon = {
  kind: "recon",
  items: [
    { id: "S1", type: "slice" },
    { id: "C1", type: "gap" },
  ],
  slices: [{ id: "S1" }],
  catalog: ["xss"],
};

describe("checkDecision", () => {
  it("accepts a recon decision that edits shown slices", () => {
    expect(
      checkDecision(recon, {
        kind: "recon",
        change: [{ id: "S1", title: "API", entryPoints: ["src/a.ts"] }],
        add: [{ title: "Jobs", entryPoints: ["src/jobs.ts"], kind: "edge" }],
        guidance: [{ target: { kind: "slice", id: "S1" }, text: "auth" }],
        marks: { S1: "typed" },
      }),
    ).toEqual([]);
  });

  it("lists every problem of a recon decision", () => {
    expect(
      checkDecision(recon, {
        kind: "recon",
        remove: ["S9"],
        add: [{ title: " ", entryPoints: [], exposure: "galaxy" }],
        guidance: [{ target: { kind: "gap", id: "C1" }, text: "" }],
      }),
    ).toEqual([
      "unknown slice S9",
      "a slice needs a title and entry points",
      "unknown exposure galaxy",
      "guidance needs text",
      "guidance names unknown gap C1",
    ]);
  });

  it("checks an iteration redirect", () => {
    const view = { ...recon, kind: "iteration" };
    expect(
      checkDecision(view, {
        kind: "iteration",
        action: "redirect",
        redirect: { sliceId: "S2", attackFocus: "ssrf", reason: "" },
      }),
    ).toEqual([
      "unknown slice S2",
      "attack focus ssrf is not in the catalog",
      "redirect needs a reason",
    ]);
    expect(checkDecision(view, { kind: "iteration", action: "pause" })).toEqual(
      ["unknown action pause"],
    );
  });

  it("knows merged findings of the findings review", () => {
    const view = {
      kind: "findings",
      items: [{ id: "F4", type: "finding", also: ["F5"] }],
    };
    expect(
      checkDecision(view, {
        kind: "findings",
        accepted: ["F5"],
        rejected: ["F5", "F9"],
      }),
    ).toEqual([
      "unknown finding F9",
      "finding F5 is both accepted and rejected",
    ]);
  });
});
