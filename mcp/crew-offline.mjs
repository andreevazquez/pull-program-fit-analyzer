// Offline roles: a fixed playbook that fills the same handoff schemas as the model roles, using the same MCP tools and
// the same local retrieval (so the trace and the audit are identical in shape). No model, no key, fully reproducible.
// Choices a model would make are rules here: cite only retrieved, unflagged fragments; acknowledge conflicts; no agreement
// evidence means hold, not move; every risk finding gets its own mitigation (a program move is not one); an explicit part
// list is decided in full; no figure is typed into text: each one is a {{...}} reference to a structured claim, a cited
// document claim or the engine's own text, which the audit resolves and the report prints with its source.
import { tv } from "../js/i18n.js?v=108";
import { REPORT_TEXT } from "./crew-text.mjs";
import { supplierSlug, categoryOf } from "./crew-verify.mjs";

const firstSentence = (s) => String(s).split(/\n/)[0].split(/(?<=\.)\s/)[0].slice(0, 200);
const shortName = (s) => String(s || "").replace(/\s*\(.*\)\s*$/, "").trim();
const usable = (h) => h && !h.injection_suspected;

export async function offlineRisk(ctx, task, lang) {
  const t = REPORT_TEXT[lang] || REPORT_TEXT.en, role = "supply_risk";
  const scope = task.parts?.length ? { part_numbers: task.parts.slice(0, 25) } : task.supplier ? { supplier: task.supplier } : {};
  const exc = (await ctx.callEngine(role, "flag_exceptions", { severity: ["Critical", "High"], limit: 4, ...scope })).parsed;
  const wi = task.supplier ? (await ctx.callEngine(role, "supplier_delay_whatif", { supplier: task.supplier, weeks: 4 })).parsed : null;
  const playbook = ctx.doSearch(role, "shortage inside lead time expedite playbook").hits.find((h) => usable(h) && h.type === "playbook");
  const conflicts = ctx.doSearch(role, "VMI lead time threshold for AY parts");
  const gaps = [], findings = [];
  for (const x of exc.items) {
    const id = `F${findings.length + 1}`;
    const shortage = /shortage|lead-time/i.test(x.type);
    const ev = shortage && playbook ? [{ fragment: playbook.fragment, quote: firstSentence(playbook.text) }] : [];
    if (!ev.length) gaps.push(t.off_gap(x.type));
    findings.push({
      // the engine's detail text is shown through a reference to the exception claim, not copied: its figures are the engine's.
      // An exception with no part has no claim the audit can re-read, so its figures are left out of the text.
      id, severity: x.severity, category: categoryOf(x.type) || "other", summary: x.part_number ? `${tv("exc.t", x.type)}: {{detail:${id}}}` : `${tv("exc.t", x.type)} (${shortName(x.supplier)})`,
      ...(x.part_number ? { part_number: x.part_number } : {}), ...(x.supplier ? { supplier: x.supplier } : {}),
      // the exception's type ties the summary's figures to the engine's own detail text; its value is stated separately
      numbers: x.part_number ? [{ metric: "exception_type", part_number: x.part_number, id: x.id, value: x.type.slice(0, 40) },
        ...(x.value_usd != null ? [{ metric: "exception_value_usd", part_number: x.part_number, id: x.id, value: x.value_usd }] : [])] : [],
      evidence: ev, evidence_status: ev.length ? "cited" : "none_found",
    });
  }
  if (wi?.ran) {
    const id = `F${findings.length + 1}`;
    findings.push({
      // A supplier-wide scenario has no verified part-level exception link, even when it adds expedites.
      id, severity: "Medium", category: "supplier_delay", supplier: wi.supplier,
      summary: t.off_f_whatif(shortName(wi.supplier), `{{finding:${id}#0.weeks}}`, `{{finding:${id}#1}}`, `{{finding:${id}#0}}`),
      numbers: [{ metric: "whatif_added_supply_at_risk_usd", supplier: wi.supplier, weeks: wi.weeks_late, value: wi.added_supply_at_risk_usd },
        { metric: "whatif_new_expedites", supplier: wi.supplier, weeks: wi.weeks_late, value: wi.new_expedites }],
      evidence: playbook ? [{ fragment: playbook.fragment }] : [], evidence_status: playbook ? "cited" : "none_found",
    });
  }
  return {
    scope: (task.parts?.length ? task.parts.join(", ") : task.supplier || "portfolio").slice(0, 190), findings,
    evidence_gaps: [...new Set(gaps)].slice(0, 10), conflicts_acknowledged: ackConflicts(conflicts, t),
  };
}

function ackConflicts(r, t) {
  return r.conflicts.map((c) => {
    const ok = c.values.filter((v) => v.status === "approved"), other = c.values.filter((v) => v.status !== "approved");
    const ref = (v) => `{{doc:${v.fragment}|${c.key}}}`;
    const note = ok.length === 1 && other.length ? t.off_conflict(c.key, ok[0].source, ref(ok[0]), other[0].source, ref(other[0])) : t.off_conflict_open(c.key);
    return { key: c.key, note };
  });
}

