// Planning tools: the Pull Program Fit engine (js/) wrapped as small, typed functions an agent can call.
// Pure Node, no network, no file paths from the caller: data comes from the bundled synthetic sample
// or from CSV text passed in. server.mjs exposes these over MCP; agent.mjs and the tests call them too.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseCSV } from "../test/csv.mjs";
import { analyze, clonePolicy, PROGRAMS } from "../js/segment.js?v=119";
import { insights } from "../js/insights.js?v=119";
import { freshness } from "../js/freshness.js?v=119";
import { pipeline, scorecard, executive } from "../js/v2.js?v=119";
import { exceptions, SEVERITIES } from "../js/exceptions.js?v=119";
import { delayCandidates, delayScenario } from "../js/whatif.js?v=119";
import { normalizeHeader, canonicalRows } from "../js/headers.js?v=119";
import { serviceFrontier, cashCycle } from "../js/service.js?v=119";

const DATA = join(dirname(fileURLToPath(import.meta.url)), "..", "data");

/* ---------- limits (every input is untrusted) ---------- */
export const LIMITS = Object.freeze({
  csvBytes: 2_000_000,   // per CSV passed as text
  parts: 5_000,          // rows in a parts file
  listMax: 50,           // rows returned by any list tool
  partsPerCall: 25,      // part numbers per classify call
  textMax: 200,          // length of any free-text filter
});

export class ToolInputError extends Error {}
const fail = (msg) => { throw new ToolInputError(msg); };

/* ---------- formatting ---------- */
const r0 = (v) => (Number.isFinite(v) ? Math.round(v) : null);
const r1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const pct = (v) => (Number.isFinite(v) ? Math.round(v * 1000) / 10 : null);

/* ---------- dataset ---------- */
function rowsFrom(text, { canonical = false, label }) {
  if (typeof text !== "string") fail(`${label}: expected CSV text`);
  if (Buffer.byteLength(text, "utf8") > LIMITS.csvBytes) fail(`${label}: larger than ${LIMITS.csvBytes / 1e6} MB`);
  if (/\u0000/.test(text)) fail(`${label}: looks binary, not CSV text`);
  const raw = parseCSV(text.replace(/^﻿/, "")).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [normalizeHeader(k), v])));
  return canonical ? canonicalRows(raw).rows : raw;
}

const REQUIRED = ["part_number", "unit_cost_usd", "lead_time_weeks", "moq", "current_program", "on_hand_qty"];

function build(label, files) {
  const P = clonePolicy();
  const rows = files.parts.filter((r) => String(r.part_number ?? "").trim() !== "");
  const result = analyze(rows, P);
  const ins = insights(result, P);
  const fresh = freshness(files.lots, files.suppliers, result.parts, P);
  const pipe = pipeline(result.parts, files.forecast, P);
  const score = scorecard(result, files.suppliers, fresh, P);
  const exec = executive({ result, insights: ins, pipe, score });
  const exc = exceptions({ result, insights: ins, pipe, fresh, score, events: files.events, P });
  const byPn = new Map(result.parts.map((p) => [p.part_number, p]));
  const svc = serviceFrontier(result, P), ccc = cashCycle(result, score, P);
  return { label, files, P, result, ins, pipe, exec, exc, byPn, svc, ccc };
}

export function sampleWorkspace() {
  const read = (f) => rowsFrom(readFileSync(join(DATA, f), "utf8"), { canonical: f === "sample_parts.csv", label: f });
  return build("Synthetic sample (150 parts)", {
    parts: read("sample_parts.csv"), forecast: read("forecast.csv"), suppliers: read("suppliers.csv"),
    lots: read("inventory_lots.csv"), events: read("supply_events.csv"),
  });
}

export function csvWorkspace({ parts_csv, forecast_csv }) {
  const parts = rowsFrom(parts_csv, { canonical: true, label: "parts_csv" });
  if (!parts.length) fail("parts_csv: no data rows");
  if (parts.length > LIMITS.parts) fail(`parts_csv: ${parts.length} rows, the limit is ${LIMITS.parts}`);
  const fields = Object.keys(parts[0]);
  const missing = REQUIRED.filter((c) => !fields.includes(c));
  if (!fields.some((f) => /^w\d+$/.test(f))) missing.push("w01..w26");
  if (missing.length) fail(`parts_csv: missing columns ${missing.join(", ")}`);
  const forecast = forecast_csv ? rowsFrom(forecast_csv, { label: "forecast_csv" }) : [];
  return build(`Uploaded CSV (${parts.length} parts)`, { parts, forecast, suppliers: [], lots: [], events: [] });
}

