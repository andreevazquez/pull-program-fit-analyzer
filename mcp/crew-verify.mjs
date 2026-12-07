// Deterministic audit: no model involved. Re-reads each structured number a role claimed from the engine (over MCP),
// looks for lexical candidates for numeric tokens in the prose fields checked below, checks that cited fragments
// exist and say what is quoted, that conflicting evidence was acknowledged,
// that each Critical/High finding has a compatible mitigation, that an explicit scope was fully covered, that nothing
// outside the read-only allowlist was attempted, and that the data is synthetic. A model's review can only tighten the
// verdict this produces, never loosen it.
//
// What this does NOT prove: that a sentence means what a person would take it to mean. The prose checks are lexical
// (number tokens, unit words, a small EN/ES label vocabulary). Even a lexical match does not establish the metric,
// entity, unit and period asserted by the sentence: detected numeric prose fails closed as unverified. Structured
// claims are still checked independently. This is not a complete natural-language number parser; spelled-out numbers
// and numbers inside identifiers (FX-POW-1784, F1, v3, #1) are not checked.
import { injectionSignals } from "./retrieval.mjs";

const PART_METRICS = {
  annual_spend_usd: { tool: "classify_part", tol: 1 }, dos_now: { tool: "classify_part", tol: 0.05 }, dos_target: { tool: "classify_part", tol: 0.05 },
  excess_usd: { tool: "classify_part", tol: 1 }, lead_time_weeks: { tool: "classify_part", tol: 0 }, unit_cost_usd: { tool: "classify_part", tol: 0.0001 },
  recommended_program: { tool: "classify_part" }, current_program: { tool: "classify_part" }, class: { tool: "classify_part" },
  target_qty: { tool: "explain_recommendation", tol: 0 },
};
const PORTFOLIO = {
  annual_spend_usd: (s) => s.annual_spend_usd, inventory_now_usd: (s) => s.inventory_now_usd, inventory_target_usd: (s) => s.inventory_target_usd,
  program_changes: (s) => s.program_changes, excess_gross_usd: (s) => s.value_by_type_never_add.excess_gross_usd.value,
  consignment_transfer_usd: (s) => s.value_by_type_never_add.consignment_transfer_usd.value,
  net_working_capital_usd: (s) => s.value_by_type_never_add.net_working_capital_usd.value,
};
const WHATIF = { whatif_added_supply_at_risk_usd: "added_supply_at_risk_usd", whatif_new_expedites: "new_expedites" };
const MEMO_COUNTS = new Set(["move_program", "stay", "hold", "fix_data", "expedite", "mitigations"]);

// What a verified claim may be called in prose: unit, label families (null = engine text, not checked), and period.
const META = {
  annual_spend_usd: { unit: "usd", fam: ["spend"], period: "per_year" }, dos_now: { unit: "days", fam: ["dos"] }, dos_target: { unit: "days", fam: ["dos", "target"] },
  excess_usd: { unit: "usd", fam: ["excess"], period: "one_time" }, lead_time_weeks: { unit: "weeks", fam: ["lead_time"] }, unit_cost_usd: { unit: "usd", fam: ["unit_cost"], period: "unit" },
  target_qty: { unit: "units", fam: ["inventory", "target"] }, inventory_now_usd: { unit: "usd", fam: ["inventory"], period: "balance" },
  inventory_target_usd: { unit: "usd", fam: ["inventory", "target"], period: "balance" }, program_changes: { unit: "count", fam: ["program_changes"] },
  excess_gross_usd: { unit: "usd", fam: ["excess"], period: "one_time" }, consignment_transfer_usd: { unit: "usd", fam: ["consignment"], period: "one_time" },
  net_working_capital_usd: { unit: "usd", fam: ["working_capital"], period: "one_time" },
  whatif_added_supply_at_risk_usd: { unit: "usd", fam: ["at_risk"], period: "scenario" }, whatif_new_expedites: { unit: "count", fam: [] },
  exception_value_usd: { unit: "usd", fam: null, period: "one_time" }, memo_count: { unit: "count", fam: ["program_changes"] },
};
// Label vocabulary (EN/ES). A clause that names one of these must be about a number bound to a metric of that family.
const FAMILY = {
  excess: /\bexcess|\bexces[oa]s?\b|excedente/i, inventory: /inventor|on[- ]hand|existencias?/i, spend: /\bspend|\bgasto/i, consignment: /consign/i,
  working_capital: /working capital|capital de trabajo/i, at_risk: /at risk|en riesgo|exposure|exposici[oó]n/i, lead_time: /lead[- ]?times?/i,
  dos: /days? of supply|\bDOS\b|d[ií]as de (inventario|suministro|cobertura)/i, unit_cost: /unit (cost|price)|costo unitario|precio unitario/i,
  program_changes: /program changes?|cambios? de programa/i,
};
const SAVINGS = /\bsav(e|es|ed|ing|ings)\b|\bahorr/i;
const NEGATED = /\b(not|never|no|nor|ni|nunca)\s+(\S+\s+){0,2}?(a\s+)?(sav\w*|recurring|annual\w*|ahorr\w*|recurrentes?|anual\w*)/gi;
// The period a text states, by period. A figure may carry a period only if every period named is exactly the claim's.
const PERIOD_WORDS = {
  per_year: /\bper\s+(year|annum)\b|\ba\s+year\b|\/\s?(yr|year)\b|\bannual(ly|ized)?\b|\byearly\b|\b(al|por)\s+año\b|\banual(es|izad[oa])?\b/i,
  per_quarter: /\bper\s+quarter\b|\ba\s+quarter\b|\/\s?(qtr|quarter)\b|\bquarterly\b|\b(al|por)\s+trimestre\b|\btrimestral(es)?\b/i,
  per_month: /\bper\s+month\b|\ba\s+month\b|\/\s?(mo|month)\b|\bmonthly\b|\b(al|por)\s+mes\b|\bmensual(es)?\b/i,
  per_week: /\bper\s+week\b|\ba\s+week\b|\/\s?(wk|week)\b|\bweekly\b|\b(a\s+la|por)\s+semana\b|\bsemanal(es)?\b/i,
};
const GENERIC_RECURRING = /\brecurring\b|\brecurrentes?\b/i;
/** null when the text states no period; otherwise true only if each named period is exactly `period`. */
const periodMatches = (text, period) => {
  const t = text.replace(NEGATED, " ");
  const named = Object.keys(PERIOD_WORDS).filter((k) => PERIOD_WORDS[k].test(t));
  if (!named.length && !GENERIC_RECURRING.test(t)) return null;
  if (!named.length) return Object.hasOwn(PERIOD_WORDS, period ?? ""); // "recurring" alone: the claim must be a recurring amount
  return named.every((k) => k === period);
};
const UNIT_AFTER = [["pct", /^\s?%/], ["usd", /^\s*(usd|dollars?|d[oó]lares)\b/i], ["weeks", /^\s*-?\s*(weeks?|wks?|semanas?)\b/i], ["days", /^\s*-?\s*(days?|d[ií]as?)\b/i],
  ["months", /^\s*-?\s*(months?|meses|mes)\b/i], ["units", /^\s*(units?|unidades|pcs|pieces|piezas)\b/i], ["count", /^\s*(parts?|partes|part numbers?)\b/i],
  ["count", /^\s*(new\s+|more\s+)?(expedites?|expeditados?|suppliers?|proveedores?|findings?|hallazgos?|decisions?|decisiones?|program changes?|cambios?|exceptions?|excepciones?)\b/i]];
const UNIT_BEFORE = [["weeks", /\b(week|semana)\s*$/i], ["days", /\b(day|d[ií]a)\s*$/i]];
const UNIT_OK = { none: null, usd: ["usd"], weeks: ["weeks"], days: ["days"], units: ["units"], count: ["count"], pct: ["pct"], months: ["months"], date: ["date"] };