export async function offlinePlanning(ctx, task, brief, lang) {
  const t = REPORT_TEXT[lang] || REPORT_TEXT.en, role = "planning";
  const policy = ctx.doSearch(role, "VMI eligibility lead time AY agreement").hits.find((h) => usable(h) && h.type === "policy" && h.status === "approved");
  const conflicts = ctx.doSearch(role, "VMI lead time threshold for AY parts");
  const onboarding = ctx.doSearch(role, "supplier without VMI agreement stays a proposal").hits.find((h) => usable(h) && h.type === "playbook");

  // an explicit part list is decided in full (the CLI caps it at 25); a supplier or portfolio scope takes the largest
  // program changes and the audit reports the coverage
  let parts, notFound = [];
  if (task.parts?.length) {
    const r = (await ctx.callEngine(role, "classify_part", { part_numbers: task.parts.slice(0, 25) })).parsed;
    parts = r.parts; notFound = r.not_found;
  } else {
    parts = (await ctx.callEngine(role, "find_parts", { ...(task.supplier ? { supplier: task.supplier } : {}), program_change_only: true, limit: 3 })).parsed.parts;
  }

  const agreementCache = new Map();
  const agreementFor = (supplier) => {
    const key = shortName(supplier);
    if (!agreementCache.has(key)) {
      const hit = ctx.doSearch(role, `${key} VMI agreement`).hits.find((h) => usable(h) && h.type === "supplier"
        && h.claims.some((c) => c.key === `${supplierSlug(supplier)}_vmi_agreement` && c.value.toLowerCase() === "yes"));
      agreementCache.set(key, hit || null);
    }
    return agreementCache.get(key);
  };

  const decisions = [];
  for (const p of parts) {
    const claim = (metric, value) => ({ metric, part_number: p.part_number, value });
    const ref = (nums, metric) => `{{decision:${p.part_number}#${nums.findIndex((n) => n.metric === metric)}}}`;
    const base = { part_number: p.part_number, from_program: p.current_program, evidence: [], evidence_status: "none_found" };
    if (!p.recommended_program) {
      decisions.push({ ...base, action: "fix_data", rationale: t.off_fix(p.part_number, `{{issues:${p.part_number}}}`), numbers: [], approver: t.r_planner });
    } else if (!p.change) {
      decisions.push({ ...base, action: "stay", to_program: p.recommended_program, rationale: t.off_stay(p.part_number, p.current_program), numbers: [claim("recommended_program", p.recommended_program)], approver: t.r_manager });
    } else if (p.recommended_program === "VMI") {
      const e = (await ctx.callEngine(role, "explain_recommendation", { part_number: p.part_number })).parsed;
      const ag = agreementFor(p.supplier);
      const nums = [claim("recommended_program", "VMI"), claim("dos_target", p.dos_target), claim("excess_usd", p.excess_usd), claim("target_qty", e.target.qty)];
      if (ag && policy) {
        decisions.push({ ...base, action: "move_program", to_program: "VMI", rationale: t.off_move(p.part_number, "VMI", ref(nums, "dos_target"), ref(nums, "excess_usd")), numbers: nums,
          evidence: [{ fragment: policy.fragment }, { fragment: ag.fragment }], evidence_status: "cited", approver: t.r_manager });
      } else {
        decisions.push({ ...base, action: "hold", to_program: "VMI", rationale: t.off_hold(p.part_number, "VMI").slice(0, 490), numbers: nums,
          evidence: onboarding ? [{ fragment: onboarding.fragment }] : [], evidence_status: onboarding ? "cited" : "none_found", approver: t.r_manager });
      }
    } else {
      const nums = [claim("recommended_program", p.recommended_program), claim("dos_target", p.dos_target), claim("excess_usd", p.excess_usd)];
      decisions.push({ ...base, action: "move_program", to_program: p.recommended_program, rationale: t.off_move(p.part_number, p.recommended_program, ref(nums, "dos_target"), ref(nums, "excess_usd")),
        numbers: nums, approver: t.r_manager });
    }
  }
  // every finding gets its own mitigation, matched to the kind of risk; a program decision on the same part is not one
  const ACTION = { shortage: "expedite", lead_time: "reschedule_orders", eol: "last_time_buy", supplier_delay: "recovery_plan", data: "fix_data", forecast: "reschedule_orders" };
  const mitigations = brief.findings.map((f) => {
    const action = ACTION[f.category] || "escalate";
    const who = f.part_number || shortName(f.supplier || task.supplier);
    return { finding_id: f.id, action, ...(f.part_number ? { part_number: f.part_number } : {}), owner: ["expedite", "reschedule_orders"].includes(action) ? t.r_planner : t.r_manager, note: t.off_mit[action](who).slice(0, 390) };
  });
  const questions = notFound.length ? [t.off_q_missing(notFound.join(", ")).slice(0, 290)] : [];
  const count = (a) => decisions.filter((d) => d.action === a).length;
  return {
    headline: t.off_head("{{memo#0}}", "{{memo#1}}", "{{memo#2}}", task.parts?.length ? (lang === "es" ? "partes solicitadas" : "requested parts") : task.supplier ? shortName(task.supplier) : (lang === "es" ? "alcance de cartera" : "portfolio scope"), Boolean((task.parts?.length && !notFound.length && decisions.length >= parts.length) || (!task.parts?.length && parts.length < 3))),
    numbers: [{ metric: "memo_count", id: "move_program", value: count("move_program") }, { metric: "memo_count", id: "hold", value: count("hold") }, { metric: "memo_count", id: "mitigations", value: mitigations.length }],
    decisions, mitigations: mitigations.slice(0, 12), conflicts_acknowledged: ackConflicts(conflicts, t), open_questions: questions,
  };
}
