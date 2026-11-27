// Handoff contracts between the three crew roles. Each role ends by submitting one object that matches its schema;
// the next role receives exactly that object (and the audit receives both). Strict: unknown fields are rejected,
// so a role cannot smuggle in a "total savings" field or free-form payload.
import { z } from "zod";

const T = (n) => z.string().trim().min(1).max(n);
export const PROGRAMS = ["VMI", "CRP", "Kanban", "MRP"];
export const SEVERITY = z.enum(["Critical", "High", "Medium", "Low"]);

// A number the role states about the data. The audit re-reads it from the engine; the role never gets to "approve" it.
export const NumberClaim = z.object({
  metric: T(60), value: z.union([z.number(), T(40)]),
  part_number: T(64).optional(), supplier: T(120).optional(), weeks: z.number().int().min(1).max(13).optional(), id: T(80).optional(),
}).strict();

// A pointer into the document corpus. The fragment must exist; the quote, when given, must be in it.
export const Evidence = z.object({ fragment: T(120), quote: T(300).optional() }).strict();
const EvidenceStatus = z.enum(["cited", "none_found"]);
export const Ack = z.object({ key: T(80), note: T(400) }).strict();

const needEvidence = (o, ctx) => { if (o.evidence_status === "cited" && o.evidence.length === 0) ctx.addIssue({ code: "custom", path: ["evidence"], message: "evidence_status cited needs at least one fragment; use none_found when retrieval found nothing" }); };

// What kind of risk a finding is. For a finding tied to an engine exception the audit uses the engine's type instead.
export const CATEGORIES = ["shortage", "lead_time", "eol", "supplier_delay", "quality", "commercial", "forecast", "data", "other"];
export const Finding = z.object({
  id: T(40), severity: SEVERITY, category: z.enum(CATEGORIES).optional(), summary: T(400), part_number: T(64).optional(), supplier: T(120).optional(),
  numbers: z.array(NumberClaim).max(8), evidence: z.array(Evidence).max(4), evidence_status: EvidenceStatus,
}).strict().superRefine(needEvidence);

export const RiskBrief = z.object({
  scope: T(200), findings: z.array(Finding).max(12), evidence_gaps: z.array(T(300)).max(10), conflicts_acknowledged: z.array(Ack).max(10),
}).strict();

export const Decision = z.object({
  part_number: T(64), action: z.enum(["move_program", "stay", "hold", "fix_data", "expedite"]),
  from_program: z.enum(PROGRAMS).optional(), to_program: z.enum(PROGRAMS).optional(),
  rationale: T(500), numbers: z.array(NumberClaim).max(8), evidence: z.array(Evidence).max(4), evidence_status: EvidenceStatus,
  approver: T(80),
}).strict().superRefine(needEvidence);

// How a risk finding is handled, tracked apart from program decisions: moving a part to VMI does not fix a shortage.
// "monitor" is not a mitigation for a Critical or High finding.
export const MITIGATIONS = ["expedite", "reschedule_orders", "last_time_buy", "recovery_plan", "escalate", "fix_data", "monitor"];
export const Mitigation = z.object({
  finding_id: T(40), action: z.enum(MITIGATIONS), part_number: T(64).optional(), owner: T(80), note: T(400),
}).strict();

export const DecisionMemo = z.object({
  headline: T(300), numbers: z.array(NumberClaim).max(8).default([]), decisions: z.array(Decision).max(25), mitigations: z.array(Mitigation).max(12),
  conflicts_acknowledged: z.array(Ack).max(10), open_questions: z.array(T(300)).max(10),
}).strict();

export const AuditReview = z.object({
  commentary: T(1500), concerns: z.array(z.object({ ref: T(80), text: T(400) }).strict()).max(10),
  recommendation: z.enum(["approve", "revise", "reject"]),
}).strict();

export function parseHandoff(schema, value) {
  const r = schema.safeParse(value);
  return r.success ? { ok: true, value: r.data, errors: [] }
    : { ok: false, errors: r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).slice(0, 8) };
}

export function jsonSchemaOf(schema) {
  const { $schema, ...rest } = z.toJSONSchema(schema);
  return rest;
}