/** Supplier name -> the key prefix its claims use in the corpus: "Distribuidor Pacífico (VMI-capable)" -> "distribuidor_pacifico". */
export const supplierSlug = (name) => String(name ?? "").replace(/\s*\(.*\)\s*$/, "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const shortSupplier = (n) => String(n ?? "").replace(/\s*\(.*\)\s*$/, "");
const norm = (s) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const same = (a, b, tol = 0) => (typeof b === "number" ? Number.isFinite(Number(a)) && Math.abs(Number(a) - b) <= tol : norm(a) === norm(b));

/** "$2.27M" -> { value: 2270000, tol: 5000 }: a figure is as precise as it is written. */
export function parseMoney(text) {
  const m = String(text).replace(/,/g, "").match(/^(?:US)?\$\s?(\d+(?:\.(\d+))?)\s?([kKmMbB])?$/);
  if (!m) return null;
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[3] || "").toLowerCase()] || 1;
  return { value: Number(m[1]) * mult, tol: 0.5 * Math.pow(10, -(m[2]?.length || 0)) * mult + 0.5 };
}

/** Every number written in a text, with the unit the words around it give it. Dates are kept as strings. */
export function numberTokens(text) {
  let s = String(text ?? "");
  const out = [];
  s = s.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (m, i) => { out.push({ raw: m, kind: "date", value: m, unit: "date", start: i }); return " ".repeat(m.length); });
  s = s.replace(/(?:US)?\$\s?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s?[kKmMbB](?![\p{L}]))?/gu, (m, i) => {
    const p = parseMoney(m.replace(/\s+(?=[kKmMbB]$)/, "")); if (p) out.push({ raw: m.trim(), kind: "num", value: p.value, tol: p.tol, unit: "usd", start: i });
    return " ".repeat(m.length);
  });
  for (const m of s.matchAll(/(?<![\p{L}\p{N}_#/$.,])(?<!\p{L}[\p{L}\p{N}]*-)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/gu)) {
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 40), before = s.slice(Math.max(0, m.index - 12), m.index);
    // digits glued to letters that are not a unit ("5th", "x2b") are treated as an identifier and not checked; "2.6M" is an amount
    const km = after.match(/^([kKmMbB])(?![\p{L}])/u);
    if (/^[\p{L}\p{N}]/u.test(after) && !km && !UNIT_AFTER.some(([, re]) => re.test(after))) continue;
    const unit = km ? "none" : UNIT_AFTER.find(([, re]) => re.test(after))?.[0] || UNIT_BEFORE.find(([, re]) => re.test(before))?.[0] || "none";
    const mult = km ? { k: 1e3, m: 1e6, b: 1e9 }[km[1].toLowerCase()] : 1;
    const value = Number(m[1].replace(/,/g, "") + (m[2] ? `.${m[2]}` : "")) * mult;
    out.push({ raw: m[0] + (km ? km[1] : unit === "pct" ? "%" : ""), kind: "num", value, tol: (0.5 * Math.pow(10, -(m[2]?.length || 0))) * mult, unit, start: m.index });
  }
  return out.sort((a, b) => a.start - b.start);
}

const sentences = (t) => { const out = []; let i = 0; for (const m of String(t).matchAll(/(?<=[.;!?])\s+|\n+/g)) { out.push({ start: i, text: t.slice(i, m.index) }); i = m.index + m[0].length; } out.push({ start: i, text: String(t).slice(i) }); return out; };
const clauses = (t) => { const out = []; let i = 0; for (const m of String(t).matchAll(/,\s+|:\s+|\s+[–—]\s+|\(|\)|(?<=[.;!?])\s+|\n+/g)) { out.push({ start: i, text: t.slice(i, m.index) }); i = m.index + m[0].length; } out.push({ start: i, text: String(t).slice(i) }); return out; };
const around = (parts, pos) => parts.filter((p) => p.start <= pos).at(-1)?.text ?? "";
// "días de inventario" is the DOS label: its word "inventario" must not also count as the inventory-value label.
const familiesIn = (t) => Object.keys(FAMILY).filter((k) => FAMILY[k].test(k === "inventory" ? t.replace(FAMILY.dos, " ") : t));

export function combineVerdict(deterministic, modelRecommendation) {
  const rank = { pass: 0, pass_with_warnings: 1, fail: 2 };
  const fromModel = { approve: "pass", revise: "pass_with_warnings", reject: "fail" }[modelRecommendation] ?? "pass";
  const verdict = rank[fromModel] > rank[deterministic] ? fromModel : deterministic;
  return { verdict, deterministic, model: modelRecommendation ?? null, model_can_only_tighten: true };
}
const verdictOf = (checks) => (checks.some((c) => c.status === "fail") ? "fail" : checks.some((c) => c.status === "warn") ? "pass_with_warnings" : "pass");

/* ---------- engine exception types -> risk category -> mitigations that address it ---------- */
const TYPE_CATEGORY = {
  "Shortage inside lead time": "shortage", "Below safety stock": "shortage", "Shipment delay": "shortage", "Supplier allocation": "shortage",
  "Lead-time increase": "lead_time", "Place PO": "lead_time", "End of life (EOL)": "eol", "Product change (PCN)": "eol",
  "Quality hold": "quality", "Freshness claim": "quality", "Aged lot": "quality", "Forecast swing": "forecast",
  "Tariff or origin change": "commercial", "Price increase": "commercial", "VMI without agreement": "commercial", "Supplier OTD below target": "commercial",
};
export const MITIGATES = {
  shortage: ["expedite", "escalate"], lead_time: ["reschedule_orders", "expedite", "escalate"], eol: ["last_time_buy", "escalate"],
  supplier_delay: ["recovery_plan", "escalate", "expedite"], quality: ["escalate", "expedite"], commercial: ["escalate", "recovery_plan"],
  forecast: ["reschedule_orders", "escalate"], data: ["fix_data", "escalate"], other: ["expedite", "reschedule_orders", "last_time_buy", "recovery_plan", "escalate", "fix_data"],
};
export const categoryOf = (type) => TYPE_CATEGORY[type] || null;

/**
 * @param task  the scope the crew was given ({ parts } | { supplier } | { all }): used for the coverage check
 */
export async function verifyHandoffs({ riskBrief, memo, engine, index, retrieved, retrievalConflicts = [], toolLog = [], blocked = [], readOnlyTools, task = null }) {
  const checks = [], numbers = { checked: 0, matched: 0, mismatched: 0, unverifiable: 0, prose_checked: 0, prose_bound: 0, prose_unbound: 0 };
  const add = (id, status, detail, extra = {}) => checks.push({ id, status, detail, ...extra });
  const cache = new Map();
  const call = async (tool, args) => { const k = tool + JSON.stringify(args); if (!cache.has(k)) cache.set(k, engine(tool, args)); return cache.get(k); };
  const tracked = call;
  const findings = riskBrief.findings || [], decisions = memo.decisions || [], mitigations = memo.mitigations || [];

  const summary = await tracked("portfolio_summary", {});
  add("synthetic_only", summary.synthetic_data === true ? "pass" : "fail", summary.synthetic_data === true ? `Dataset "${summary.dataset}" is the bundled synthetic sample.` : `Dataset "${summary.dataset}" is not marked synthetic; nothing should have been sent to a model.`);

  const items = [
    ...findings.map((f) => ({ key: `finding:${f.id}`, role: "risk", where: `finding ${f.id}`, numbers: f.numbers, evidence: f.evidence, text: f.summary, f })),
    ...decisions.map((d, i) => ({ key: `decision:${i}`, role: "planning", where: `decision ${d.part_number}`, numbers: d.numbers, evidence: d.evidence, text: d.rationale, d })),
    { key: "memo", role: "planning", where: "memo", numbers: memo.numbers || [], evidence: [], text: "" },
  ];

  // 1. parts exist; move_program matches the engine
  const requested = task?.parts?.length ? task.parts : [];
  const partNames = [...new Set([...items.flatMap((i) => i.numbers.map((n) => n.part_number)), ...decisions.map((d) => d.part_number), ...findings.map((f) => f.part_number), ...mitigations.map((m) => m.part_number), ...requested].filter(Boolean))];
  const known = new Map();
  for (let i = 0; i < partNames.length; i += 25) {
    const r = await tracked("classify_part", { part_numbers: partNames.slice(i, i + 25) });
    r.parts.forEach((p) => known.set(p.part_number, p));
  }
  const handedOver = new Set([...items.flatMap((i) => i.numbers.map((n) => n.part_number)), ...decisions.map((d) => d.part_number), ...findings.map((f) => f.part_number), ...mitigations.map((m) => m.part_number)].filter(Boolean));
  for (const pn of handedOver) add("part_exists", known.has(pn) ? "pass" : "fail", known.has(pn) ? `${pn} exists in the engine's data.` : `${pn} is not in the engine's data: the role invented or mistyped a part.`, { part_number: pn });
  for (const d of decisions) {
    const p = known.get(d.part_number); if (!p || d.action !== "move_program") continue;
    const ok = !!p.recommended_program && d.to_program === p.recommended_program;
    add("program_matches_engine", ok ? "pass" : "fail", ok ? `${d.part_number}: ${d.to_program} is the engine's recommendation.`
      : p.recommended_program ? `${d.part_number}: the decision moves it to ${d.to_program ?? "(none)"}, the engine recommends ${p.recommended_program}. Classification belongs to the engine.`
        : `${d.part_number}: blocked by data (${(p.data_issues || []).join("; ")}); the engine gives no program, so there is nothing to move to.`, { part_number: d.part_number });
  }

  // 2. structured numbers, each re-read from the engine. Verified ones become the only things prose may cite.
  const bindings = new Map(items.map((it) => [it.key, []]));
  const bind = (it, b) => bindings.get(it.key).push({ ...b, owner: it.key });
  const verified = new Map(); // "<item key>#<claim index>" -> the engine's value with its metric, entity, unit and period
  for (const it of items) for (const [idx, n] of it.numbers.entries()) {
    numbers.checked++;
    const where = `${it.where}: ${n.metric}`;
    let expected, call_, tol = 0, supported = true, exc = null, period = null, engineWeeks = null, weekMismatch = false; // weeks count only where the engine call used them
    try {
      if (n.part_number && PART_METRICS[n.metric]) {
        const spec = PART_METRICS[n.metric];
        if (!known.has(n.part_number)) { numbers.mismatched++; add("number", "fail", `${where}: part ${n.part_number} is unknown.`); continue; }
        tol = spec.tol ?? 0;
        if (spec.tool === "explain_recommendation") { const e = await tracked("explain_recommendation", { part_number: n.part_number }); expected = e.target?.qty; call_ = { tool: spec.tool, args: { part_number: n.part_number } }; }
        else { expected = known.get(n.part_number)[n.metric]; call_ = { tool: "classify_part", args: { part_numbers: [n.part_number] } }; }
      } else if (PORTFOLIO[n.metric] && n.supplier) {
        // the engine has no supplier-scoped version of a portfolio figure: a supplier on the claim would relabel it
        numbers.mismatched++; add("number", "fail", `${where}: a portfolio figure cannot carry a supplier (${n.supplier}); the engine has no supplier-scoped value for it.`); continue;
      } else if (!n.part_number && PORTFOLIO[n.metric]) { expected = PORTFOLIO[n.metric](summary); call_ = { tool: "portfolio_summary", args: {} }; tol = 1; }
      else if (WHATIF[n.metric] && n.supplier && n.weeks) { const w = await tracked("supplier_delay_whatif", { supplier: n.supplier, weeks: n.weeks }); expected = w.ran ? w[WHATIF[n.metric]] : undefined; call_ = { tool: "supplier_delay_whatif", args: { supplier: n.supplier, weeks: n.weeks } }; tol = 1; engineWeeks = n.weeks; }
      else if ((n.metric === "exception_value_usd" || n.metric === "exception_type") && n.id && n.part_number) {
        const x = await tracked("flag_exceptions", { part_numbers: [n.part_number], limit: 50 });
        exc = x.items.find((e) => e.id === n.id && e.part_number === n.part_number) || null;
        // Models sometimes preserve the exact type/value but construct a semantic id. Resolve only
        // an unambiguous same-part match; wrong values, wrong types, or ambiguous matches still fail closed.
        if (!exc && /^[a-z][a-z0-9_-]*:/.test(String(n.id)) && String(n.id).endsWith(`:${n.part_number}`)) {
          const matches = x.items.filter((e) => e.part_number === n.part_number
            && (n.metric === "exception_type" ? norm(e.type) === norm(n.value) : same(e.value_usd, n.value, 1)));
          if (matches.length === 1) exc = matches[0];
        }
        expected = n.metric === "exception_type" ? exc?.type : exc?.value_usd; call_ = { tool: "flag_exceptions", args: { part_numbers: [n.part_number] } }; tol = 1; engineWeeks = exc?.weeks_to_impact ?? null;
        weekMismatch = !!exc && n.weeks != null && !same(n.weeks, exc.weeks_to_impact, 0);
        if (exc && /\/\s*yr|per year/i.test(exc.value_kind || "")) period = "per_year";
      } else if (n.metric === "memo_count" && MEMO_COUNTS.has(n.id) && it.key === "memo") {
        expected = n.id === "mitigations" ? mitigations.length : decisions.filter((d) => d.action === n.id).length; call_ = { tool: "(decision memo)", args: { count: n.id } };
      } else supported = false;
    } catch (e) {
      // an engine failure is never a pass: the claim could not be checked
      numbers.mismatched++; add("number", "fail", `${where}: the engine call failed (${String(e.message).slice(0, 80)}); the claim could not be verified.`); continue;
    }
    if (!supported) { numbers.unverifiable++; add("number", "warn", `${where} cannot be verified against the engine (unknown metric or missing keys). It is not counted as verified, and prose cannot cite it.`); continue; }
    if (weekMismatch) { numbers.mismatched++; add("number", "fail", `${where}: claimed week ${n.weeks} does not match the engine's weeks_to_impact (${engineWeeks}).`, { claimed: n.weeks, expected: engineWeeks, call: call_ }); continue; }
    if (expected === undefined || expected === null) { numbers.mismatched++; add("number", "fail", `${where}: the engine has no such value (claimed ${n.value}).`, { claimed: n.value, expected: null, call: call_ }); continue; }
    const ok = same(n.value, expected, tol);
    ok ? numbers.matched++ : numbers.mismatched++;
    add("number", ok ? "pass" : "fail", ok ? `${where} = ${n.value} matches the engine.` : `${where}: claimed ${n.value}, the engine says ${expected}.`, { claimed: n.value, expected, call: call_ });
    if (!ok) continue;
    const meta = META[n.metric] || { unit: "none", fam: null };
    const base = { metric: n.metric, part_number: n.part_number ?? null,
      entity: n.part_number || n.supplier || (n.metric === "memo_count" ? "memo" : "portfolio"), supplier: n.supplier ?? null, source: `engine:${call_.tool}` };
    verified.set(`${it.key}#${idx}`, { ...base, kind: typeof expected === "number" ? "num" : "label", value: expected, unit: typeof expected === "number" ? meta.unit : "label",
      fam: meta.fam, period: period || meta.period || null, weeks: engineWeeks, exc });
    if (typeof expected === "number") bind(it, { ...base, kind: "num", value: expected, unit: meta.unit, fam: meta.fam, period: period || meta.period || null });
    if (engineWeeks) bind(it, { ...base, metric: `${n.metric}.weeks`, kind: "num", value: engineWeeks, unit: "weeks", fam: [], period: null });
    if (exc) {
      for (const tk of numberTokens(exc.detail)) bind(it, { ...base, metric: `${n.id}.detail`, source: `engine:flag_exceptions ${n.id}.detail`, kind: tk.kind, value: tk.value, unit: tk.unit, fam: null, period: null });
    }
  }

  for (const d of decisions) {
    const exceptionClaims = (d.numbers || []).filter((n) => ["exception_type", "exception_value_usd"].includes(n.metric));
    if (exceptionClaims.some((n) => !n.id)) {
      add("decision_exception", "fail", `Decision ${d.part_number}: every exception claim must include the source exception id.`, { part_number: d.part_number });
    }
    const ids = new Set(exceptionClaims.map((n) => n.id).filter(Boolean));
    for (const id of ids) {
      const pair = new Set(exceptionClaims.filter((n) => n.id === id).map((n) => n.metric));
      if (!(pair.has("exception_type") && pair.has("exception_value_usd"))) {
        add("decision_exception", "fail", `Decision ${d.part_number}: exception id ${id} must include both exception_type and exception_value_usd claims.`, { part_number: d.part_number, id });
      }
    }
  }

  // 3. citations
  const byFragment = new Map(index.fragments.map((f) => [f.id, f]));
  for (const it of items) for (const e of it.evidence) {
    const fr = byFragment.get(e.fragment);
    if (!fr) { add("citation", "fail", `${it.where}: cited fragment ${e.fragment} does not exist in the corpus.`, { fragment: e.fragment }); continue; }
    if (e.quote && !norm(fr.text).includes(norm(e.quote))) { add("citation", "fail", `${it.where}: the quote is not in ${e.fragment}.`, { fragment: e.fragment }); continue; }
    if (!retrieved[it.role]?.has(e.fragment)) { add("citation", "warn", `${it.where}: ${e.fragment} exists but this role never retrieved it.`, { fragment: e.fragment }); continue; }
    if (injectionSignals(fr.text).length) { add("citation", "warn", `${it.where}: ${e.fragment} contains instruction-like text; it is data, and it should not be relied on as policy.`, { fragment: e.fragment }); continue; }
    add("citation", "pass", `${it.where}: ${e.fragment} exists${e.quote ? " and contains the quote" : ""}.`, { fragment: e.fragment });
    // a claim a cited, unflagged document makes (`claim: key = value`) may be quoted in that item's prose
    for (const c of fr.claims) { const v = Number(c.value); if (Number.isFinite(v)) bind(it, { metric: c.key, part_number: null, source: `document:${fr.id}`, kind: "num", value: v, unit: "any", fam: null, period: null }); }
  }
  for (const d of decisions) if (d.evidence_status === "none_found" && d.action === "move_program" && ["VMI", "CRP"].includes(d.to_program))
    add("evidence_support", "warn", `${d.part_number}: a move to ${d.to_program} has no policy or supplier evidence behind it. A person should confirm the rule and the agreement.`);

  // an agreement claim only counts for the supplier it names: a VMI move needs a cited "<supplier>_vmi_agreement = yes"
  for (const d of decisions) {
    const p = known.get(d.part_number);
    if (!p || d.action !== "move_program" || d.to_program !== "VMI") continue;
    const slug = supplierSlug(p.supplier);
    const claims = d.evidence.flatMap((e) => byFragment.get(e.fragment)?.claims || []).filter((c) => c.key === `${slug}_vmi_agreement`);
    const status = claims.some((c) => c.value.toLowerCase() === "no") ? "fail" : claims.some((c) => c.value.toLowerCase() === "yes") ? "pass" : "warn";
    add("agreement_evidence", status, status === "pass" ? `${d.part_number}: a cited document records a VMI agreement for ${shortSupplier(p.supplier)}.`
      : status === "fail" ? `${d.part_number}: a cited document says ${shortSupplier(p.supplier)} has no VMI agreement, yet the decision moves the part to VMI.`
        : `${d.part_number}: no cited document records a VMI agreement for ${shortSupplier(p.supplier)}. Documents about another supplier do not count.`, { part_number: d.part_number });
  }

  // 4. conflicts: every conflict retrieval returned must be acknowledged, by either role, with a note
  const conflictKeys = new Set(retrievalConflicts.map((c) => (typeof c === "string" ? c : c.key)));
  const acks = [...(riskBrief.conflicts_acknowledged || []).map((a, ri) => ({ ...a, role: "supply_risk", ri })), ...(memo.conflicts_acknowledged || []).map((a, ri) => ({ ...a, role: "planning", ri }))];
  const acked = new Set(acks.filter((a) => a.note?.trim()).map((a) => a.key));
  for (const key of conflictKeys) add("conflict_acknowledged", acked.has(key) ? "pass" : "fail", acked.has(key) ? `Conflict on "${key}" was seen and acknowledged.` : `Retrieval returned conflicting evidence on "${key}" and neither role acknowledged it.`, { key });

  // 5. mitigations: each Critical/High finding needs its own mitigation, of a kind that addresses that risk.
  // A program decision on the same part does not count: moving a short part to VMI does not bring material in.
  const mitigationRows = [];
  const fIds = new Set(findings.map((f) => f.id));
  for (const m of mitigations) if (!fIds.has(m.finding_id)) add("mitigation_ref", "fail", `A mitigation points to finding ${m.finding_id}, which is not in the risk brief.`);
  for (const f of findings) {
    const whatifs = f.numbers.filter((n) => n.metric.startsWith("whatif_"));
    if (whatifs.length) {
      const suppliers = new Set(whatifs.map((n) => norm(shortSupplier(n.supplier))));
      const supplier = suppliers.values().next().value;
      const consistent = suppliers.size === 1 && !!supplier
        && (f.supplier == null || norm(shortSupplier(f.supplier)) === supplier)
        && (!f.part_number || norm(shortSupplier(known.get(f.part_number)?.supplier)) === supplier);
      add("finding_entity", consistent ? "pass" : "fail",
        consistent ? `Finding ${f.id}: what-if claims agree with the finding's supplier and part.`
          : `Finding ${f.id}: entity inconsistency; what-if claims require one supplier matching the declared supplier and the engine supplier of the finding part.`, { finding_id: f.id });
    }
    const claims = f.numbers.map((n, idx) => ({ n, exc: verified.get(`finding:${f.id}#${idx}`)?.exc }))
      .filter(({ n }) => ["exception_type", "exception_value_usd"].includes(n.metric));
    const exception = claims.find(({ exc }) => exc)?.exc;
    const linked = !!exception && claims.every(({ n, exc }) => exc && exc.id === exception.id
      && exc.part_number === exception.part_number && n.part_number === f.part_number)
      && ["exception_type", "exception_value_usd"].every((metric) => claims.some(({ n }) => n.metric === metric));
    // Discover urgency independently of model claims. The per-verification call cache also
    // reuses part lookups already made while checking structured exception claims.
    const supplier = f.supplier || f.numbers.find((n) => n.metric.startsWith("whatif_") && n.supplier)?.supplier;
    const scopes = [];
    if (f.part_number) scopes.push({ part_numbers: [f.part_number], limit: 50 });
    if (supplier && (!f.part_number || whatifs.length)) scopes.push({ supplier, severity: ["Critical", "High"], limit: 50 });
    const urgentExceptions = [];
    for (const scope of scopes) {
      const open = await tracked("flag_exceptions", scope);
      if (open.matched > open.returned) add("finding_exception", "fail",
        `Finding ${f.id}: engine exception results were truncated; urgency and category cannot be fully verified.`, { finding_id: f.id });
      urgentExceptions.push(...open.items.filter((e) => ["Critical", "High"].includes(e.severity)
        && (scope.part_numbers ? e.part_number === f.part_number : norm(shortSupplier(e.supplier)) === norm(shortSupplier(supplier)))));
    }
    const discovered = urgentExceptions.find((e) => e.severity === "Critical") || urgentExceptions[0];
    // Keep a valid urgent claim's specific risk; a nonurgent claim cannot hide an urgent exception.
    const effective = linked && ["Critical", "High"].includes(exception.severity) ? exception : discovered || exception;
    const engineType = f.part_number ? effective?.type : exception?.type;
    const severity = discovered?.severity === "Critical" ? "Critical" : effective?.severity ?? f.severity;
    const urgent = ["Critical", "High"].includes(severity);
    // Preserve the existing P1 link requirement for declared urgent findings, and validate
    // any supplied exception claims even when discovery alone would establish urgency.
    // A supplier-delay finding backed only by a supplier_delay_whatif is a scenario,
    // not a claim about one engine exception. It must still verify its what-if
    // numbers and carry a compatible mitigation, but it cannot provide a same-part
    // exception tuple because it has no part entity. Part-scoped or explicitly
    // exception-linked urgent findings still require the exact same-id pair.
    const whatifOnly = !f.part_number && whatifs.length > 0 && claims.length === 0;
    const needsLink = !whatifOnly && (claims.length > 0 || ["Critical", "High"].includes(f.severity));
    const engineCategory = engineType && categoryOf(engineType);
    const validLink = linked && (!(urgent || ["Critical", "High"].includes(f.severity))
      || (categoryOf(exception?.type) && ["Critical", "High", "Medium", "Low"].includes(exception.severity)));
    if (needsLink) add("finding_exception", validLink ? "pass" : "fail",
      validLink ? `Finding ${f.id}: engine exception ${exception.id} determines severity and category.`
        : `Finding ${f.id}: requires verified exception_type and exception_value_usd for the same exception id and finding part.`, { finding_id: f.id });
    if (f.part_number && discovered && !engineCategory) add("finding_exception", "fail",
      `Finding ${f.id}: urgent engine exception has no supported risk category.`, { finding_id: f.id });
    const category = engineCategory || (!f.part_number && discovered ? "supplier_delay"
      : needsLink ? null : f.numbers.some((n) => n.metric.startsWith("whatif_")) ? "supplier_delay" : f.category || "other");
    const allowed = MITIGATES[category] || MITIGATES.other;
    const mine = mitigations.filter((m) => m.finding_id === f.id);
    const good = mine.filter((m) => allowed.includes(m.action) && (!f.part_number || !m.part_number || m.part_number === f.part_number));
    const resolved = good.length > 0;
    mitigationRows.push({ finding_id: f.id, severity, category, engine_type: engineType ?? null, part_number: f.part_number ?? null, actions: mine.map((m) => m.action), resolved, required: urgent });
    if (!urgent) continue;
    const st = resolved ? "pass" : "fail";
    add("finding_mitigated", st, resolved ? `Finding ${f.id} (${severity}, ${category}) has a mitigation: ${good.map((m) => m.action).join(", ")}.`
      : mine.length ? `Finding ${f.id} (${severity}, ${category}) is UNRESOLVED: ${mine.map((m) => m.action).join(", ")} does not address a ${category} risk (needs one of: ${allowed.join(", ")}).`
        : `Finding ${f.id} (${severity}, ${category}) is UNRESOLVED: no mitigation was proposed. A program decision on the same part is not a mitigation.`, { finding_id: f.id });
  }

  // 6. coverage: an explicit part list must be decided in full; a supplier or portfolio scope says how much was covered
  const decided = new Set(decisions.map((d) => d.part_number));
  let coverage = null;
  if (requested.length) {
    const exist = requested.filter((p) => known.has(p)), missing = requested.filter((p) => !known.has(p)), omitted = exist.filter((p) => !decided.has(p));
    coverage = { scope: "parts", in_scope: exist.length, decided: exist.length - omitted.length, omitted, omitted_total: omitted.length, not_in_data: missing, complete: omitted.length === 0 && missing.length === 0 };
    add("scope_coverage", omitted.length ? "fail" : "pass", omitted.length ? `Only ${coverage.decided} of ${exist.length} requested parts were decided; omitted: ${omitted.join(", ")}.` : `All ${exist.length} requested parts that exist in the data were decided.`);
    if (missing.length) add("scope_coverage", "warn", `Requested parts not in the data: ${missing.join(", ")}.`);
  } else if (task) {
    const filter = { ...(task.supplier ? { supplier: task.supplier } : {}), program_change_only: true };
    const r = await tracked("find_parts", { ...filter, limit: 50 });
    const omittedList = r.parts.map((p) => p.part_number).filter((p) => !decided.has(p));
    const inScopeDecided = r.parts.filter((p) => decided.has(p.part_number)).length;
    const omittedTotal = Math.max(0, r.matched - inScopeDecided);
    coverage = { scope: task.supplier ? "supplier" : "portfolio", in_scope: r.matched, decided: inScopeDecided, omitted: omittedList.slice(0, 50), omitted_total: omittedTotal, not_in_data: [], complete: omittedTotal === 0 };
    add("scope_coverage", coverage.complete ? "pass" : "warn", coverage.complete ? `All ${r.matched} program-change parts in scope were decided.`
      : `Partial coverage: ${inScopeDecided} of ${r.matched} program-change parts in scope were decided; ${omittedTotal} were not reviewed.`);
  }

  // Coverage is a deterministic scope fact, so the memo cannot overstate it in
  // the headline. This protects both supplier and portfolio/--all runs.
  if (coverage) {
    const headline = String(memo.headline || "");
    const completeTerms = /supplier[- ]wide|portfolio[- ]wide|full coverage|complete coverage|all parts|every part|entire supplier|entire portfolio|cobertura completa|cobertura total|todos los componentes|todas las partes|toda la cartera|todo el proveedor/i;
    const negatedComplete = /(?:not|no|without|outside|remaining|partial|no se revis(?:ó|aron)|fuera de|restantes)\s+(?:all parts|every part|entire supplier|entire portfolio|todos los componentes|todas las partes|toda la cartera|todo el proveedor)|(?:all parts|every part|entire supplier|entire portfolio|todos los componentes|todas las partes|toda la cartera|todo el proveedor)\s+(?:were|was|fueron|fue)\s+not/i.test(headline);
    const overstates = completeTerms.test(headline) && !negatedComplete;
    const scopeName = coverage.scope === "supplier" ? (shortSupplier(task?.supplier) || "supplier")
      : coverage.scope === "parts" ? "requested parts" : "portfolio scope";
    const namesScope = (new RegExp(`(?:${scopeName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|portfolio scope|parts? outside|partes fuera|alcance)`, "i")).test(headline);
    const discloses = namesScope && (coverage.complete
      ? /complete|full|in full|complet[oa]|total|todo el alcance|toda la cartera/i.test(headline)
      : /partial|only|not reviewed|omitted|remaining|limited|revisad[oa]?\s+only|omitid|fuera|listad[oa]s?/i.test(headline));
    add("headline_scope", discloses && !overstates ? "pass" : "fail",
      discloses && !overstates ? "Planning headline discloses the computed partial scope."
        : "Planning headline must identify the reviewed-only partial scope and must not imply supplier-wide or complete coverage.");
  }

  // exception_value_usd is a typed engine exposure, not a cash commitment.
  const exceptionClaims = items.flatMap((item) => item.numbers || []).filter((n) => n.part_number);
  const exceptionParts = new Set(exceptionClaims.filter((n) => n.metric === "exception_value_usd").map((n) => n.part_number));

  const cashLabel = /cash\s+to\s+commit|efectivo\s+a\s+comprometer|dinero\s+a\s+comprometer/i;
  const exceptionFields = [
    { text: riskBrief.scope, refs: [] },
    ...(riskBrief.evidence_gaps || []).map((text) => ({ text, refs: [] })),
    ...findings.flatMap((f) => [{ text: f.summary, refs: (f.numbers || []).map((n, i) => n.metric === "exception_value_usd" ? `{{finding:${f.id}#${i}}}` : null) }, ...(f.evidence_gaps || []).map((text) => ({ text, refs: [] }))]),
    { text: memo.headline, refs: [] },
    ...decisions.map((d) => ({ text: d.rationale, refs: (d.numbers || []).map((n, i) => n.metric === "exception_value_usd" ? `{{decision:${d.part_number}#${i}}}` : null) })),
    ...mitigations.map((m) => ({ text: m.note, refs: [] })),
    ...(memo.open_questions || []).map((text) => ({ text, refs: [] })),
    ...(memo.conflicts_acknowledged || []).map((a) => ({ text: a.note, refs: [] })),
    ...(riskBrief.conflicts_acknowledged || []).map((a) => ({ text: a.note, refs: [] })),
  ];
  const badCashLabel = exceptionFields.some(({ text, refs }) => {
    const value = String(text || "");
    return cashLabel.test(value) && ([...exceptionParts].some((part) => value.includes(part))
      || /exception_value_usd/i.test(value) || refs.filter(Boolean).some((ref) => value.includes(ref)));
  });
  if (exceptionParts.size > 0 && badCashLabel) {
    add("exception_wording", "fail", "exception_value_usd must be described as one-time exposure, not cash to commit.");
  }

  // 7. Lexical candidates are diagnostic only. They cannot certify a prose assertion.
  const allBindings = [...bindings.values()].flat();
  const memoBindings = [...decisions.map((_, i) => `decision:${i}`), "memo"].flatMap((k) => bindings.get(k));
  const briefBindings = findings.flatMap((f) => bindings.get(`finding:${f.id}`));
  const kinds = Object.values(summary.value_by_type_never_add || {}).map((v) => v.value).filter((v) => Number.isFinite(v) && v > 0);
  const sums = kinds.reduce((acc, v) => acc.concat(acc.map((s) => ({ n: s.n + 1, sum: s.sum + v })), [{ n: 1, sum: v }]), []).filter((s) => s.n >= 2).map((s) => s.sum);
  const partRe = /\b[A-Z]{2,}(?:-[A-Z0-9]+)+\b/g;
  const docClaims = (key) => index.fragments.flatMap((fr) => fr.claims.filter((c) => c.key === key).map((c) => ({ metric: key, part_number: null, source: `document:${fr.id}`, kind: "num", value: Number(c.value), unit: "any", fam: null, period: null }))).filter((b) => Number.isFinite(b.value));
  const prose = [], refs = {};
  // A structured reference is resolved here, from what this verifier re-read itself; the report prints the resolved value
  // and its source in place of the reference. Anything it cannot resolve is a failure, never a pass.
  const findingKey = new Map(findings.map((f) => [String(f.id), `finding:${f.id}`]));
  const decisionKey = new Map(); decisions.forEach((d, i) => { if (!decisionKey.has(d.part_number)) decisionKey.set(d.part_number, `decision:${i}`); });
  const seenFragments = new Set([...(retrieved.risk || []), ...(retrieved.planning || [])]);
  const resolveRef = (inner) => {
    let m;
    if ((m = inner.match(/^(memo|finding:([^#|{}]+)|decision:([^#|{}]+))#(\d{1,2})(\.weeks)?$/))) {
      const key = m[1] === "memo" ? "memo" : m[2] !== undefined ? findingKey.get(m[2]) : decisionKey.get(m[3]);
      const v = key && verified.get(`${key}#${m[4]}`);
      if (!v) return { reason: "no verified claim at that reference (missing, mismatched or unverifiable)" };
      if (m[5]) return v.weeks ? { ref: { kind: "num", metric: `${v.metric}.weeks`, entity: v.entity, supplier: v.supplier, part_number: v.part_number, unit: "weeks", value: v.weeks, fam: [], period: null, source: v.source } } : { reason: "that claim has no weeks" };
      const { exc, weeks, ...ref } = v; return { ref };
    }
    if ((m = inner.match(/^doc:([^|{}]+)\|([A-Za-z0-9_]{1,80})$/))) {
      const fr = byFragment.get(m[1]);
      if (!fr) return { reason: "no such fragment" };
      if (!seenFragments.has(fr.id)) return { reason: "no role retrieved that fragment" };
      if (injectionSignals(fr.text).length) return { reason: "the fragment contains instruction-like text" };
      const c = fr.claims.find((x) => x.key === m[2]);
      if (!c) return { reason: "the fragment states no such claim" };
      const num = Number(c.value);
      return { ref: { kind: Number.isFinite(num) ? "num" : "label", metric: c.key, entity: fr.id, part_number: null, unit: Number.isFinite(num) ? "any" : "label", value: Number.isFinite(num) ? num : c.value, fam: null, period: null, source: `document:${fr.id}`, status: fr.status ?? null } };
    }
    if ((m = inner.match(/^detail:([^{}]+)$/))) {
      const key = findingKey.get(m[1]);
      const v = key && [...verified].find(([k, x]) => k.startsWith(`${key}#`) && x.exc)?.[1];
      if (!v) return { reason: "that finding has no verified engine exception" };
      return { ref: { kind: "text", metric: "exception_detail", entity: v.exc.id, part_number: v.part_number, texts: [String(v.exc.detail ?? "")], prefix: "exc.d.", fam: null, source: `engine:flag_exceptions ${v.exc.id}` } };
    }
    if ((m = inner.match(/^issues:([^{}]+)$/))) {
      const p = known.get(m[1]);
      if (!p || !(p.data_issues || []).length) return { reason: "the engine reports no data issues for that part" };
      return { ref: { kind: "text", metric: "data_issues", entity: p.part_number, part_number: p.part_number, texts: p.data_issues.map(String), prefix: "issue.", fam: null, source: "engine:classify_part" } };
    }
    return { reason: "malformed reference" };
  };
  const supplierNames = [...new Set([...known.values()].map((p) => norm(shortSupplier(p.supplier))).concat(items.flatMap((i) => i.numbers.map((n) => norm(shortSupplier(n.supplier))))).filter(Boolean))];
  // Supplier-looking names are detected lexically too, so a supplier the engine data and claims never loaded is still seen.
  const SUPPLIER_LIKE = /\b(?:Proveedor|Distribuidor|Supplier|Vendor|Distributor|Mayorista|Fabricante|Manufacturer)\s+(?!(?:is|are|has|have|had|of|at|in|on|to|for|and|or|the|a|an|was|were|with|by|from|es|son|de|del|en|con|y|o|el|la|un|una|por|para|tiene)\b)[\p{L}\d][\p{L}\d]*/giu;
  const suppliersIn = (t) => [...new Set([...supplierNames.filter((s) => norm(t).includes(s)), ...[...String(t).matchAll(SUPPLIER_LIKE)].map((m) => norm(m[0] + (String(t).slice(m.index + m[0].length).match(/^(?:\s+\p{Lu}[\p{L}\d]*)+/u)?.[0] || "")))])];
  const startOf = (parts, pos) => parts.filter((p) => p.start <= pos).at(-1)?.start ?? 0;
  const SUMMED = /\b(total|totals|combined|together|sum|plus|in all|suma|sumad[oa]s?|juntos|en conjunto)\b|\+/i;
  // a semicolon is not a boundary for "presented as one total"
  const totalScopes = (t) => { const out = []; let i = 0; for (const m of String(t).matchAll(/(?<=[.!?])\s+|\n+/g)) { out.push({ start: i, text: t.slice(i, m.index) }); i = m.index + m[0].length; } out.push({ start: i, text: String(t).slice(i) }); return out; };
  // label families with their position in a segment ("días de inventario" is the DOS label, not the inventory one)
  const famPos = (seg) => Object.keys(FAMILY).map((f) => ({ f, i: (f === "inventory" ? seg.replace(FAMILY.dos, (x) => " ".repeat(x.length)) : seg).search(FAMILY[f]) })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i);
  const UNIT_WORD_BEFORE = [["weeks", /(weeks?|wks?|semanas?)/], ["days", /(days?|d[ií]as?)/], ["months", /(months?|meses|mes)/], ["units", /(units?|unidades|pcs|pieces?|piezas?)/], ["usd", /(usd|dollars?|d[oó]lares)/]];
  const unitBefore = (txt) => { const tail = txt.slice(-40); for (const [u, re] of UNIT_WORD_BEFORE) if (new RegExp(`\\b${re.source}[\\s:=()\\-–]*$`, "i").test(tail)) return u; return null; };
  const masked0 = (s) => s.replace(/\{\{[^{}]*\}\}/g, (x) => " ".repeat(x.length));
  const checkRefs = (path, where, text) => {
    const found = [...String(text ?? "").matchAll(/\{\{([^{}]{0,200})\}\}/g)];
    const out = found.map((m) => ({ placeholder: m[0], start: m.index, ...resolveRef(m[1].trim()) }));
    const sents = sentences(text), cls = clauses(text), scopes = totalScopes(text);
    for (const r of out) { r.scope = masked0(around(scopes, r.start)); r.scopeStart = startOf(scopes, r.start); r.sent = around(sents, r.start); r.sentStart = startOf(sents, r.start); r.clause = around(cls, r.start); r.after = String(text).slice(r.start + r.placeholder.length, r.start + r.placeholder.length + 40); r.before = String(text).slice(Math.max(0, r.start - 1), r.start); }
    const resolved = out.filter((x) => x.ref).map((x) => ({ ref: x.ref, scopeStart: x.scopeStart })); // snapshot: a reference failed earlier in this pass still counts as a sum mate
    for (const r of out) {
      if (!r.ref) continue;
      const sent = masked0(r.sent), clause = masked0(r.clause);
      // Labels are matched per reference: a label before a reference (nearest one, after a previous reference) or after the
      // last reference belongs to it. Two references in one clause cannot swap their labels.
      const clauseStart = startOf(cls, r.start), clauseRefs = out.filter((x) => x.start >= clauseStart && x.start < clauseStart + r.clause.length), k = clauseRefs.indexOf(r);
      const seg = (a, b) => String(text).slice(a, b);
      const headSeg = seg(k > 0 ? clauseRefs[k - 1].start + clauseRefs[k - 1].placeholder.length : clauseStart, r.start);
      const tailSeg = seg(r.start + r.placeholder.length, k < clauseRefs.length - 1 ? clauseRefs[k + 1].start : clauseStart + r.clause.length);
      const head = famPos(headSeg).map((x) => x.f), tail = famPos(tailSeg).map((x) => x.f);
      const F = [...new Set([...(k > 0 ? head.slice(-1) : head), ...(k < clauseRefs.length - 1 ? tail.slice(0, -1) : tail)])];
      // any part-like id in the sentence counts, known to the engine or not: naming another part is a mismatch either way
      const parts = new Set([...sent.matchAll(partRe)].map((x) => x[0]));
      const scopeMates = resolved.filter((x) => x.scopeStart === r.scopeStart);
      const named = suppliersIn(sent), isPortfolio = r.ref.entity === "portfolio";
      const unitSeen = UNIT_AFTER.find(([, re]) => re.test(r.after))?.[0], unitPre = unitBefore(String(text).slice(r.scopeStart, r.start)); // not clause-bound: "in days: {{x}}" crosses the colon
      const unitOk = UNIT_OK[r.ref.unit];
      if (r.ref.part_number && parts.size && !parts.has(r.ref.part_number)) r.reason = "the sentence names a different part than the claim's";
      else if (isPortfolio && (parts.size || named.length)) r.reason = "a portfolio figure is attached to a part or supplier named in the sentence";
      else if (r.ref.supplier && (parts.size || named.some((s) => norm(shortSupplier(s)) !== norm(shortSupplier(r.ref.supplier))))) r.reason = "the sentence names a part or a different supplier than the claim's";
      else if (unitOk && ((unitSeen && !unitOk.includes(unitSeen)) || (unitPre && !unitOk.includes(unitPre)) || (r.before === "$" && !unitOk.includes("usd")))) r.reason = `the unit written next to it is not the claim's (${r.ref.unit})`;
      else if (r.ref.unit === "usd" && SAVINGS.test(sent.replace(NEGATED, " "))) r.reason = "described as savings, which no verified metric is";
      else if (r.ref.unit === "usd" && periodMatches(clause, r.ref.period) === false) r.reason = `described with a period that is not exactly the claim's (${r.ref.period || "no period"})`;
      // Clause splitting (commas, parentheses, dashes) cannot tell which figure a period belongs to, so any period in the
      // same sentence that is not exactly the claim's leaves the reference unverified. Known false positives, by design:
      // "reviewed monthly" (a cadence) and "not monthly" (negated other period) also fail; rephrase or split the sentence.
      else if (r.ref.unit === "usd" && periodMatches(sent, r.ref.period) === false) r.reason = `the sentence states a period that is not exactly the claim's (${r.ref.period || "no period"}); which figure it describes cannot be resolved, so it is unverified`;
      else if (r.ref.fam && F.some((f) => !r.ref.fam.includes(f))) r.reason = `the words around it (${F.join(", ")}) describe a different metric than ${r.ref.metric}`;
      else if (r.ref.unit === "usd" && SUMMED.test(r.scope) && scopeMates.some((x) => x.ref?.unit === "usd" && x.ref.metric !== r.ref.metric)) { r.reason = "two value kinds that are never added are presented as one total"; r.sum = true; }
      if (r.reason) r.ref = null;
    }
    for (const r of out) {
      numbers.prose_checked++;
      (refs[path] ||= []).push(r.ref ? { placeholder: r.placeholder, ok: true, ...r.ref } : { placeholder: r.placeholder, ok: false, reason: r.reason });
      if (r.ref) { numbers.prose_bound++; continue; }
      numbers.prose_unbound++;
      prose.push({ path, where, token: r.placeholder, reason: r.sum ? "sum" : "ref", ref: true, detail: r.reason });
      add(r.sum ? "value_kinds_not_summed" : "prose_ref", "fail", `${where}: the reference ${r.placeholder} is not verified: ${r.reason}.`, { path, token: r.placeholder });
    }
  };
  const checkText = (path, where, rawText, cands) => {
    const raw = String(rawText ?? "");
    if (/\[(?:UNVERIFIED|NO\s+EVIDENCE|GAP)\s*:\s*\d+\]/i.test(raw)) {
      add("forbidden_gap_marker", "fail", `${where}: numbered gap markers are not allowed in prose.`);
    }
    checkRefs(path, where, rawText);
    // the references themselves are not prose figures: blank them out (same length, so positions hold) before looking for typed numbers
    const text = String(rawText ?? "").replace(/\{\{[^{}]*\}\}/g, (x) => " ".repeat(x.length));
    const toks = numberTokens(text); if (!toks.length) return;
    const sents = sentences(text), cls = clauses(text);
    const results = toks.map((tk) => {
      numbers.prose_checked++;
      const sent = around(sents, tk.start), clause = around(cls, tk.start);
      const parts = new Set([...sent.matchAll(partRe)].map((m) => m[0]).filter((p) => known.has(p)));
      const F = familiesIn(clause);
      const stripped = sent.replace(NEGATED, " ");
      let reason = "unbound";
      const pool = cands.filter((b) => b.kind === tk.kind && (tk.kind === "date" ? b.value === tk.value : Math.abs(b.value - tk.value) <= tk.tol));
      const unitOk = pool.filter((b) => b.unit === "any" || tk.unit === "none" || (UNIT_OK[tk.unit] || []).includes(b.unit));
      if (pool.length && !unitOk.length) reason = "unit";
      const entityOk = unitOk.filter((b) => !b.part_number || !parts.size || parts.has(b.part_number));
      if (unitOk.length && !entityOk.length) reason = "entity";
      const labelOk = entityOk.filter((b) => b.fam === null || !F.length || F.some((f) => b.fam.includes(f)));
      if (entityOk.length && !labelOk.length) reason = "label";
      let periodOk = labelOk;
      if (tk.unit === "usd") {
        if (SAVINGS.test(stripped)) periodOk = [];
        else periodOk = labelOk.filter((b) => periodMatches(clause, b.period) !== false);
      }
      if (labelOk.length && !periodOk.length) reason = "period";
      const b = periodOk[0];
      return { tk, b, reason, F, clause };
    });
    // every label a clause uses must belong to some number bound in that clause (no "inventory $X is excess")
    for (const r of results) {
      if (!r.b || r.b.fam === null) continue;
      const mates = results.filter((x) => x.b && x.clause === r.clause && x.b.fam !== null);
      const covered = new Set(mates.flatMap((x) => x.b.fam));
      const stray = r.F.filter((f) => !covered.has(f));
      if (stray.length) { r.reason = "label"; r.stray = stray; r.b = null; }
    }
    for (const r of results) {
      // Sharing a value, label family or sentence is insufficient to associate a number with a metric,
      // entity, unit and period. Until that association can be verified, do not count it as bound or pass it.
      const candidate = r.b ? { metric: r.b.metric, entity: r.b.entity || r.b.part_number || r.b.source,
        unit: r.b.unit, period: r.b.period } : null;
      if (r.b) r.reason = "unverified_association";
      numbers.prose_unbound++;
      const sum = r.tk.unit === "usd" && sums.some((v) => Math.abs(v - r.tk.value) <= r.tk.tol);
      const why = sum ? "it equals the sum of value kinds that are never added (one-time cash, ownership transfer, build-up)"
        : { unbound: "no verified claim of this item has that value", unit: "a verified claim has that value but in a different unit", entity: "the verified claim with that value belongs to a different part than the one named",
          label: `the words around it (${(r.stray || r.F).join(", ")}) describe a different metric than the verified claim`, period: "it is described as savings or as a recurring/period amount, which the verified metric is not",
          unverified_association: "a lexical candidate exists, but the prose association to metric, entity, unit and period is unverified; structured-value equality alone cannot verify this sentence" }[r.reason];
      prose.push({ path, where, token: r.tk.raw, reason: sum ? "sum" : r.reason, ...(candidate ? { candidate } : {}) });
      add(sum ? "value_kinds_not_summed" : "prose_number", "fail", `${where}: "${r.tk.raw}" in the text is not backed: ${why}.`, { path, token: r.tk.raw });
    }
  };
  // every free-text field the report shows is checked, including short ones (ids, approver, owner, conflict keys)
  findings.forEach((f, i) => checkText(`fid:${i}`, `finding id ${i + 1}`, f.id, []));
  for (const f of findings) checkText(`finding:${f.id}`, `finding ${f.id}`, f.summary, bindings.get(`finding:${f.id}`));
  decisions.forEach((d, i) => checkText(`decision:${i}`, `decision ${d.part_number}`, d.rationale, bindings.get(`decision:${i}`)));
  decisions.forEach((d, i) => checkText(`approver:${i}`, `approver of decision ${d.part_number}`, d.approver, []));
  mitigations.forEach((m, i) => checkText(`owner:${i}`, `owner of mitigation for ${m.finding_id}`, m.owner, []));
  acks.forEach((a) => checkText(`ackkey:${a.role}:${a.ri}`, `conflict key (${a.role})`, a.key, []));
  checkText("headline", "memo headline", memo.headline, [...memoBindings, ...briefBindings]);
  (memo.open_questions || []).forEach((q, i) => checkText(`question:${i}`, `open question ${i + 1}`, q, allBindings));
  (riskBrief.evidence_gaps || []).forEach((g, i) => checkText(`gap:${i}`, `evidence gap ${i + 1}`, g, briefBindings));
  mitigations.forEach((m, i) => checkText(`mitigation:${i}`, `mitigation for ${m.finding_id}`, m.note, [...(bindings.get(`finding:${m.finding_id}`) || []), ...decisions.flatMap((d, j) => (d.part_number === m.part_number ? bindings.get(`decision:${j}`) : []))]));
  acks.forEach((a) => checkText(`ack:${a.role}:${a.ri}`, `conflict note (${a.role})`, a.note, [...docClaims(a.key), ...(a.role === "planning" ? memoBindings : briefBindings)]));

  // 8. tools
  for (const b of blocked) add("no_blocked_tools", "fail", `${b.role} tried to call "${b.tool}", which is not in its allowlist (it was blocked). Check whether a document asked for it.`, { tool: b.tool, role: b.role });
  for (const t of toolLog) if (!readOnlyTools.has(t.tool)) add("read_only_tools", "fail", `${t.role} called "${t.tool}", which is not a read-only tool.`, { tool: t.tool });
  if (!blocked.length) add("no_blocked_tools", "pass", "No role tried a tool outside its allowlist (before the audit model ran).");
  if (!toolLog.some((t) => !readOnlyTools.has(t.tool))) add("read_only_tools", "pass", "Every engine tool called was read-only.");

  const report = { verdict: verdictOf(checks), numbers, checks, prose, refs, mitigations: mitigationRows, coverage };
  // kept off the serialised report: lets the audit model's own prose be checked against the same verified claims after it runs
  Object.defineProperty(report, "_checkText", { enumerable: false, value: (path, where, text) => checkText(path, where, text, allBindings) });
  Object.defineProperty(report, "_exceptionParts", { enumerable: false, value: exceptionParts });
  Object.defineProperty(report, "_exceptionRefs", { enumerable: false, value: exceptionFields.flatMap((f) => f.refs).filter(Boolean) });
  return report;
}

/** After the audit model has run: its blocked tool attempts and the numbers in its own prose are checked too. */
export function finalizeAfterReview(report, { blocked = [], review = null } = {}) {
  const late = blocked.filter((b) => !report.checks.some((c) => c.id === "no_blocked_tools" && c.status === "fail" && c.tool === b.tool && c.role === b.role));
  if (late.length) {
    report.checks = report.checks.filter((c) => !(c.id === "no_blocked_tools" && c.status === "pass"));
    for (const b of late) report.checks.push({ id: "no_blocked_tools", status: "fail", detail: `${b.role} tried to call "${b.tool}", which is not in its allowlist (it was blocked).`, tool: b.tool, role: b.role });
  }
  if (review && report._checkText) {
    report._checkText("review:commentary", "audit model commentary", review.commentary);
    (review.concerns || []).forEach((c, i) => {
      report._checkText(`review:concern_ref:${i}`, `audit model concern ${i + 1} reference`, c.ref);
      report._checkText(`review:concern:${i}`, `audit model concern ${i + 1}`, c.text);
    });
    const auditText = [review.commentary, ...(review.concerns || []).flatMap((c) => [c.text, c.ref])].filter(Boolean).map(String);
    const cashAuditBound = auditText.some((text) => /cash\s+to\s+commit|efectivo\s+a\s+comprometer|dinero\s+a\s+comprometer/i.test(text)
      && ([...(report._exceptionParts || [])].some((part) => text.includes(part)) || /exception_value_usd/i.test(text) || (report._exceptionRefs || []).some((ref) => text.includes(ref))));
    if (report._exceptionParts?.size && cashAuditBound) {
      report.checks.push({ id: "exception_wording", status: "fail", detail: "Audit review must describe exception_value_usd as one-time exposure, not cash to commit." });
    }
  }
  report.verdict = verdictOf(report.checks);
  return report;
}

/** The report when the deterministic audit could not finish (engine/MCP failure): never a pass. */
export function auditErrorReport(message) {
  return { verdict: "fail", error: String(message).slice(0, 240), numbers: { checked: 0, matched: 0, mismatched: 0, unverifiable: 0, prose_checked: 0, prose_bound: 0, prose_unbound: 0 },
    checks: [{ id: "audit_error", status: "fail", detail: `The deterministic audit could not finish (${String(message).slice(0, 160)}). Nothing in the handoffs is verified; the run cannot pass.` }],
    prose: [], refs: {}, mitigations: [], coverage: null };
}
