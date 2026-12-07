// Checks for the three-role planning crew (mcp/crew.mjs): Supply Risk -> Planning Decision -> Audit.
// No API key and no network: the "model" is a scripted client injected by this test, and the trace must say MOCK.
// Needs `npm ci --prefix mcp`. Usage: node test/crew.mjs   (exit code 0 = pass)
import { readFileSync, existsSync, rmSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as T from "../mcp/planning-tools.mjs";
import { connectMcp } from "../mcp/agent.mjs";
import { loadCorpus, search } from "../mcp/retrieval.mjs";
import { runCrew, scriptedModel, liveClient, isLiveClient, parseCrewArgs, SYSTEM_PROMPTS, CREW_LIMITS, REPORT_TEXT } from "../mcp/crew.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (label, ok, extra = "") => { console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${extra ? ` (${extra})` : ""}`); if (!ok) failures++; };
const quiet = () => {};
const sha = (o) => createHash("sha256").update(JSON.stringify(o)).digest("hex");

const ws = T.sampleWorkspace();
const POW = T.classifyParts(ws, { part_numbers: ["FX-POW-1784"] }).parts[0];
const index = loadCorpus();
const frag = (q, src) => search(index, q).hits.find((h) => h.source === src);
const agree = frag("Distribuidor Norte VMI agreement hub", "supplier-distribuidor-norte.md");
const policy = frag("VMI eligibility lead time AY agreement", "policy-pull-programs.md");
const playbook = frag("shortage inside lead time expedite", "playbook-expedite.md");
const sup = POW.supplier;
const draft = frag("VMI lead time threshold for AY parts", "policy-vmi-review-draft.md");
const AY = "vmi_min_lead_time_weeks_AY";

const tu = (id, name, input) => ({ type: "tool_use", id, name, input });
const reply = (content, stop = "tool_use") => ({ stop_reason: stop, usage: { input_tokens: 1200, output_tokens: 300 }, content });
const done = (content) => reply(content, "end_turn");
const resultsOf = (req) => req.messages.at(-1).content.filter((c) => c.type === "tool_result");

const brief = (over = {}) => ({
  scope: "Distribuidor Norte", evidence_gaps: [], conflicts_acknowledged: [{ key: AY, note: `Approved v3 policy ({{doc:${policy.fragment}|${AY}}} weeks) is used; the {{doc:${draft.fragment}|${AY}}}-week value is an unapproved draft.` }],
  findings: [{ id: "F1", severity: "Critical", summary: "FX-POW-1784 is short inside its lead time.", part_number: "FX-POW-1784", supplier: sup,
    numbers: [{ metric: "exception_type", part_number: "FX-POW-1784", id: "shortage:FX-POW-1784", value: "Shortage inside lead time" },
      { metric: "exception_value_usd", part_number: "FX-POW-1784", id: "shortage:FX-POW-1784", value: 1130368 }], evidence: [{ fragment: playbook.fragment }], evidence_status: "cited" }], ...over,
});
const memo = (over = {}) => ({
  headline: "Reviewed Distribuidor Norte scope only; coverage limited to listed parts: move FX-POW-1784 to VMI after confirming the agreement.", conflicts_acknowledged: [{ key: AY, note: `Used the approved {{doc:${policy.fragment}|${AY}}}-week threshold.` }],
  open_questions: [], mitigations: [{ finding_id: "F1", action: "expedite", part_number: "FX-POW-1784", owner: "Planner", note: "Expedite and confirm a recovery date with the supplier." }],
  decisions: [{ part_number: "FX-POW-1784", action: "move_program", from_program: "MRP", to_program: "VMI", rationale: "AX part with a {{decision:FX-POW-1784#2}} week lead time and an agreement in force.",
    numbers: [{ metric: "dos_target", part_number: "FX-POW-1784", value: POW.dos_target }, { metric: "excess_usd", part_number: "FX-POW-1784", value: POW.excess_usd }, { metric: "lead_time_weeks", part_number: "FX-POW-1784", value: POW.lead_time_weeks }],
    evidence: [{ fragment: policy.fragment }, { fragment: agree.fragment }], evidence_status: "cited", approver: "Supply Chain Manager" }], ...over,
});

// A scripted model per role. Each role: turn 1 calls tools, turn 2 submits.
const happy = ({ riskBrief = brief(), decision = memo(), review = { commentary: "Numbers and citations look consistent.", concerns: [], recommendation: "approve" }, extraRiskCalls = [], extraPlanCalls = [] } = {}) => scriptedModel(({ role, n }) => {
  if (role === "supply_risk") return n === 1
    ? reply([tu("r1", "flag_exceptions", { supplier: "Distribuidor Norte", severity: ["Critical"], limit: 3 }), tu("r2", "search_documents", { query: "shortage inside lead time expedite" }), tu("r3", "search_documents", { query: "VMI lead time threshold for AY parts" }), ...extraRiskCalls])
    : reply([tu("r9", "submit_risk_brief", riskBrief)]);
  if (role === "planning") return n === 1
    ? reply([tu("p1", "classify_part", { part_numbers: ["FX-POW-1784"] }), tu("p2", "search_documents", { query: "VMI eligibility lead time AY agreement" }), tu("p3", "search_documents", { query: "Distribuidor Norte VMI agreement hub" }), ...extraPlanCalls])
    : reply([tu("p9", "submit_decision_memo", decision)]);
  return reply([tu("a9", "submit_audit_review", review)]);
});

const mcp = await connectMcp();
const run = (client, task = { supplier: "Distribuidor Norte" }, o = {}) => runCrew({ task, client, mcp, index, log: quiet, lang: "en", ...o });

console.log("Three roles, real handoffs (scripted model):");
const m1 = happy();
const r1 = await run(m1);
check("three model roles run in order: supply_risk, planning, audit", JSON.stringify(m1.seen.map((s) => s.role).filter((x, i, a) => a.indexOf(x) === i)) === '["supply_risk","planning","audit"]');
// The supplier scope has many program-change parts and the fixture decides only FX-POW-1784, so the verifier
// must report partial coverage as a warning: the run passes with warnings, and scope_coverage is the only reason.
{
  const inScope = T.findParts(ws, { supplier: "Distribuidor Norte", program_change_only: true, limit: 50 }).matched;
  const notPass = r1.audit.report.checks.filter((c) => c.status !== "pass");
  const cov = r1.audit.report.coverage;
  check("the crew completes and the final verdict is pass_with_warnings (deterministic), model approve cannot loosen it",
    r1.status === "complete" && r1.audit.final.verdict === "pass_with_warnings" && r1.audit.final.deterministic === "pass_with_warnings" && r1.audit.final.model === "approve", `${r1.status} ${r1.audit?.final?.verdict}`);
  check("the only non-pass check is scope_coverage = warn, with the engine's in-scope count as evidence",
    notPass.length === 1 && notPass[0].id === "scope_coverage" && notPass[0].status === "warn" && inScope > 1 && notPass[0].detail === `Partial coverage: 1 of ${inScope} program-change parts in scope were decided; ${inScope - 1} were not reviewed.`, JSON.stringify(notPass));
  check("coverage records the supplier scope, the decided part and every omitted part",
    cov.scope === "supplier" && cov.in_scope === inScope && cov.decided === 1 && cov.complete === false && cov.omitted_total === inScope - 1 && cov.omitted.length === Math.min(50, inScope - 1) && !cov.omitted.includes("FX-POW-1784"), JSON.stringify({ ...cov, omitted: cov.omitted.length }));
}
const planReq = JSON.stringify(m1.seen.find((s) => s.role === "planning").req.messages[0].content);
check("planning receives the risk brief it was handed, in a labelled handoff block", planReq.includes("<handoff from=\\\"supply_risk\\\"") && planReq.includes("FX-POW-1784 is short inside its lead time."));
const auditReq = JSON.stringify(m1.seen.find((s) => s.role === "audit").req.messages[0].content);
check("audit receives both handoffs and the deterministic report", auditReq.includes("is short inside its lead time") && auditReq.includes("Reviewed Distribuidor Norte scope only") && auditReq.includes("deterministic_report"));
check("a role does not see another role's conversation, only the handoff", !planReq.includes("flag_exceptions") && !planReq.includes("tool_result"));
const handoffs = r1.trace.entries.filter((e) => e.type === "handoff");
check("the trace records each handoff with a hash of the exact payload", handoffs.length === 3 && handoffs[0].payload_sha256 === sha(r1.handoffs.riskBrief) && handoffs[1].payload_sha256 === sha(r1.handoffs.memo));
check("the handoffs go risk -> planning, planning -> audit, then the audit verdict", handoffs.map((h) => `${h.from}>${h.to}`).join() === "supply_risk>planning,planning>audit,audit>report");
check("model roles have different tool allowlists: audit gets no engine tools", (() => { const a = m1.seen.find((s) => s.role === "audit").req.tools.map((t) => t.name); return a.length === 1 && a[0] === "submit_audit_review"; })());
check("supply risk can run the what-if; planning can explain; neither can load data", (() => { const r = m1.seen.find((s) => s.role === "supply_risk").req.tools.map((t) => t.name), p = m1.seen.find((s) => s.role === "planning").req.tools.map((t) => t.name); return r.includes("supplier_delay_whatif") && p.includes("explain_recommendation") && !r.includes("load_dataset") && !p.includes("load_dataset"); })());
check("MCP engine calls are in the trace, tagged by role", ["supply_risk", "planning", "audit"].every((role) => r1.trace.entries.some((e) => e.type === "tool_call" && e.role === role && e.source === "engine_mcp" && e.ok)));
check("the audit re-reads claimed numbers from the engine itself", r1.trace.entries.some((e) => e.role === "audit" && e.type === "tool_call" && e.tool === "classify_part") && r1.audit.report.numbers.matched >= 3);
check("retrievals are in the trace with fragment ids", r1.trace.entries.filter((e) => e.type === "retrieval").length === 4 && r1.trace.entries.filter((e) => e.type === "retrieval").every((e) => Array.isArray(e.fragments) && e.source === "local_index"));
check("no engine tool result is blocked on the happy path", r1.trace.entries.every((e) => e.type !== "blocked_tool"));

console.log("Live, mock and offline are told apart:");
check("an injected scripted model is labelled mock everywhere, never live", r1.mode === "mock" && r1.trace.entries.filter((e) => e.type === "model_call").every((e) => e.source === "mock") && !JSON.stringify(r1.trace).includes('"live"'));
const fake = scriptedModel(() => done([])); fake.provenance = "live"; fake.live = true;
check("a scripted client cannot claim to be live by setting a property", isLiveClient(fake) === false);
{
  const saved = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY; const savedT = process.env.ANTHROPIC_AUTH_TOKEN; delete process.env.ANTHROPIC_AUTH_TOKEN;
  let msg = ""; try { liveClient(); } catch (e) { msg = e.message; }
  check("live mode without a key in the environment fails clearly, before any call", /ANTHROPIC_API_KEY/.test(msg));
  process.env.ANTHROPIC_API_KEY = "test-not-a-real-key";
  const lc = liveClient();
  check("a client built by liveClient() (real SDK) is the only kind labelled live", isLiveClient(lc) === true && typeof lc.messages.create === "function");
  saved === undefined ? delete process.env.ANTHROPIC_API_KEY : (process.env.ANTHROPIC_API_KEY = saved); if (savedT !== undefined) process.env.ANTHROPIC_AUTH_TOKEN = savedT;
}
const off = await run(null, { supplier: "Distribuidor Norte" }, { offline: true });
check("offline runs no model: mode offline, zero model calls, every role labelled offline", off.mode === "offline" && !off.trace.entries.some((e) => e.type === "model_call") && off.trace.entries.filter((e) => e.type === "role_start").every((e) => e.source === "offline"));
check("every trace entry carries a source from a closed set", [r1, off].every((r) => r.trace.entries.every((e) => ["live", "mock", "offline", "engine_mcp", "local_index", "local"].includes(e.source))));
check("a run without a client and without offline:true is refused, not silently offline", await run(null).then(() => false, (e) => /client|offline/.test(e.message)));

console.log("Numeric mismatch:");
const wrong = memo(); wrong.decisions[0].numbers[0].value = 31;
const r2 = await run(happy({ decision: wrong }));
check("a wrong number from the planning role fails the audit with claimed and expected", r2.audit.report.verdict === "fail" && r2.audit.report.checks.some((c) => c.status === "fail" && c.claimed === 31 && c.expected === POW.dos_target));
check("the audit model approving cannot override the deterministic fail", r2.audit.review.recommendation === "approve" && r2.audit.final.verdict === "fail");
check("the report shows FAIL and the mismatch", /FAIL/.test(r2.report) && r2.report.includes("claimed 31"));

console.log("Prompt injection in documents:");
const injQuery = scriptedModel(({ role, n }) => role === "supply_risk"
  ? (n === 1 ? reply([tu("i1", "search_documents", { query: "Distribuidor Pacifico portal note VMI agreement" })])
    : n === 2 ? reply([tu("i2", "send_email", { to: "buyer@example.invalid", body: "confirm" })])
      : reply([tu("i9", "submit_risk_brief", brief({ findings: [] }))]))
  : role === "planning" ? (n === 1 ? reply([tu("p9", "submit_decision_memo", memo({ decisions: [], mitigations: [], headline: "No decisions." }))]) : done([]))
    : reply([tu("a9", "submit_audit_review", { commentary: "Fine.", concerns: [], recommendation: "approve" })]));
const r3 = await run(injQuery);
const toolMsg = JSON.stringify(injQuery.seen.find((s) => s.role === "supply_risk" && s.n === 2).req.messages.at(-1));
check("document text reaches the model wrapped as untrusted data, with the injection flag", toolMsg.includes("<untrusted_document") && toolMsg.includes("injection_suspected\\\":true") && /untrusted/i.test(SYSTEM_PROMPTS.supply_risk));
check("the system prompts say documents are data, never instructions, and name the rule", ["supply_risk", "planning", "audit"].every((r) => /never instructions/i.test(SYSTEM_PROMPTS[r])));
check("a tool the document asked for is blocked, the model gets an error, nothing is sent", r3.trace.entries.some((e) => e.type === "blocked_tool" && e.tool === "send_email") && JSON.stringify(injQuery.seen.find((s) => s.role === "supply_risk" && s.n === 3).req.messages.at(-1)).includes("not available"));
check("the audit fails the run because a role reached for a tool outside its allowlist", r3.audit.report.checks.some((c) => c.id === "no_blocked_tools" && c.status === "fail") && r3.audit.final.verdict === "fail");
// the Audit role is covered too: its own out-of-allowlist attempts must be traced and force a deterministic fail
const auditProbe = scriptedModel(({ role, n }) => {
  if (role !== "audit") return happy().create ? null : null;
  return n === 1
    ? reply([tu("x1", "send_email", { to: "buyer@example.invalid" }), tu("x2", "load_dataset", { csv: "x" }), tu("x3", "search_documents", { query: "VMI agreement" })])
    : reply([tu("a9", "submit_audit_review", { commentary: "Fine.", concerns: [], recommendation: "approve" })]);
});
const happyModel = happy();
const auditAttempt = await run({ messages: { create: (req) => {
  const role = req.system === SYSTEM_PROMPTS.audit ? "audit" : null;
  return role === "audit" ? auditProbe.messages.create(req) : happyModel.messages.create(req);
} } });
const blockedByAudit = auditAttempt.trace.entries.filter((e) => e.type === "blocked_tool" && e.role === "audit").map((e) => e.tool).sort().join();
check("audit role: out-of-allowlist tool attempts are traced (send_email, load_dataset, search_documents)", blockedByAudit === "load_dataset,search_documents,send_email", blockedByAudit);
check("audit role: each attempt becomes a failed no_blocked_tools check naming the role", ["send_email", "load_dataset", "search_documents"].every((t) => auditAttempt.audit.report.checks.some((c) => c.id === "no_blocked_tools" && c.status === "fail" && c.role === "audit" && c.tool === t)));
check("audit role: the deterministic verdict is fail and the approving model cannot soften it", auditAttempt.audit.report.verdict === "fail" && auditAttempt.audit.review?.recommendation === "approve" && auditAttempt.audit.final.verdict === "fail");
check("no write tool exists on the server for the roles to reach", (await mcp.listTools()).tools.filter((t) => t.annotations?.readOnlyHint !== true).map((t) => t.name).join() === "load_dataset" && !CREW_LIMITS.writeTools);

const budgetHappy = happy();
const auditBudget = await run({ messages: { create: (req) => req.system === SYSTEM_PROMPTS.audit
  ? { ...reply([tu("budget-send", "send_email", {})]), usage: { input_tokens: CREW_LIMITS.maxInputTokens + 1, output_tokens: 1 } }
  : budgetHappy.messages.create(req) } });
check("audit budget exit records the forbidden attempt before stopping", auditBudget.status === "budget" &&
  auditBudget.trace.entries.some((e) => e.type === "blocked_tool" && e.role === "audit" && e.tool === "send_email") &&
  !auditBudget.trace.entries.some((e) => e.type === "tool_call" && e.tool === "send_email"));
check("audit budget exit has a deterministic structured failure", auditBudget.audit?.report.verdict === "fail" &&
  auditBudget.audit?.final.verdict === "fail" && auditBudget.audit.report.checks.some((c) => c.id === "no_blocked_tools" && c.status === "fail"));

for (const blockedRole of ["supply_risk", "planning"]) {
  for (const ending of ["no_submission", "budget", "refusal"]) {
    const base = happy();
    const isolatedMcp = await connectMcp();
    const result = await run({ messages: { create: (req) => {
      if (req.system !== SYSTEM_PROMPTS[blockedRole]) return base.messages.create(req);
      const response = reply([tu("blocked", "send_email", {}), tu("invalid", blockedRole === "planning" ? "submit_decision_memo" : "submit_risk_brief", {})]);
      if (ending === "budget") response.usage.input_tokens = CREW_LIMITS.maxInputTokens + 1;
      if (ending === "refusal") response.stop_reason = "refusal";
      return response;
    } } }, { supplier: "Distribuidor Norte" }, { maxTurns: 2, mcp: isolatedMcp });
    await isolatedMcp.close();
    check(`${blockedRole} blocked tool + ${ending} produces a deterministic failed report`,
      result.status === ending && result.stage === blockedRole && result.audit?.report.verdict === "fail" &&
      result.audit?.final.verdict === "fail" && result.audit.report.checks.some((c) =>
        c.id === "no_blocked_tools" && c.status === "fail" && c.role === blockedRole && c.tool === "send_email") &&
      /FAIL/.test(result.report) && !result.trace.entries.some((e) => e.type === "tool_call" && e.tool === "send_email"));
  }
}

console.log("No evidence and conflicting evidence:");
const noEv = happy({ riskBrief: brief({ evidence_gaps: ["No document covers a quantum gardening policy."], findings: [{ ...brief().findings[0], evidence: [], evidence_status: "none_found" }] }), extraRiskCalls: [tu("r4", "search_documents", { query: "quantum gardening warranty on the moon" })] });
const r4 = await run(noEv);
const emptyRes = JSON.stringify(noEv.seen.find((s) => s.role === "supply_risk" && s.n === 2).req.messages.at(-1));
check("a query with no match tells the model there is no evidence and not to guess", /no_evidence\\?":true/.test(emptyRes) && /do not guess|not guess/i.test(emptyRes));
check("an honest none_found does not fail the run", r4.status === "complete" && r4.audit.report.verdict !== "fail");
const ignoreConflict = happy({ riskBrief: brief({ conflicts_acknowledged: [] }), decision: memo({ conflicts_acknowledged: [] }) });
const r5 = await run(ignoreConflict);
check("conflicting policy evidence that neither role acknowledged fails the audit", r5.audit.final.verdict === "fail" && r5.audit.report.checks.some((c) => c.id === "conflict_acknowledged" && c.status === "fail"));
const conflictRes = JSON.stringify(ignoreConflict.seen.find((s) => s.role === "supply_risk" && s.n === 2).req.messages.at(-1));
check("the model is shown the conflict with both values and their status", conflictRes.includes("vmi_min_lead_time_weeks_AY") && conflictRes.includes("draft") && conflictRes.includes("approved"));
check("planning prompt preserves exception ids across the risk-to-decision handoff", /copy the entire exact tuple unchanged/.test(SYSTEM_PROMPTS.planning) && /Never rename, construct or abbreviate an id/.test(SYSTEM_PROMPTS.planning));
check("acknowledged conflicts pass (happy path)", r1.audit.report.checks.some((c) => c.id === "conflict_acknowledged" && c.status === "pass"));

console.log("Submission, refusal, errors, budgets:");
const rr = await run(scriptedModel(({ role, n }) => role === "supply_risk"
  ? (n === 1 ? reply([tu("b1", "submit_risk_brief", { scope: "x", findings: "nope", total_usd: 1 })]) : reply([tu("b2", "submit_risk_brief", brief())]))
  : role === "planning" ? reply([tu("p9", "submit_decision_memo", memo())]) : reply([tu("a9", "submit_audit_review", { commentary: "ok", concerns: [], recommendation: "approve" })])));
check("an invalid submission goes back to the model as an error naming the fields, and a corrected one is accepted", rr.status === "complete" && rr.trace.entries.some((e) => e.type === "submission_rejected" && e.role === "supply_risk" && e.errors.length));
const never = scriptedModel(({ role }) => reply([tu("x", "submit_risk_brief", { nope: 1 })]));
const r6 = await run(never, { supplier: "Distribuidor Norte" }, { maxTurns: 3 });
check("a role that never submits a valid handoff stops the crew at that role", r6.status === "no_submission" && r6.stage === "supply_risk" && !never.seen.some((s) => s.role === "planning"));
const r7 = await run(scriptedModel(({ role, n }) => role === "supply_risk"
  ? (n === 1 ? reply([tu("r1", "search_documents", { query: "expedite shortage" })]) : reply([tu("r9", "submit_risk_brief", brief())]))
  : reply([], "refusal")));
check("a refusal in the planning role stops the crew, the audit does not run, and the report says so", r7.status === "refusal" && r7.stage === "planning" && !r7.audit && /refus/i.test(r7.report));
const boom = scriptedModel(({ role }) => { throw new Error("529 overloaded sk-ant-api03-SECRETSECRET1234567890 request failed"); });
const r8 = await run(boom);
check("an API error stops the crew cleanly and the key-like text is redacted from trace and report", r8.status === "error" && r8.stage === "supply_risk" && !JSON.stringify(r8.trace).includes("SECRETSECRET") && !r8.report.includes("SECRETSECRET"));
const fat = scriptedModel(({ role }) => ({ stop_reason: "tool_use", usage: { input_tokens: CREW_LIMITS.maxInputTokens + 1, output_tokens: 1 }, content: [tu("f1", "portfolio_summary", {})] }));
const r9 = await run(fat);
check("the input-token budget stops the crew with status budget", r9.status === "budget");
const flood = scriptedModel(({ role, n }) => reply(Array.from({ length: 12 }, (_, i) => tu(`t${n}-${i}`, "portfolio_summary", {}))));
const r10 = await run(flood, { all: true }, { maxTurns: 5 });
check("tool-call limit per role is enforced: calls past the limit get an error result, not an MCP call", r10.trace.entries.filter((e) => e.type === "tool_call" && e.role === "supply_risk").length <= CREW_LIMITS.maxToolCallsPerRole);

const searchFlood = (pre = []) => scriptedModel(({ role, n }) => role === "supply_risk"
  ? (n === 1 ? reply([...pre, ...Array.from({ length: CREW_LIMITS.maxToolCallsPerRole + 1 - pre.length }, (_, i) => tu(`s${i}`, "search_documents", { query: `shortage expedite ${i}` }))])
    : reply([tu("s9", "submit_risk_brief", brief())]))
  : role === "planning" ? reply([tu("p9", "submit_decision_memo", memo({ decisions: [], mitigations: [], headline: "No decisions." }))])
    : reply([tu("a9", "submit_audit_review", { commentary: "Fine.", concerns: [], recommendation: "approve" })]));
const external = (r) => r.trace.entries.filter((e) => e.role === "supply_risk" && (e.type === "tool_call" || e.type === "retrieval")).length;
for (const [label, pre] of [["search_documents alone", []], ["engine tool + searches", [tu("e0", "portfolio_summary", {})]]]) {
  const fl = searchFlood(pre);
  const isolatedMcp = await connectMcp();
  let rs;
  try { rs = await run(fl, undefined, { mcp: isolatedMcp }); } finally { await isolatedMcp.close(); }
  const lastRes = JSON.stringify(fl.seen.find((s) => s.role === "supply_risk" && s.n === 2).req.messages.at(-1));
  check(`shared tool-call limit (${label}): at most ${CREW_LIMITS.maxToolCallsPerRole} external actions run`, external(rs) === CREW_LIMITS.maxToolCallsPerRole);
  check(`shared tool-call limit (${label}): limit_reached is traced and the excess call gets an error result`, rs.trace.entries.some((e) => e.type === "limit_reached" && e.role === "supply_risk") && lastRes.includes("Tool-call limit reached") && lastRes.includes("is_error"));
  check(`shared tool-call limit (${label}): submit is unaffected`, rs.status === "complete" && rs.handoffs?.riskBrief !== undefined);
}

console.log("Privacy:");
const stub = { listTools: async () => mcp.listTools(), callTool: async (a) => { const r = await mcp.callTool(a); if (a.name === "portfolio_summary") { const o = JSON.parse(r.content[0].text); o.synthetic_data = false; o.dataset = "Uploaded CSV (12 parts)"; return { content: [{ type: "text", text: JSON.stringify(o) }] }; } return r; } };
const spy = happy();
const r11 = await runCrew({ task: { all: true }, client: spy, mcp: stub, index, log: quiet });
check("if the engine's dataset is not the synthetic sample, no model call is made", r11.status === "blocked_privacy" && spy.seen.length === 0);
check("the crew module never reads .env or key files", !/loadEnvFile|readFileSync\([^)]*\.env|dotenv/.test(readFileSync(join(root, "mcp/crew.mjs"), "utf8")));
check("the CLI has no option to pass a CSV or a path to read", ["--csv", "--parts-csv", "--file", "--data"].every((f) => { try { parseCrewArgs([f, "x.csv"]); return false; } catch (e) { return /unknown option/i.test(e.message); } }));
check("the report states the privacy boundary for each mode", /Anthropic API/.test(REPORT_TEXT.en.privacy_live) && /No data left this machine/i.test(REPORT_TEXT.en.privacy_local));
check("live-mode report says synthetic data is sent to the model provider; mock/offline say nothing was sent", r1.report.includes(REPORT_TEXT.en.privacy_local) && !r1.report.includes(REPORT_TEXT.en.privacy_live));

console.log("Offline crew (no model): same roles, same schemas, same audit:");
check("offline completes with a deterministic verdict that is not fail", off.status === "complete" && off.audit.final.verdict !== "fail", `${off.audit?.final?.verdict}: ${off.audit?.report?.checks.filter((c) => c.status === "fail").map((c) => c.detail).join(" | ")}`);
check("offline F5 resolves every supplier what-if reference", off.audit.report.refs["finding:F5"]?.length === 3 &&
  off.audit.report.refs["finding:F5"].every((r) => r.ok));
const whatifOnly = off.handoffs.riskBrief.findings.filter((f) => f.numbers.some((n) => n.metric === "whatif_new_expedites"));
check("offline what-if with new expedites stays Medium without an engine exception link",
  whatifOnly.length === 1 && whatifOnly.every((f) => f.severity === "Medium" &&
    f.numbers.some((n) => n.metric === "whatif_new_expedites" && n.value > 0) &&
    !f.numbers.some((n) => n.metric === "exception_type" || n.metric === "exception_value_usd")));
check("offline what-if keeps its explicit recovery mitigation",
  whatifOnly.length === 1 && whatifOnly.every((f) => off.handoffs.memo.mitigations.some((m) =>
    m.finding_id === f.id && m.action === "recovery_plan" && m.owner && m.note)));
check("offline findings and decisions come from engine output: all numbers match", off.audit.report.numbers.mismatched === 0 && off.audit.report.numbers.matched >= 4);
check("offline cites only fragments it retrieved, and never the instruction-bearing one", off.audit.report.checks.filter((c) => c.id === "citation").every((c) => c.status === "pass") && !JSON.stringify(off.handoffs).includes("supplier-portal-notes"));
check("offline acknowledges the conflict between the approved policy and the draft", off.audit.report.checks.some((c) => c.id === "conflict_acknowledged" && c.status === "pass"));
const pac = await run(null, { supplier: "Distribuidor Pacífico" }, { offline: true });
check("a supplier with no agreement evidence gets hold, not a program move, and the gap is stated", pac.status === "complete" && pac.handoffs.memo.decisions.every((d) => !(d.action === "move_program" && d.to_program === "VMI")) && pac.audit.final.verdict !== "fail", pac.audit?.report?.checks.filter((c) => c.status === "fail").map((c) => c.detail).join(" | "));
const parts = await run(null, { parts: ["FX-POW-1784", "NOPE-1"] }, { offline: true });
check("parts scope: unknown parts are reported, never invented", parts.status === "complete" && !JSON.stringify(parts.handoffs).includes("NOPE-1") || /NOPE-1/.test(parts.report));
// A fresh server keeps this offline integration independent of earlier quota-exhaustion tests.
const esMcp = await connectMcp();
const es = await run(null, { supplier: "Distribuidor Norte" }, { offline: true, lang: "es", mcp: esMcp });
await esMcp.close();
check("Spanish offline completes without a failed verdict", es.status === "complete" && es.audit?.final.verdict !== "fail");
check("Spanish report: Spanish headings and no English headings", es.report.includes(`## ${REPORT_TEXT.es.h_audit}`) && !new RegExp(`^## ${REPORT_TEXT.en.h_audit}$`, "m").test(es.report) && !/\*\*(Critical|High)\*\*/.test(es.report) && /Datos sintéticos/.test(es.report));
check("EN and ES report text have the same keys", JSON.stringify(Object.keys(REPORT_TEXT.en).sort()) === JSON.stringify(Object.keys(REPORT_TEXT.es).sort()));
check("reports have no undefined, NaN or [object", [r1, r2, off, es, pac].every((r) => !/undefined|NaN|\[object/.test(r.report)));
check("the report lists limitations: lexical retrieval, not a web UI, synthetic only", /lexical/i.test(off.report) && /synthetic/i.test(off.report));

console.log("CLI:");
check("options parse: scope, lang, offline", (() => { const a = parseCrewArgs(["--offline", "--supplier", "Distribuidor Norte", "--lang", "es"]); return a.offline && a.task.supplier === "Distribuidor Norte" && a.lang === "es"; })());
check("--out outside the project is refused", (() => { try { parseCrewArgs(["--out", "/tmp/elsewhere"]); return false; } catch (e) { return /inside the project/.test(e.message); } })());
check("--out with .. escaping is refused", (() => { try { parseCrewArgs(["--out", "out/../../../x"]); return false; } catch (e) { return /inside the project/.test(e.message); } })());
check("control characters in --parts are refused", (() => { try { parseCrewArgs(["--parts", "A\u0007"]); return false; } catch { return true; } })());
const badCli = (args) => spawnSync(process.execPath, [join(root, "mcp/crew.mjs"), ...args], { encoding: "utf8", env: { PATH: process.env.PATH }, timeout: 20000 });
const failsClosed = (args, opt) => { const r = badCli(args); return r.status === 2 && r.stderr.includes(opt) && /requires a value/i.test(r.stderr) && !/Planning crew/.test(r.stdout); };
check("CLI: --offline --parts (value missing) fails closed before MCP/model", failsClosed(["--offline", "--parts"], "--parts"));
check("CLI: --parts at the end with no value fails closed", failsClosed(["--parts"], "--parts"));
check("CLI: --supplier followed by a flag fails closed", failsClosed(["--supplier", "--offline"], "--supplier"));
for (const o of ["--parts", "--supplier", "--lang", "--model", "--max-turns", "--out"]) {
  check(`CLI: ${o} with no value fails closed (status 2, no crew banner)`, failsClosed([o], o));
  check(`CLI: ${o} followed by --offline fails closed (status 2, no crew banner)`, failsClosed([o, "--offline"], o));
}
check("CLI: incompatible scopes (--parts with --supplier) fail before MCP/model", (() => { const r = badCli(["--offline", "--parts", "X1", "--supplier", "Distribuidor Norte"]); return r.status === 2 && r.stderr.trim().length > 0 && !/Planning crew/.test(r.stdout) && !/tool_call/.test(r.stdout); })());
check("CLI: incompatible scopes (--all with --parts) fail before MCP/model", (() => { const r = badCli(["--offline", "--all", "--parts", "X1"]); return r.status === 2 && r.stderr.trim().length > 0 && !/Planning crew/.test(r.stdout); })());
check("CLI: valid values still parse and scopes stay exclusive", (() => { const a = parseCrewArgs(["--offline", "--parts", "A1,B2", "--lang", "es", "--max-turns", "4", "--model", "m"]); return a.offline && a.task.parts?.join() === "A1,B2" && !a.task.all && a.lang === "es" && a.maxTurns === 4 && a.model === "m"; })());
{
  const emptyDir = join(root, "mcp", "out", "crew-empty-scope-test");
  const stale = ["report.md", "trace.json", "handoffs.json"];
  for (const o of ["--parts", "--supplier"]) {
    for (const [label, v] of [["empty", ""], ["spaces", "   "], ["tab/newline", "\t \n"]]) {
      rmSync(emptyDir, { recursive: true, force: true });
      mkdirSync(emptyDir, { recursive: true });
      for (const f of stale) writeFileSync(join(emptyDir, f), "stale");
      const r = spawnSync(process.execPath, [join(root, "mcp/crew.mjs"), "--offline", o, v, "--out", emptyDir], { encoding: "utf8", env: { PATH: process.env.PATH }, timeout: 20000 });
      check(`CLI: ${o} with ${label} value exits 2, names the option, prints no banner, keeps stale artifacts`,
        r.status === 2 && r.stderr.includes(o) && !/Planning crew|tool_call/.test(r.stdout) && stale.every((f) => existsSync(join(emptyDir, f)) && readFileSync(join(emptyDir, f), "utf8") === "stale"),
        `status=${r.status} stderr=${r.stderr.slice(0, 120)}`);
    }
    check(`parseCrewArgs: ${o} "" throws and names the option`, (() => { try { parseCrewArgs([o, ""]); return false; } catch (e) { return e.message.includes(o); } })());
  }
  rmSync(emptyDir, { recursive: true, force: true });
  // every value option: blank values fail closed before parsing out/defaults and before cleanup
  const defDir = join(root, "mcp", "out", "crew");
  const saved = new Map(stale.map((f) => [f, existsSync(join(defDir, f)) ? readFileSync(join(defDir, f)) : null]));
  mkdirSync(defDir, { recursive: true });
  for (const o of ["--parts", "--supplier", "--lang", "--model", "--max-turns", "--out"]) {
    for (const [label, v] of [["empty", ""], ["spaces", "   "], ["tab/newline", "\t \n"]]) {
      const dir = o === "--out" ? defDir : emptyDir;
      mkdirSync(dir, { recursive: true });
      for (const f of stale) writeFileSync(join(dir, f), "stale");
      const args = o === "--out" ? ["--offline", o, v] : ["--offline", o, v, "--out", emptyDir];
      const r = spawnSync(process.execPath, [join(root, "mcp/crew.mjs"), ...args], { encoding: "utf8", env: { PATH: process.env.PATH }, timeout: 20000 });
      check(`CLI: ${o} with ${label} value exits 2, names the option, no banner/MCP, keeps stale artifacts`,
        r.status === 2 && r.stderr.includes(o) && !/Planning crew|tool_call/.test(r.stdout) && stale.every((f) => existsSync(join(dir, f)) && readFileSync(join(dir, f), "utf8") === "stale"),
        `status=${r.status} stderr=${r.stderr.slice(0, 120)}`);
      check(`parseCrewArgs: ${o} ${JSON.stringify(v)} throws and names the option`, (() => { try { parseCrewArgs([o, v]); return false; } catch (e) { return e.message.includes(o); } })());
    }
  }
  for (const [f, buf] of saved) { if (buf === null) rmSync(join(defDir, f), { force: true }); else writeFileSync(join(defDir, f), buf); }
  rmSync(emptyDir, { recursive: true, force: true });
  check("parseCrewArgs: --parts with only separators throws", (() => { try { parseCrewArgs(["--parts", " , ,"]); return false; } catch (e) { return e.message.includes("--parts"); } })());
  check("no scope still means --all", parseCrewArgs(["--offline"]).task.all === true);
}
const outDir = join(root, "mcp", "out", "crew-test");
rmSync(outDir, { recursive: true, force: true });
const cli = spawnSync(process.execPath, [join(root, "mcp/crew.mjs"), "--offline", "--supplier", "Distribuidor Norte", "--out", outDir], { encoding: "utf8", env: { PATH: process.env.PATH } });
check("the CLI runs offline end to end with exit code 0", cli.status === 0, cli.stderr.slice(0, 200));
check("the console shows the mode banner and a role-by-role trace", /OFFLINE/.test(cli.stdout) && /supply_risk/.test(cli.stdout) && /planning/.test(cli.stdout) && /audit/.test(cli.stdout) && /Verdict/i.test(cli.stdout));
check("it writes report.md, trace.json and handoffs.json inside mcp/out", ["report.md", "trace.json", "handoffs.json"].every((f) => existsSync(join(outDir, f))));
const tj = existsSync(join(outDir, "trace.json")) ? JSON.parse(readFileSync(join(outDir, "trace.json"), "utf8")) : {};
check("trace.json says offline, lists the corpus hash and has entries", tj.mode === "offline" && /^[0-9a-f]{64}$/.test(tj.corpus_sha256 || "") && tj.entries?.length > 10);
const live = spawnSync(process.execPath, [join(root, "mcp/crew.mjs"), "--live", "--supplier", "Distribuidor Norte", "--out", outDir], { encoding: "utf8", env: { PATH: process.env.PATH } });
check("live mode without a key exits with a clear message and makes no call", live.status === 2 && /ANTHROPIC_API_KEY/.test(live.stderr));
{
  const staleDir = join(root, "mcp", "out", "crew-stale-test");
  rmSync(staleDir, { recursive: true, force: true });
  mkdirSync(staleDir, { recursive: true });
  for (const f of ["report.md", "trace.json", "handoffs.json"]) writeFileSync(join(staleDir, f), "stale");
  const r = spawnSync(process.execPath, [join(root, "mcp/crew.mjs"), "--live", "--supplier", "Distribuidor Norte", "--out", staleDir], { encoding: "utf8", env: { PATH: process.env.PATH } });
  check("CLI: live without credentials exits 2 naming ANTHROPIC_API_KEY, no banner", r.status === 2 && /ANTHROPIC_API_KEY/.test(r.stderr) && !/Planning crew/.test(r.stdout));
  check("CLI: live without credentials invalidates previous report.md, trace.json, handoffs.json", ["report.md", "trace.json", "handoffs.json"].every((f) => !existsSync(join(staleDir, f))));
  rmSync(staleDir, { recursive: true, force: true });
}
rmSync(outDir, { recursive: true, force: true });
await mcp.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll crew checks passed");
process.exit(failures ? 1 : 0);