/* ---------- views ---------- */
const brief = (p) => ({
  part_number: p.part_number, description: p.description, supplier: p.supplier, commodity: p.commodity,
  class: p.analyzed ? `${p.abc}${p.xyz}` : null, super_a: !!p.super_a, trend: p.trend ?? null,
  lead_time_weeks: Number.isFinite(p.lead_time_weeks) ? p.lead_time_weeks : null, unit_cost_usd: Number.isFinite(p.unit_cost_usd) ? p.unit_cost_usd : null,
  current_program: p.current_program, recommended_program: p.recommended_program ?? null,
  change: !!p.program_change, reason: p.reason ?? null,
  annual_spend_usd: r0(p.annual_spend), dos_now: p.dos_current ?? null, dos_target: p.dos_target ?? null,
  excess_usd: r0(p.excess_value), data_issues: p.issues,
});

function findPart(ws, pn) {
  const key = String(pn ?? "").trim();
  if (!key || key.length > LIMITS.textMax) fail("part_number is empty or too long");
  return ws.byPn.get(key) || null;
}

/* ---------- tools ---------- */
export function datasetInfo(ws) {
  const S = ws.result.summary;
  return {
    dataset: ws.label,
    synthetic_data: ws.label.startsWith("Synthetic"),
    policy: "default (see docs/METHODOLOGY.md)",
    parts: S.parts, analyzed: S.analyzed, blocked_by_data: S.blocked,
    files: { forecast: ws.files.forecast.length > 0, suppliers: ws.files.suppliers.length > 0, lots: ws.files.lots.length > 0, events: ws.files.events.length > 0 },
  };
}

export function portfolioSummary(ws) {
  const S = ws.result.summary, E = ws.exec, X = ws.exc;
  return {
    ...datasetInfo(ws),
    annual_spend_usd: r0(S.annual_spend),
    inventory_now_usd: r0(S.inv_now), inventory_target_usd: r0(S.inv_target),
    turns: { now: r1(E.turns_now), target: r1(E.turns_target) }, days_inventory: { now: r0(E.dio_now), target: r0(E.dio_target) },
    recommended_programs: Object.fromEntries(PROGRAMS.map((k) => [k, S.recommended[k] || 0])),
    program_changes: S.program_changes,
    pull_share_of_spend_pct: { now: pct(S.pull_share_now), recommended: pct(S.pull_share_rec) },
    value_by_type_never_add: {
      net_working_capital_usd: { value: r0(S.inv_now - S.inv_target), kind: "cash, one-time" },
      excess_gross_usd: { value: r0(S.excess), kind: "cash, one-time, stock above target x tolerance" },
      carrying_cost_avoided_usd_per_year: { value: r0(ws.ins.carrying.avoided), kind: "P&L, per year" },
      consignment_transfer_usd: { value: r0(S.consignment), kind: "ownership moves to supplier, not a saving" },
      build_up_usd: { value: r0(ws.ins.riskBuild), kind: "cash to commit for parts below target" },
    },
    exceptions_open: { total: X.open.length, ...X.counts },
    // Cycle service level (not fill rate): target inventory if every part used one safety factor.
    service_vs_inventory: {
      policy_target_usd: r0(ws.svc.policy.inv), policy_implied_cycle_service_pct: pct(ws.svc.policy.implied),
      points: ws.svc.points.map((p) => ({ cycle_service_pct: pct(p.level), z: Math.round(p.z * 100) / 100, target_inventory_usd: r0(p.inv) })),
    },
    // Purchased material only. DSO is a Policy assumption; DPO is supplier terms weighted by spend.
    cash_cycle_days: { dio_now: r1(ws.ccc.dio_now), dio_target: r1(ws.ccc.dio_target), dso_assumed: ws.ccc.dso, dpo: r1(ws.ccc.dpo),
      ccc_now: r1(ws.ccc.ccc_now), ccc_target: r1(ws.ccc.ccc_target), usd_per_day: r0(ws.ccc.per_day) },
  };
}

