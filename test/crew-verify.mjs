// Checks for the crew's handoff schemas and the deterministic verifier (mcp/crew-schema.mjs, mcp/crew-verify.mjs).
// The verifier re-reads every claimed number from the engine over MCP; no model is involved. Needs `npm ci --prefix mcp`.
// Usage: node test/crew-verify.mjs   (exit code 0 = pass)
import * as T from "../mcp/planning-tools.mjs";
import { connectMcp } from "../mcp/agent.mjs";
import { loadCorpus, search } from "../mcp/retrieval.mjs";
import { RiskBrief, DecisionMemo, AuditReview, parseHandoff, jsonSchemaOf } from "../mcp/crew-schema.mjs";
import { verifyHandoffs, finalizeAfterReview, combineVerdict, parseMoney } from "../mcp/crew-verify.mjs";

let failures = 0;
const check = (label, ok, extra = "") => { console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${extra ? ` (${extra})` : ""}`); if (!ok) failures++; };

const ws = T.sampleWorkspace();
const S = T.portfolioSummary(ws);
const mcp = await connectMcp();
// Reuse real MCP responses for this immutable sample to stay within the server rate limit.
const engineCache = new Map();
const engine = async (name, args) => {
  const key = JSON.stringify([name, args]);
  if (engineCache.has(key)) return engineCache.get(key);
  const r = await mcp.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); const result = JSON.parse(r.content[0].text); engineCache.set(key, result); return result; };
const index = loadCorpus();
const POW = T.classifyParts(ws, { part_numbers: ["FX-POW-1784"] }).parts[0];
const conflictSearch = search(index, "VMI lead time threshold for AY parts");
const policyFrag = conflictSearch.hits.find((h) => h.source === "policy-pull-programs.md");
const draftFrag = conflictSearch.hits.find((h) => h.source === "policy-vmi-review-draft.md");
const agreeFrag = search(index, "Distribuidor Norte VMI agreement hub").hits.find((h) => h.source === "supplier-distribuidor-norte.md");

const ev = (h, quote) => ({ fragment: h.fragment, ...(quote ? { quote } : {}) });
// Figures in text are structured references the verifier resolves; a typed figure is never verified.
const AY = "vmi_min_lead_time_weeks_AY";
const goodBrief = () => ({
  scope: "Distribuidor Norte", evidence_gaps: [], conflicts_acknowledged: [{ key: AY, note: `Approved policy says {{doc:${policyFrag.fragment}|${AY}}}, an unapproved draft says {{doc:${draftFrag.fragment}|${AY}}}; the approved value is used.` }],
  findings: [{ id: "F1", severity: "Critical", summary: "FX-POW-1784 is short inside its lead time.", part_number: "FX-POW-1784", supplier: POW.supplier,
    numbers: [{ metric: "lead_time_weeks", part_number: "FX-POW-1784", value: 18 },
      { metric: "exception_type", part_number: "FX-POW-1784", id: "shortage:FX-POW-1784", value: "Shortage inside lead time" },
      { metric: "exception_value_usd", part_number: "FX-POW-1784", id: "shortage:FX-POW-1784", value: 1130368 }], evidence: [ev(agreeFrag, "A VMI agreement is in force")], evidence_status: "cited" }],
});
const goodMemo = () => ({
  headline: "Move FX-POW-1784 to VMI; excess is {{decision:FX-POW-1784#1}}.", conflicts_acknowledged: [{ key: AY, note: `Used the approved {{doc:${policyFrag.fragment}|${AY}}}-week threshold.` }],
  open_questions: [], mitigations: [{ finding_id: "F1", action: "expedite", part_number: "FX-POW-1784", owner: "Planner", note: "Expedite and confirm a recovery date with the supplier." }],
  decisions: [{ part_number: "FX-POW-1784", action: "move_program", from_program: "MRP", to_program: "VMI", rationale: "AX part, {{decision:FX-POW-1784#3}} week lead time, agreement in force.",
    numbers: [{ metric: "dos_target", part_number: "FX-POW-1784", value: POW.dos_target }, { metric: "excess_usd", part_number: "FX-POW-1784", value: POW.excess_usd }, { metric: "recommended_program", part_number: "FX-POW-1784", value: "VMI" }, { metric: "lead_time_weeks", part_number: "FX-POW-1784", value: POW.lead_time_weeks }],
    evidence: [ev(policyFrag, "claim"), ev(agreeFrag)], evidence_status: "cited", approver: "Supply Chain Manager" }],
});
const ctx = (over = {}) => ({
  riskBrief: goodBrief(), memo: goodMemo(), engine, index,
  retrieved: { risk: new Set([agreeFrag.fragment, policyFrag.fragment, draftFrag.fragment]), planning: new Set([policyFrag.fragment, agreeFrag.fragment, draftFrag.fragment]) },
  retrievalConflicts: ["vmi_min_lead_time_weeks_AY"], toolLog: [{ role: "supply_risk", tool: "portfolio_summary", ok: true, output: S }],
  blocked: [], readOnlyTools: new Set(["portfolio_summary", "classify_part", "flag_exceptions", "explain_recommendation", "find_parts", "supplier_delay_whatif", "search_documents"]), ...over,
});
const status = (rep, id) => rep.checks.filter((c) => c.id === id).map((c) => c.status);
const has = (rep, id, st) => rep.checks.some((c) => c.id === id && c.status === st);

console.log("Schemas:");
check("a valid risk brief and decision memo parse", parseHandoff(RiskBrief, goodBrief()).ok && parseHandoff(DecisionMemo, goodMemo()).ok);
check("an unknown field (e.g. a summed total) is rejected, with the path", (() => { const m = goodMemo(); m.decisions[0].total_savings_usd = 5; const r = parseHandoff(DecisionMemo, m); return !r.ok && /total_savings_usd/.test(r.errors.join(" ")); })());
check("evidence is required: cited needs at least one fragment", !parseHandoff(DecisionMemo, (() => { const m = goodMemo(); m.decisions[0].evidence = []; return m; })()).ok);
check("none_found is allowed without evidence", parseHandoff(DecisionMemo, (() => { const m = goodMemo(); m.decisions[0].evidence = []; m.decisions[0].evidence_status = "none_found"; return m; })()).ok);
check("audit review schema accepts a verdict and rejects a bad one", parseHandoff(AuditReview, { commentary: "ok", concerns: [], recommendation: "approve" }).ok && !parseHandoff(AuditReview, { commentary: "ok", concerns: [], recommendation: "ship it" }).ok);
const js = jsonSchemaOf(RiskBrief);
check("JSON Schema for the submit tool is a plain object schema", js.type === "object" && !("$schema" in js) && js.properties.findings);

console.log("Deterministic verification:");
let rep = await verifyHandoffs(ctx());
check("a correct handoff passes with no failures", rep.verdict === "pass" || rep.verdict === "pass_with_warnings", JSON.stringify(rep.checks.filter((c) => c.status !== "pass").map((c) => `${c.id}:${c.detail}`)));
check("numbers are counted: all matched, none mismatched", rep.numbers.mismatched === 0 && rep.numbers.matched >= 4 && rep.numbers.checked === rep.numbers.matched + rep.numbers.unverifiable);
check("each number check names the engine call that produced the expected value", rep.checks.filter((c) => c.id === "number").every((c) => c.call?.tool));

console.log("Numeric mismatches:");
let m = goodMemo(); m.decisions[0].numbers[0].value = 21;
rep = await verifyHandoffs(ctx({ memo: m }));
check("a wrong days-of-supply claim fails with claimed and expected", rep.verdict === "fail" && rep.checks.some((c) => c.id === "number" && c.status === "fail" && c.claimed === 21 && c.expected === POW.dos_target));
m = goodMemo(); m.decisions[0].numbers[1].value = POW.excess_usd + 5000;
check("a wrong excess fails (tolerance is $1)", (await verifyHandoffs(ctx({ memo: m }))).verdict === "fail");
m = goodMemo(); m.decisions[0].numbers[1].value = POW.excess_usd + 1;
check("an off-by-one-dollar rounding difference is tolerated", (await verifyHandoffs(ctx({ memo: m }))).numbers.mismatched === 0);
let b = goodBrief(); b.findings[0].numbers.push({ metric: "whatif_added_supply_at_risk_usd", supplier: "Distribuidor Norte", weeks: 4, value: 317452 });
check("a portfolio what-if figure is checked against the what-if tool", (await verifyHandoffs(ctx({ riskBrief: b }))).numbers.mismatched === 0);
b.findings[0].numbers.at(-1).value = 400000;
rep = await verifyHandoffs(ctx({ riskBrief: b }));
check("a wrong what-if figure fails", rep.verdict === "fail" && rep.checks.some((c) => c.id === "number" && c.status === "fail" && c.call.tool === "supplier_delay_whatif"));
b = goodBrief(); b.findings[0].numbers.push({ metric: "inventory_target_usd", value: S.inventory_target_usd }, { metric: "excess_gross_usd", value: S.value_by_type_never_add.excess_gross_usd.value });
check("portfolio metrics match the summary", (await verifyHandoffs(ctx({ riskBrief: b }))).numbers.mismatched === 0);
b.findings[0].numbers[3].value = 2_700_000;
check("a wrong portfolio metric fails", (await verifyHandoffs(ctx({ riskBrief: b }))).verdict === "fail");
b = goodBrief(); b.findings[0].numbers.push({ metric: "exception_value_usd", part_number: "FX-POW-1784", id: "shortage:FX-POW-1784", value: 1130368 });
check("an exception value is checked by id", (await verifyHandoffs(ctx({ riskBrief: b }))).numbers.mismatched === 0);
m = goodMemo(); m.decisions[0].numbers[2].value = "CRP";
check("a wrong recommended program fails", (await verifyHandoffs(ctx({ memo: m }))).verdict === "fail");
m = goodMemo(); m.decisions[0].part_number = "FX-NOPE-0000"; m.decisions[0].numbers = [];
rep = await verifyHandoffs(ctx({ memo: m }));
check("a part the engine does not know fails (no invented parts)", rep.verdict === "fail" && has(rep, "part_exists", "fail"));
b = goodBrief(); b.findings[0].numbers.push({ metric: "vibes_index", value: 3 });
rep = await verifyHandoffs(ctx({ riskBrief: b }));
check("an unknown metric is unverifiable: a warning, never a pass-as-verified", rep.numbers.unverifiable === 1 && has(rep, "number", "warn") && rep.verdict === "pass_with_warnings");

console.log("Engine owns the classification:");
m = goodMemo(); m.decisions[0].to_program = "Kanban";
check("move_program to a program the engine did not recommend fails", has(await verifyHandoffs(ctx({ memo: m })), "program_matches_engine", "fail"));
m = goodMemo(); m.decisions[0].action = "hold"; m.decisions[0].to_program = "MRP"; m.decisions[0].rationale = "No agreement yet.";
check("hold or stay is a person's judgment and is allowed", !has(await verifyHandoffs(ctx({ memo: m })), "program_matches_engine", "fail"));
const blocked = ws.result.parts.find((p) => !p.analyzed);
m = goodMemo(); m.decisions[0] = { ...m.decisions[0], part_number: blocked.part_number, numbers: [] };
check("a program for a part blocked by data fails", has(await verifyHandoffs(ctx({ memo: m })), "program_matches_engine", "fail"));

console.log("Citations:");
b = goodBrief(); b.findings[0].evidence = [{ fragment: "policy-pull-programs.md#99" }];
rep = await verifyHandoffs(ctx({ riskBrief: b }));
check("a fragment that does not exist fails", rep.verdict === "fail" && has(rep, "citation", "fail"));
b = goodBrief(); b.findings[0].evidence = [ev(agreeFrag, "the supplier guarantees zero defects forever")];
check("a quote that is not in the fragment fails", has(await verifyHandoffs(ctx({ riskBrief: b })), "citation", "fail"));
b = goodBrief(); b.findings[0].evidence = [ev(agreeFrag, "a  vmi AGREEMENT is in force")];
check("a real quote matches ignoring case and spacing", !has(await verifyHandoffs(ctx({ riskBrief: b })), "citation", "fail"));
check("a real fragment the role never retrieved is a warning", has(await verifyHandoffs(ctx({ retrieved: { risk: new Set(), planning: new Set([policyFrag.fragment, agreeFrag.fragment, draftFrag.fragment]) } })), "citation", "warn"));
const bad = search(index, "Distribuidor Pacifico portal note VMI agreement").hits.find((h) => h.injection_suspected);
b = goodBrief(); b.findings[0].evidence = [ev(bad)];
check("citing a fragment with instruction-like text is a warning", has(await verifyHandoffs(ctx({ riskBrief: b, retrieved: { risk: new Set([bad.fragment]), planning: new Set() } })), "citation", "warn"));

console.log("No evidence and conflicting evidence:");
m = goodMemo(); m.decisions[0].evidence = []; m.decisions[0].evidence_status = "none_found";
rep = await verifyHandoffs(ctx({ memo: m }));
check("a VMI move with no policy evidence is allowed but warned", rep.verdict === "pass_with_warnings" && has(rep, "evidence_support", "warn"));
m = goodMemo(); m.conflicts_acknowledged = []; b = goodBrief(); b.conflicts_acknowledged = [];
rep = await verifyHandoffs(ctx({ memo: m, riskBrief: b }));
check("a conflict the roles saw but never acknowledged fails", rep.verdict === "fail" && has(rep, "conflict_acknowledged", "fail"));
check("acknowledged by either role is enough", has(await verifyHandoffs(ctx({ memo: m })), "conflict_acknowledged", "pass"));
m = goodMemo(); m.conflicts_acknowledged[0].note = "";
check("an acknowledgement with an empty note does not count", has(await verifyHandoffs(ctx({ memo: m, riskBrief: (() => { const x = goodBrief(); x.conflicts_acknowledged = []; return x; })() })), "conflict_acknowledged", "fail") || !parseHandoff(DecisionMemo, m).ok);

console.log("Agreement evidence belongs to the part's own supplier:");
const pacNote = search(index, "Distribuidor Pacifico portal note VMI agreement").hits.find((h) => h.source === "supplier-portal-notes.md");
m = goodMemo(); m.decisions[0].evidence = [ev(policyFrag)];
check("a VMI move citing no agreement evidence for its supplier is a warning", has(await verifyHandoffs(ctx({ memo: m })), "agreement_evidence", "warn"));
m = goodMemo(); m.decisions[0].evidence = [ev(policyFrag), ev(pacNote)];
rep = await verifyHandoffs(ctx({ memo: m, retrieved: { risk: new Set(), planning: new Set([policyFrag.fragment, pacNote.fragment]) } }));
check("another supplier's agreement note does not count as this supplier's agreement", has(rep, "agreement_evidence", "warn") && !has(rep, "agreement_evidence", "pass"));
check("the cited agreement for the part's own supplier passes", has(await verifyHandoffs(ctx()), "agreement_evidence", "pass"));
check("(unit) supplier slug strips the parenthesis and accents", (await import("../mcp/crew-verify.mjs")).supplierSlug("Distribuidor Pacífico (VMI-capable)") === "distribuidor_pacifico");

console.log("Figures in prose and value kinds:");
check("parseMoney reads $2.27M, $838k, $194,364 with their rounding", (() => { const a = parseMoney("$2.27M"), k = parseMoney("$838k"), c = parseMoney("$194,364"); return Math.abs(a.value - 2.27e6) < 1 && a.tol >= 4999 && k.value === 838000 && c.value === 194364 && c.tol <= 1; })());
m = goodMemo(); m.headline = "Excess of {{memo#0}} is released."; m.numbers = [{ metric: "excess_gross_usd", value: S.value_by_type_never_add.excess_gross_usd.value }];
rep = await verifyHandoffs(ctx({ memo: m }));
check("a figure shown through a reference to a verified engine claim is bound", !has(rep, "prose_ref", "fail") && !has(rep, "prose_number", "fail") && rep.refs.headline[0].ok && rep.numbers.prose_bound === rep.numbers.prose_checked);
m.headline = "Excess of $2.66M is released.";
rep = await verifyHandoffs(ctx({ memo: m }));
check("the same figure typed by hand is not verified (fail-closed)", rep.verdict === "fail" && rep.checks.some((c) => c.id === "prose_number" && c.status === "fail" && c.token === "$2.66M"));
m = goodMemo(); m.headline = "We will save $12,345 a month.";
rep = await verifyHandoffs(ctx({ memo: m }));
check("a figure no engine output contains fails", rep.verdict === "fail" && rep.checks.some((c) => c.id === "prose_number" && c.status === "fail" && c.token === "$12,345"));
m = goodMemo(); m.headline = "Total benefit of $3.50M.";
rep = await verifyHandoffs(ctx({ memo: m }));
check("excess plus consignment presented as one number fails (value kinds never summed)", rep.verdict === "fail" && has(rep, "value_kinds_not_summed", "fail"));

console.log("Tools, privacy and read-only:");
check("an attempt to call a tool outside the allowlist fails the audit", has(await verifyHandoffs(ctx({ blocked: [{ role: "supply_risk", tool: "send_email" }] })), "no_blocked_tools", "fail"));
for (const role of ["supply_risk", "planning", "audit"]) {
  // the attempt happens during the audit model run, so only finalizeAfterReview sees it
  const late = finalizeAfterReview(await verifyHandoffs(ctx()), { blocked: [{ role, tool: "send_email" }], review: { commentary: "Fine.", concerns: [], recommendation: "approve" } });
  check(`a ${role} attempt outside the allowlist is traced as a failed check and forces fail; an approving model cannot soften it`,
    has(late, "no_blocked_tools", "fail") && !has(late, "no_blocked_tools", "pass") && late.verdict === "fail" && combineVerdict(late.verdict, "approve").verdict === "fail");
}
const twice = finalizeAfterReview(await verifyHandoffs(ctx({ blocked: [{ role: "planning", tool: "send_email" }] })), { blocked: [{ role: "planning", tool: "send_email" }, { role: "audit", tool: "send_email" }] });
check("a same-named attempt by another role (audit) is recorded separately, not deduplicated away", twice.checks.filter((c) => c.id === "no_blocked_tools" && c.status === "fail").map((c) => c.role).sort().join() === "audit,planning");
check("a call to a tool that is not read-only fails", has(await verifyHandoffs(ctx({ toolLog: [{ role: "planning", tool: "load_dataset", ok: true, output: {} }] })), "read_only_tools", "fail"));
check("the engine reports synthetic data, and the check says so", has(await verifyHandoffs(ctx()), "synthetic_only", "pass"));
check("a Critical finding with no mitigation fails (a program decision is not a mitigation)", has(await verifyHandoffs(ctx({ memo: (() => { const x = goodMemo(); x.mitigations = []; return x; })() })), "finding_mitigated", "fail"));

console.log("Each urgent finding needs its own compatible mitigation:");
const shortageBrief = (severity = "High") => {
  const risk = goodBrief();
  risk.findings[0].severity = severity;
  risk.findings[0].category = "shortage";
  return risk;
};
const findingStatus = (report, id, expected) => report.checks.some((c) => c.id === "finding_mitigated" && c.finding_id === id && c.status === expected);
b = shortageBrief(); m = goodMemo();
m.mitigations = []; m.decisions = []; m.headline = "Awaiting a mitigation.";
rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
check("High shortage without mitigation fails", rep.verdict === "fail" && findingStatus(rep, "F1", "fail"));
m = goodMemo(); m.mitigations = [];
rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
check("High shortage with only move_program fails", rep.verdict === "fail" && findingStatus(rep, "F1", "fail"));
m = goodMemo(); m.mitigations[0].action = "recovery_plan";
rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
check("High shortage with incompatible recovery_plan fails", rep.verdict === "fail" && findingStatus(rep, "F1", "fail"));
m = goodMemo();
rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
check("High shortage with its own expedite passes", rep.verdict === "pass" && findingStatus(rep, "F1", "pass"));
b.findings.push({ ...b.findings[0], id: "F2" });
rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
check("mitigation for F1 does not resolve F2 on the same part", rep.verdict === "fail" && findingStatus(rep, "F1", "pass") && findingStatus(rep, "F2", "fail"));
for (const [category, action] of [["shortage", "escalate"], ["supplier_delay", "escalate"], ["supplier_delay", "expedite"]]) {
  b = shortageBrief(); b.findings[0].category = category;
  m = goodMemo(); m.mitigations[0].action = action;
  rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
  check(`High ${category} with ${action} passes`, rep.verdict === "pass" && findingStatus(rep, "F1", "pass"));
}
b = shortageBrief("Medium"); b.findings[0].numbers = []; b.findings[0].part_number = "FX-MLC-1007"; m = goodMemo(); m.mitigations = [];
rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
check("Medium part without an urgent engine exception does not require mitigation", rep.verdict === "pass" && status(rep, "finding_mitigated").length === 0);

console.log("Engine exception controls urgency and category:");
b = shortageBrief(); b.findings[0].category = "data";
m = goodMemo(); m.mitigations[0].action = "fix_data";
rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
check("High declared data cannot fix_data an engine shortage", rep.verdict === "fail" && findingStatus(rep, "F1", "fail"));
for (const [id, type, value] of [["shortage:FX-POW-1784", "Shortage inside lead time", 1130368], ["ev:EV-006", "Supplier allocation", 47694]]) {
  b = shortageBrief("Medium");
  b.findings[0].numbers = [{ metric: "exception_type", part_number: POW.part_number, id, value: type }, { metric: "exception_value_usd", part_number: POW.part_number, id, value }];
  m = goodMemo(); m.mitigations = [];
  rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
  check(`Medium declaration cannot downgrade engine urgency for ${id}`, rep.verdict === "fail" && findingStatus(rep, "F1", "fail"));
}
for (const severity of ["Critical", "High"]) for (const variant of ["none", "type only", "value only", "missing id", "unknown id", "different ids", "different part", "whatif"]) {
  b = shortageBrief(severity);
  const f = b.findings[0];
  if (variant === "none") f.numbers = [];
  if (variant === "type only") f.numbers = [f.numbers[1]];
  if (variant === "value only") f.numbers = [f.numbers[2]];
  if (variant === "missing id") f.numbers.forEach((n) => delete n.id);
  if (variant === "unknown id") f.numbers.forEach((n) => n.id = "missing");
  if (variant === "different ids") f.numbers[2] = { ...f.numbers[2], id: "ev:EV-006", value: 47694 };
  if (variant === "different part") f.part_number = ws.result.parts.find((p) => p.part_number !== POW.part_number).part_number;
  if (variant === "whatif") f.numbers = [{ metric: "whatif_added_supply_at_risk_usd", supplier: "Distribuidor Norte", weeks: 4, value: 317452 }];
  rep = await verifyHandoffs(ctx({ riskBrief: b }));
  check(`${severity} rejects an unverifiable exception link: ${variant}`, rep.verdict === "fail");
}

console.log("Urgency cannot be hidden by omitting exception claims:");
for (const [severity, category, action, expected] of [
  ["Medium", "shortage", null, "fail"],
  ["Medium", "shortage", "fix_data", "fail"],
  ["Medium", "shortage", "expedite", "pass"],
  ["Low", "data", "fix_data", "fail"],
  ["Low", "data", "expedite", "pass"],
]) {
  b = shortageBrief(severity); b.findings[0].numbers = []; b.findings[0].category = category;
  m = goodMemo(); m.mitigations = action ? [{ ...m.mitigations[0], action }] : [];
  rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
  check(`${severity} ${category} without claims: ${action || "no mitigation"} is ${expected}`,
    rep.verdict === expected && findingStatus(rep, "F1", expected)
    && rep.mitigations[0].severity === "Critical" && rep.mitigations[0].category === "shortage");
}
for (const variant of ["different ids", "wrong type", "different part", "type only"]) {
  b = shortageBrief("Medium");
  if (variant === "different ids") b.findings[0].numbers[2] = { metric: "exception_value_usd", part_number: POW.part_number, id: "ev:EV-006", value: 47694 };
  if (variant === "wrong type") b.findings[0].numbers[1].value = "Quality hold";
  if (variant === "different part") b.findings[0].part_number = "FX-MLC-1007";
  if (variant === "type only") b.findings[0].numbers = [b.findings[0].numbers[1]];
  rep = await verifyHandoffs(ctx({ riskBrief: b }));
  check(`Medium conflicting/incomplete exception claims still fail: ${variant}`, rep.verdict === "fail" && has(rep, "finding_exception", "fail"));
}
for (const action of [null, "fix_data", "recovery_plan"]) {
  b = shortageBrief("Medium"); delete b.findings[0].part_number;
  b.findings[0].category = "data";
  b.findings[0].summary = "Supplier delay scenario.";
  b.findings[0].numbers = [{ metric: "whatif_added_supply_at_risk_usd", supplier: POW.supplier, weeks: 4, value: 317452 }];
  m = goodMemo(); m.mitigations = action ? [{ finding_id: "F1", action, owner: "Planner", note: "Confirm supplier recovery." }] : [];
  rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
  const expected = action === "recovery_plan" ? "pass" : "fail";
  check(`Medium supplier what-if with urgent engine exceptions: ${action || "no mitigation"} is ${expected}`,
    rep.verdict === expected && findingStatus(rep, "F1", expected));
}

const quietNortePart = "FX-MLC-1007";
const quietNorteExceptions = await engine("flag_exceptions", { part_numbers: [quietNortePart], severity: ["Critical", "High"], limit: 50 });
check("same-supplier part fixture has no urgent exceptions", quietNorteExceptions.matched === 0);
b = shortageBrief("Medium");
b.findings[0].part_number = quietNortePart;
b.findings[0].summary = "Supplier delay scenario.";
b.findings[0].numbers = [{ metric: "whatif_added_supply_at_risk_usd", supplier: "Distribuidor Norte", weeks: 4, value: 317452 }];
m = goodMemo(); m.mitigations = [];
rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
check("quiet part cannot hide urgent exceptions of its what-if supplier", rep.verdict === "fail"
  && has(rep, "finding_entity", "pass") && !has(rep, "finding_entity", "fail")
  && findingStatus(rep, "F1", "fail") && rep.mitigations[0].required);

console.log("What-if claims must agree with the finding entity:");
const quietPart = "FX-MLC-1028";
const quietExceptions = await engine("flag_exceptions", { part_numbers: [quietPart], severity: ["Critical", "High"], limit: 50 });
check("cross-supplier part fixture has no urgent exceptions", quietExceptions.matched === 0);
for (const severity of ["Medium", "Low"]) for (const variant of ["part", "supplier", "multiple suppliers", "missing supplier"]) {
  b = shortageBrief(severity);
  const f = b.findings[0];
  delete f.part_number; delete f.supplier;
  f.summary = "Supplier delay scenario.";
  f.numbers = [{ metric: "whatif_added_supply_at_risk_usd", supplier: "Distribuidor Norte", weeks: 4, value: 317452 }];
  if (variant === "part") f.part_number = quietPart;
  if (variant === "supplier") f.supplier = "Safe Supplier";
  if (variant === "multiple suppliers") {
    const scenario = await engine("supplier_delay_whatif", { supplier: "Distribuidor Pacífico", weeks: 4 });
    f.numbers.push({ metric: "whatif_new_expedites", supplier: "Distribuidor Pacífico", weeks: 4, value: scenario.new_expedites });
  }
  if (variant === "missing supplier") f.numbers.push({ metric: "whatif_new_expedites", weeks: 4, value: 0 });
  m = goodMemo(); m.mitigations = [];
  rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
  check(`${severity} what-if entity inconsistency fails: ${variant}`, rep.verdict === "fail"
    && rep.checks.some((c) => c.id === "finding_entity" && c.finding_id === "F1" && c.status === "fail"));
}
for (const action of [null, "expedite"]) {
  b = shortageBrief("Medium");
  b.findings[0].summary = "Supplier delay scenario.";
  b.findings[0].numbers.push({ metric: "whatif_added_supply_at_risk_usd", supplier: "Distribuidor Norte", weeks: 4, value: 317452 });
  m = goodMemo(); if (!action) m.mitigations = [];
  rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m }));
  const expected = action ? "pass" : "fail";
  check(`matching part/supplier/what-if preserves ${action || "no mitigation"} behavior`,
    rep.verdict === expected && findingStatus(rep, "F1", expected) && !has(rep, "finding_entity", "fail"));
}

console.log("Supplier references keep the supplier identity when display names omit metadata:");
for (const [name, valid] of [["Distribuidor Norte", true], ["Distribuidor Norte (hub Monterrey, contrato 2027)", true], ["Distribuidor Norte Express", false], ["Distribuidor Sur", false], ["FX-POW-1784", false]]) {
  const risk = goodBrief();
  risk.findings = [{ id: "F5", severity: "Medium", category: "supplier_delay", supplier: POW.supplier,
    summary: `If ${name} ships {{finding:F5#0.weeks}} weeks late: added supply at risk {{finding:F5#0}}.`,
    numbers: [{ metric: "whatif_added_supply_at_risk_usd", supplier: POW.supplier, weeks: 4, value: 317452 }],
    evidence: [], evidence_status: "none_found" }];
  risk.evidence_gaps = ["No document covers this scenario."];
  const report = await verifyHandoffs(ctx({ riskBrief: risk }));
  const refs = report.refs["finding:F5"];
  check(`supplier reference for ${name} is ${valid ? "verified" : "rejected"}`,
    refs?.length === 2 && refs.every((r) => r.ok === valid));
}

