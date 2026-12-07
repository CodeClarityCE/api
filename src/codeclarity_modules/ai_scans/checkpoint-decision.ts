// Mirrors CheckDecision in service-ai-scan's internal/pipeline/checkpoint.go; keep both in step.

// Exposures a slice may have, as in the service's config.go.
const EXPOSURES = [
  "network-public",
  "network-login",
  "internal",
  "library-input",
];

interface ViewItem {
  id: string;
  type: string;
  also?: string[];
}

/** The parts of a stored checkpoint view a decision is checked against. */
export interface CheckpointView {
  kind: string;
  // The hypothesis an iteration checkpoint asks about.
  hypothesis?: string;
  items?: ViewItem[];
  slices?: { id: string }[];
  catalog?: string[];
}

interface SliceEdit {
  id?: string;
  title?: string;
  entryPoints?: string[];
  kind?: string;
  exposure?: string;
}

interface NewHypothesis {
  sliceId?: string;
  attackFocus?: string;
  reason?: string;
}

/** A checkpoint decision as the service reads it. */
export interface CheckpointDecision {
  kind?: string;
  remove?: string[];
  change?: SliceEdit[];
  add?: unknown[];
  accept?: string[];
  reject?: string[];
  // triage: investigate only the accepted and added hypotheses.
  exact?: boolean;
  action?: string;
  redirect?: NewHypothesis | null;
  accepted?: string[];
  rejected?: string[];
  guidance?: { target?: { kind?: string; id?: string }; text?: string }[];
  marks?: Record<string, string>;
}

const blank = (s: unknown): boolean => typeof s !== "string" || s.trim() === "";

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => String(x)) : [];

// What a view shows, and the errors found so far.
interface Check {
  errs: string[];
  ids: Record<string, Set<string>>;
  active: Set<string>;
  catalog: string[];
}

function unknown(c: Check, kind: string, list: unknown): void {
  for (const id of strings(list)) {
    if (!c.ids[kind]!.has(id)) c.errs.push(`unknown ${kind} ${id}`);
  }
}

function both(c: Check, a: unknown, b: unknown, what: string): void {
  const second = strings(b);
  for (const x of strings(a)) {
    if (second.includes(x)) {
      c.errs.push(`${what} ${x} is both accepted and rejected`);
    }
  }
}

function sliceOK(c: Check, e: SliceEdit): void {
  if (blank(e.title) || strings(e.entryPoints).length === 0) {
    c.errs.push("a slice needs a title and entry points");
  }
  if (e.kind && e.kind !== "edge" && e.kind !== "handler") {
    c.errs.push(`unknown slice kind ${e.kind}`);
  }
  if (e.exposure && !EXPOSURES.includes(e.exposure)) {
    c.errs.push(`unknown exposure ${e.exposure}`);
  }
}

function focus(c: Check, f: string | undefined): void {
  if (f === undefined || !c.catalog.includes(f)) {
    c.errs.push(`attack focus ${f ?? ""} is not in the catalog`);
  }
}

function checkRecon(c: Check, d: CheckpointDecision): void {
  unknown(c, "slice", d.remove);
  for (const e of d.change ?? []) {
    unknown(c, "slice", [e.id ?? ""]);
    sliceOK(c, e);
  }
  for (const a of (d.add ?? []) as SliceEdit[]) sliceOK(c, a);
}

function checkTriage(c: Check, d: CheckpointDecision): void {
  unknown(c, "hypothesis", d.accept);
  unknown(c, "hypothesis", d.reject);
  both(c, d.accept, d.reject, "hypothesis");
  if (d.exact !== undefined && typeof d.exact !== "boolean") {
    c.errs.push("exact must be true or false");
  }
  if (d.exact && strings(d.accept).length === 0 && (d.add ?? []).length === 0) {
    c.errs.push("an exact answer needs a hypothesis to investigate");
  }
  for (const a of (d.add ?? []) as NewHypothesis[]) {
    if (!c.active.has(a.sliceId ?? "")) {
      c.errs.push(`unknown slice ${a.sliceId ?? ""}`);
    }
    focus(c, a.attackFocus);
    if (blank(a.reason)) c.errs.push("an added hypothesis needs a reason");
  }
}