export function findParts(ws, f = {}) {
  const limit = Math.min(Math.max(1, Math.round(f.limit ?? 15)), LIMITS.listMax);
  const eq = (a, b) => b == null || String(a ?? "").toLowerCase() === String(b).toLowerCase();
  const has = (a, b) => b == null || String(a ?? "").toLowerCase().includes(String(b).toLowerCase().slice(0, LIMITS.textMax));
  const list = ws.result.parts.filter((p) => has(p.supplier, f.supplier) && has(p.commodity, f.commodity)
    && eq(p.abc, f.abc) && eq(p.xyz, f.xyz) && eq(p.current_program, f.current_program) && eq(p.recommended_program, f.recommended_program)
    && (!f.program_change_only || p.program_change) && (!f.has_issue || p.issues.length > 0));
  const key = { spend: (p) => p.annual_spend || 0, excess: (p) => p.excess_value || 0 }[f.sort_by || "spend"];
  list.sort((a, b) => key(b) - key(a) || a.part_number.localeCompare(b.part_number));
  return { matched: list.length, returned: Math.min(limit, list.length), sort_by: f.sort_by || "spend", parts: list.slice(0, limit).map(brief) };
}

export function classifyParts(ws, { part_numbers }) {
  if (!Array.isArray(part_numbers) || !part_numbers.length) fail("part_numbers: give at least one");
  if (part_numbers.length > LIMITS.partsPerCall) fail(`part_numbers: at most ${LIMITS.partsPerCall} per call`);
  const found = [], not_found = [];
  for (const pn of part_numbers) { const p = findPart(ws, pn); p ? found.push(brief(p)) : not_found.push(String(pn).slice(0, LIMITS.textMax)); }
  return { dataset: ws.label, parts: found, not_found };
}

export function explainRecommendation(ws, { part_number }) {
  const p = findPart(ws, part_number);
  if (!p) return { part_number: String(part_number).slice(0, LIMITS.textMax), found: false };
  const P = ws.P;
  if (!p.analyzed) return { ...brief(p), found: true, blocked: true,
    explanation: [`Not segmented: ${p.issues.join("; ")}. Fix the master data first; the part keeps its current program (${p.current_program}).`] };
  const c = p.calc, k = p.abc + p.xyz;
  const steps = [
    { step: "Demand stats (26 weeks)", detail: `avg ${r1(p.avg_weekly)}/wk, std dev ${r1(p.sd_weekly)}, CV ${r2(p.cv)}, weeks with zero demand ${pct(p.zero_share)}%` },
    { step: "ABC by annual spend", detail: `spend $${r0(p.annual_spend).toLocaleString("en-US")}/yr = avg x 52 x $${p.unit_cost_usd}; rank ${p.spend_rank}, cumulative share before it ${pct(p.cum_before)}% -> ${p.abc} (A < ${P.abc_a * 100}%, B < ${P.abc_b * 100}%)${p.super_a ? `; Super A (< ${P.super_a * 100}%)` : ""}` },
    { step: "XYZ by variability", detail: `CV ${r2(p.cv)}, zero share ${pct(p.zero_share)}% -> ${p.xyz} (Z if zero share > ${P.zero_share_z * 100}% or CV >= ${P.cv_y}; Y if CV >= ${P.cv_x})` },
    { step: "Trend", detail: `last ${P.trend_weeks} wks avg ${r1(p.trend_last)} vs first ${P.trend_weeks} wks avg ${r1(p.trend_first)} (ratio ${r2(p.trend_last / p.trend_first)}) -> ${p.trend} (Ramp > ${P.trend_up}x, Declining < ${P.trend_down}x)` },
    { step: "Program rule", detail: p.trend !== "Flat" ? `${p.trend} overrides the matrix -> MRP` : `${k}, lead time ${p.lead_time_weeks} wks, unit cost $${p.unit_cost_usd} -> ${p.recommended_program}`, reason: p.reason },
    { step: "Safety stock", detail: `z ${c.z} (class ${p.abc}) x sd ${r1(p.sd_weekly)} x sqrt(R ${c.R} + L ${c.L}) = ${r0(c.ss)} units` },
    { step: "Cycle stock", detail: `max(avg x R = ${r0(p.avg_weekly * c.R)}, MOQ ${p.moq}) / 2 = ${r0(c.cycle)} units` },
    { step: "Floor", detail: `${c.floorDays} days x ${r1(c.daily)}/day = ${r0(c.floorQty)} units${c.floorBinds ? " (binds: higher than safety + cycle)" : ""}` },
    { step: "Target", detail: `max(${r0(c.ss + c.cycle)}, ${r0(c.floorQty)}) = ${p.target_qty} units = ${p.dos_target} days of supply` },
    { step: "Now vs target", detail: `on hand ${p.on_hand_qty} = ${p.dos_current} days; excess above target x ${P.tolerance} = $${r2(p.excess_value)}${p.consignment_transfer_value ? `; consignment transfer $${r2(p.consignment_transfer_value)} (ownership, not a saving)` : ""}` },
  ];
  const target = { qty: p.target_qty, safety_units: r0(c.ss), cycle_units: r0(c.cycle), floor_units: r0(c.floorQty), floor_days: c.floorDays, floor_binds: c.floorBinds };
  return { ...brief(p), found: true, blocked: false, target, steps };
}

