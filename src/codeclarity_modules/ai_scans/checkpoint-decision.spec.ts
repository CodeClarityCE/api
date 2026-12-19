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
        marks: { S1: "typed", "add:0": "typed", "guidance:0": "typed" },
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
        marks: { S9: "typed", "add:0": "typed", "guidance:0": "typed" },
      }),
    ).toEqual([
      "unknown slice S9",
      "a slice needs a title and entry points",
      "unknown exposure galaxy",
      "guidance needs text",
      "guidance names unknown gap C1",
    ]);
  });

  it.each(["constructor", "toString", "__proto__"])(
    "answers for an item and a target named %s",
    (name) => {
      const view = {
        kind: "triage",
        items: [{ id: name, type: "hypothesis" }],
      };

      expect(
        checkDecision(view, {
          kind: "triage",
          accept: [name],
          guidance: [{ target: { kind: name, id: "S1" }, text: "auth" }],
          marks: { "guidance:0": "typed" },
        }),
      ).toEqual([
        `guidance names unknown ${name} S1`,
        `missing mark for ${name}`,
      ]);
    },
  );

  it("needs something to investigate in an exact triage answer", () => {
    const view = { kind: "triage", items: [{ id: "H1", type: "hypothesis" }] };
    const marks = { H1: "suggested" };
    expect(
      checkDecision(view, {
        kind: "triage",
        accept: ["H1"],
        exact: true,
        marks,
      }),
    ).toEqual([]);
    expect(
      checkDecision(view, {
        kind: "triage",
        reject: ["H1"],
        exact: true,
        marks,
      }),
    ).toEqual(["an exact answer needs a hypothesis to investigate"]);
    expect(
      checkDecision(view, {
        kind: "triage",
        accept: ["H1"],
        exact: "yes" as unknown as boolean,
        marks,
      }),
    ).toEqual(["exact must be true or false"]);
  });

  it("checks an iteration action", () => {
    const view = { ...recon, kind: "iteration", hypothesis: "H1" };
    for (const action of ["continue", "stop", "stop-all"]) {
      expect(
        checkDecision(view, {
          kind: "iteration",
          action,
          marks: { H1: "typed" },
        }),
      ).toEqual([]);
    }
    expect(
      checkDecision(view, {
        kind: "iteration",
        action: "pause",
        marks: { H1: "typed" },
      }),
    ).toEqual(["unknown action pause"]);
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
        marks: { F5: "typed", F9: "typed" },
      }),
    ).toEqual([
      "unknown finding F9",
      "finding F5 is both accepted and rejected",
    ]);
  });

  it("needs marks, with one for each decided item and each steering entry", () => {
    const view = { ...recon, kind: "iteration", hypothesis: "H1" };
    expect(checkDecision(view, { kind: "iteration", action: "stop" })).toEqual([
      "marks are required",
    ]);
    expect(
      checkDecision(view, {
        kind: "iteration",
        action: "continue",
        guidance: [{ target: { kind: "slice", id: "S1" }, text: "auth" }],
        marks: { H1: "suggested" },
      }),
    ).toEqual(["missing mark for guidance:0"]);
  });
});