function checkIteration(c: Check, d: CheckpointDecision): void {
  if (
    d.action === "continue" ||
    d.action === "stop" ||
    d.action === "stop-all"
  ) {
    return;
  }
  if (d.action !== "redirect") {
    c.errs.push(`unknown action ${d.action ?? ""}`);
    return;
  }
  const r = d.redirect;
  if (!r) {
    c.errs.push("redirect needs an attack focus and a reason");
    return;
  }
  if (r.sliceId && !c.active.has(r.sliceId)) {
    c.errs.push(`unknown slice ${r.sliceId}`);
  }
  focus(c, r.attackFocus);
  if (blank(r.reason)) c.errs.push("redirect needs a reason");
}

function checkFindings(c: Check, d: CheckpointDecision): void {
  unknown(c, "finding", d.accepted);
  unknown(c, "finding", d.rejected);
  both(c, d.accepted, d.rejected, "finding");
}

const BY_KIND: Record<string, (c: Check, d: CheckpointDecision) => void> = {
  recon: checkRecon,
  triage: checkTriage,
  iteration: checkIteration,
  findings: checkFindings,
};

// The marks a decision needs: each item it names, each added entry, note and redirect.
function markKeys(view: CheckpointView, d: CheckpointDecision): string[] {
  const keys = [
    ...strings(d.remove),
    ...(d.change ?? []).map((c) => c.id ?? ""),
    ...strings(d.accept),
    ...strings(d.reject),
    ...strings(d.accepted),
    ...strings(d.rejected),
  ];
  if (d.kind === "iteration" && view.hypothesis) keys.push(view.hypothesis);
  (Array.isArray(d.add) ? d.add : []).forEach((_, i) => keys.push(`add:${i}`));
  (d.guidance ?? []).forEach((_, i) => keys.push(`guidance:${i}`));
  if (d.redirect) keys.push("redirect");
  return keys;
}

function checkMarks(
  c: Check,
  view: CheckpointView,
  d: CheckpointDecision,
): void {
  const marks = d.marks;
  if (typeof marks !== "object" || marks === null || Array.isArray(marks)) {
    c.errs.push("marks are required");
    return;
  }
  for (const [id, m] of Object.entries(marks)) {
    if (m !== "suggested" && m !== "typed") {
      c.errs.push(`mark of ${id} must be suggested or typed`);
    }
  }
  for (const k of markKeys(view, d)) {
    if (!(k in marks)) c.errs.push(`missing mark for ${k}`);
  }
}

/** Lists what is wrong with a decision for this view; empty when the service can apply it. */
export function checkDecision(
  view: CheckpointView,
  d: CheckpointDecision,
): string[] {
  if (d.kind !== view.kind) {
    return [`a ${view.kind} checkpoint got a ${String(d.kind)} decision`];
  }
  const c: Check = {
    errs: [],
    ids: {
      slice: new Set(),
      hypothesis: new Set(),
      finding: new Set(),
      gap: new Set(),
    },
    active: new Set((view.slices ?? []).map((s) => s.id)),
    catalog: view.catalog ?? [],
  };
  for (const it of view.items ?? []) {
    c.ids[it.type]?.add(it.id);
    for (const a of it.also ?? []) c.ids["finding"]!.add(a);
  }
  const byKind = BY_KIND[d.kind ?? ""];
  if (byKind) byKind(c, d);
  else c.errs.push(`unknown checkpoint kind ${String(d.kind)}`);
  for (const g of d.guidance ?? []) {
    if (blank(g.text)) c.errs.push("guidance needs text");
    const kind = g.target?.kind ?? "";
    const id = g.target?.id ?? "";
    const ids = kind === "gap" ? undefined : c.ids[kind];
    const known =
      ids !== undefined &&
      (ids.has(id) || (kind === "slice" && c.active.has(id)));
    if (!known) c.errs.push(`guidance names unknown ${kind} ${id}`);
  }
  checkMarks(c, view, d);
  return c.errs;
}