export function flagExceptions(ws, f = {}) {
  const limit = Math.min(Math.max(1, Math.round(f.limit ?? 15)), LIMITS.listMax);
  const sevs = f.severity?.length ? f.severity : SEVERITIES;
  const pns = f.part_numbers?.length ? new Set(f.part_numbers.map((x) => String(x).trim())) : null;
  const has = (a, b) => b == null || String(a ?? "").toLowerCase().includes(String(b).toLowerCase().slice(0, LIMITS.textMax));
  const list = ws.exc.open.filter((x) => sevs.includes(SEVERITIES[x.sev]) && (!f.owner || x.owner === f.owner)
    && has(x.supplier, f.supplier) && (!pns || (x.part && pns.has(x.part.part_number))));
  const byKind = {};
  for (const x of list) if (x.kind) { const g = byKind[x.kind] || (byKind[x.kind] = { n: 0, value_usd: 0 }); g.n++; g.value_usd += x.value || 0; }
  for (const g of Object.values(byKind)) g.value_usd = r0(g.value_usd);
  return {
    dataset: ws.label, matched: list.length, returned: Math.min(limit, list.length),
    by_severity: Object.fromEntries(SEVERITIES.map((s, i) => [s, list.filter((x) => x.sev === i).length])),
    by_value_kind_never_add: byKind,
    items: list.slice(0, limit).map((x) => ({
      id: x.id, severity: SEVERITIES[x.sev], type: x.label, owner: x.owner, part_number: x.part?.part_number ?? null, supplier: x.supplier || null,
      value_usd: r0(x.value), value_kind: x.kind || null, weeks_to_impact: x.wti, past_sla: !!x.pastSla, escalated_to: x.escalatedTo || null,
      detail: x.detail, next_action: x.action,
    })),
  };
}

export function supplierDelayWhatIf(ws, { supplier, weeks, part_number }) {
  if (!ws.files.forecast.length) return { ran: false, why: "No forecast / open-PO data loaded." };
  const cands = delayCandidates(ws.result.analyzed, ws.files.forecast);
  const s = String(supplier ?? "").trim().toLowerCase();
  const c = cands.find((x) => x.supplier.toLowerCase() === s) || cands.find((x) => s && x.supplier.toLowerCase().includes(s));
  if (!c) return { ran: false, why: "No open POs in the 13-week horizon for that supplier.", suppliers_with_open_pos: cands.slice(0, 10).map((x) => x.supplier) };
  const w = Math.round(Number(weeks));
  if (!(w >= 1 && w <= 13)) fail("weeks: whole number from 1 to 13");
  const X = delayScenario(ws.result.analyzed, ws.files.forecast, ws.P, { supplier: c.supplier, part: part_number, weeks: w });
  return {
    ran: true, supplier: c.supplier, weeks_late: w, parts_with_open_pos: X.parts,
    new_expedites: X.newExpedite, deeper_shortages: X.deeper, order_now: X.orderNow, shorter_cover: X.shorter, unaffected: X.unaffected,
    added_supply_at_risk_usd: r0(X.addedValue), first_short_week: X.firstShortWeek,
    worst: X.rows.filter((r) => r.impact !== "No change").slice(0, 10).map((r) => ({
      part_number: r.part.part_number, impact: r.impact, status: `${r.before} -> ${r.after}`, po_week: `${r.po_week_before} -> ${r.po_week_after}`,
      lead_time_weeks: r.part.lead_time_weeks, first_short_week: r.first_short_after, added_value_usd: r0(r.added_value),
    })),
  };
}