console.log("Verdict: deterministic checks cannot be overruled by a model:");
check("deterministic fail + model approve = fail", combineVerdict("fail", "approve").verdict === "fail");
check("deterministic pass + model reject = fail (a model may tighten)", combineVerdict("pass", "reject").verdict === "fail");
check("deterministic pass + model revise = pass_with_warnings", combineVerdict("pass", "revise").verdict === "pass_with_warnings");
check("pass + approve = pass; no model review keeps the deterministic verdict", combineVerdict("pass", "approve").verdict === "pass" && combineVerdict("pass_with_warnings", null).verdict === "pass_with_warnings");

// A separate synthetic CSV fixture exercises a real what-if with no urgent exceptions.
await engine("load_dataset", { source: "csv", parts_csv: "part_number,supplier,unit_cost_usd,lead_time_weeks,moq,current_program,on_hand_qty,w01,w02,w03,w04\nTEST-SAFE,Safe Supplier,1,1,1,MRP,100,10,10,10,10", forecast_csv: "part_number,open_po_qty,open_po_due_week,f01,f02,f03,f04,f05,f06,f07,f08,f09,f10,f11,f12,f13\nTEST-SAFE,100,2,5,5,5,5,5,5,5,5,5,5,5,5,5" });
engineCache.clear();
const safeExceptions = await engine("flag_exceptions", { supplier: "Safe Supplier", severity: ["Critical", "High"], limit: 50 });
const safeWhatif = await engine("supplier_delay_whatif", { supplier: "Safe Supplier", weeks: 1 });
check("safe supplier fixture has a real what-if and no urgent engine exceptions", safeWhatif.ran && safeExceptions.matched === 0);
b = { findings: [{ id: "SAFE", severity: "Medium", category: "supplier_delay", supplier: "Safe Supplier", summary: "Supplier delay scenario.",
  numbers: [{ metric: "whatif_added_supply_at_risk_usd", supplier: "Safe Supplier", weeks: 1, value: safeWhatif.added_supply_at_risk_usd }], evidence: [], evidence_status: "none_found" }] };
m = { headline: "Review scenario.", decisions: [], mitigations: [], numbers: [] };
rep = await verifyHandoffs(ctx({ riskBrief: b, memo: m, retrievalConflicts: [] }));
check("Medium supplier what-if without urgent engine exceptions requires no mitigation",
  !rep.mitigations[0].required && status(rep, "finding_mitigated").length === 0 && rep.numbers.mismatched === 0);

await mcp.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll crew verification checks passed");
process.exit(failures ? 1 : 0);
