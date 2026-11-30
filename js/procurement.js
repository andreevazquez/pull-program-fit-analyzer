// Procurement & Service metrics (docs/PROCUREMENT_KPIS.es.md). Pure functions, no DOM, English only.
// Inputs are local synthetic CSV rows: procurement_order_lines.csv, supplier_communications.csv,
// working_capital.csv. Nothing here sends email or touches a PO; communications are read-only records.
// impact_usd (service/value at risk) and working_capital_usd are separate fields and are never summed.

export const PROC_AS_OF = "2026-11-04"; // same fixed analysis date as freshness.js
export const PROC_STATES = ["Ready", "Partial", "Missing"];
export const COMM_TOPICS = ["po_follow_up", "missing_promise", "late_delivery", "partial_delivery", "supplier_evidence"];
export const PROC_EXCEPTION_TYPES = ["late_delivery", "partial_delivery", "past_due_open", "missing_promise", "unknown_part", "unknown_supplier", "supplier_mismatch", "price_variance", "invalid_unit_cost", "invalid_quantity", "invalid_delivery_date"];

const s = (v) => String(v ?? "").trim();
const num = (v) => { const raw = s(v).replace(/[$,\s]/g, ""); if (!raw) return NaN; const n = Number(raw); return Number.isFinite(n) ? n : NaN; };
const isDate = (v) => {
  const value = s(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
};
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const pct = (n, d) => (d > 0 ? (n / d) * 100 : null);
const synthetic = (rows) => rows.length > 0 && rows.every((r) => s(r.synthetic).toLowerCase() === "true");

// One normalized line. due = promise date on or before asOf.
export function normLine(r, asOf = PROC_AS_OF) {
  const promise = isDate(r.promise_date) ? s(r.promise_date) : null;
  const orderDate = isDate(r.order_date) ? s(r.order_date) : null;
  const actual = isDate(r.actual_delivery_date) ? s(r.actual_delivery_date) : null;
  const orderedRaw = num(r.ordered_qty), promisedRaw = num(r.promised_qty), deliveredRaw = num(r.delivered_qty);
  const quantity_valid = [orderedRaw, deliveredRaw].every((v) => Number.isFinite(v) && v >= 0);
  const promised_valid = Number.isFinite(promisedRaw) && promisedRaw >= 0;
  const ordered = Number.isFinite(orderedRaw) && orderedRaw >= 0 ? orderedRaw : 0;
  const promised = Number.isFinite(promisedRaw) && promisedRaw >= 0 ? promisedRaw : null;
  const delivered = Number.isFinite(deliveredRaw) && deliveredRaw >= 0 ? deliveredRaw : 0;
  const cost = num(r.unit_cost_usd);
  const due = promise != null && promise <= asOf;
  const received = actual != null && actual <= asOf;
  const actualSource = s(r.actual_delivery_date);
  const actual_date_valid = !actualSource || actual != null;
  const delivery_date_valid = orderDate != null && actual_date_valid && (!actual || actual >= orderDate);
  const measurable = due && received && quantity_valid && promised_valid && delivery_date_valid; // future-dated receipts stay open in a historical snapshot
  const onTime = measurable ? actual <= promise : null;
  const inFull = measurable ? delivered >= (Number.isFinite(promised) ? promised : ordered) : null;
  return {
    id: s(r.order_line_id), po: s(r.po_number), part: s(r.part_number), supplier: s(r.supplier),
    status: s(r.status), orderDate, promise, actual, ordered, promised, delivered, cost: Number.isFinite(cost) ? cost : null,
    cost_valid: Number.isFinite(cost) && cost >= 0, quantity_valid, promised_valid, delivery_date_valid,
    due, received, measurable, onTime, inFull, daysLate: measurable && !onTime ? days(promise, actual) : 0,
  };
}

// Service KPIs over due lines. Every rate is null when its denominator is 0 (shown as Unavailable).
export function serviceKpis(rows, { asOf = PROC_AS_OF } = {}) {
  const lines = rows.map((r) => normLine(r, asOf));
  const due = lines.filter((l) => l.due);
  const m = due.filter((l) => l.measurable);
  const otif = m.filter((l) => l.onTime && l.inFull).length;
  const late = m.filter((l) => !l.onTime).length;
  const validDue = due.filter((l) => l.quantity_valid && l.delivery_date_valid);
  const fullLines = validDue.filter((l) => l.received && l.delivered >= l.ordered).length;
  const ordQty = validDue.reduce((a, l) => a + l.ordered, 0), recQty = validDue.filter((l) => l.received).reduce((a, l) => a + Math.min(l.delivered, l.ordered), 0);
  const open = lines.filter((l) => !l.received);
  const withPromise = open.filter((l) => l.promise).length;
  return {
    lines: lines.length, due: due.length, measured: m.length, data_missing: due.length - m.length,
    otif_pct: pct(otif, m.length), otif_lines: otif,
    unit_fill_pct: pct(recQty, ordQty),
    line_fill_pct: pct(fullLines, validDue.length),
    late_rate_pct: pct(late, m.length), late_lines: late,
    open_lines: open.length, promise_coverage_pct: pct(withPromise, open.length),
  };
}

export function bySupplier(rows, opts) {
  const g = new Map();
  for (const r of rows) { const k = s(r.supplier) || "(blank)"; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
  return [...g].map(([supplier, rs]) => ({ supplier, ...serviceKpis(rs, opts) }))
    .sort((a, b) => (a.otif_pct ?? 101) - (b.otif_pct ?? 101) || a.supplier.localeCompare(b.supplier));
}

export function bySupplierPeriod(rows, { asOf = PROC_AS_OF } = {}) {
  const groups = new Map();
  for (const row of rows) {
    if (!isDate(row.promise_date)) continue;
    const period = s(row.promise_date).slice(0, 7);
    const supplier = s(row.supplier) || "(blank)";
    const key = `${supplier}\u0000${period}`;
    if (!groups.has(key)) groups.set(key, { supplier, period, rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()]
    .map(({ supplier, period, rows: groupRows }) => ({ supplier, period, ...serviceKpis(groupRows, { asOf }) }))
    .sort((a, b) => a.supplier.localeCompare(b.supplier) || a.period.localeCompare(b.period));
}

const SEV_RANK = { High: 0, Medium: 1, Low: 2 };

// Procurement exceptions with linked communications as evidence. ctx: { parts: [{part_number, supplier}], suppliers: [{supplier}] }.
export function procurementExceptions(rows, comms = [], ctx = {}, { asOf = PROC_AS_OF, highUsd = 1000, priceVariancePct = 0.1 } = {}) {
  const partSup = new Map((ctx.parts || []).map((p) => [s(p.part_number), s(p.supplier)]));
  const partCost = new Map((ctx.parts || []).map((p) => [s(p.part_number), num(p.unit_cost_usd)]));
  const supSet = new Set((ctx.suppliers || []).map((r) => s(r.supplier)));
  const byLine = new Map();
  for (const c of comms) { const k = s(c.order_line_id); if (!byLine.has(k)) byLine.set(k, []); byLine.get(k).push(c); }
  const out = [];
  const add = (l, type, impact, detail) => {
    const cs = (byLine.get(l.id) || []).slice().sort((a, b) => s(a.comm_date).localeCompare(s(b.comm_date)));
    const ev = cs.filter((c) => s(c.topic) === "supplier_evidence" || s(c.evidence_ref));
    const sev = type.startsWith("unknown") || type === "supplier_mismatch" ? "Medium" : impact >= highUsd || type === "past_due_open" ? "High" : impact > 0 ? "Medium" : "Low";
    out.push({
      finding_id: `PX-${l.id}-${type}`, type, order_line_id: l.id, po_number: l.po, supplier: l.supplier, part_number: l.part,
      severity: sev, impact_usd: Math.round(impact * 100) / 100, working_capital_usd: 0, detail,
      comm_ids: cs.map((c) => s(c.comm_id)), evidence: ev.map((c) => s(c.evidence_ref)).filter(Boolean),
      evidence_state: ev.length ? "Supplier evidence" : cs.length ? "Followed up, no evidence" : "No follow-up",
      owner: type.startsWith("unknown") || type === "supplier_mismatch" ? "Data owner" : "Buyer", status: "Open",
    });
  };
  for (const r of rows) {
    const l = normLine(r, asOf);
    if (ctx.parts && !partSup.has(l.part)) add(l, "unknown_part", 0, { part: l.part });
    else if (ctx.parts && partSup.get(l.part) !== l.supplier) add(l, "supplier_mismatch", 0, { expected: partSup.get(l.part) });
    if (ctx.suppliers && !supSet.has(l.supplier)) add(l, "unknown_supplier", 0, {});
    if (!l.quantity_valid || !l.promised_valid) add(l, "invalid_quantity", 0, { ordered_qty: s(r.ordered_qty), promised_qty: s(r.promised_qty), delivered_qty: s(r.delivered_qty) });
    if (!l.delivery_date_valid) add(l, "invalid_delivery_date", 0, { order_date: s(r.order_date), actual_delivery_date: s(r.actual_delivery_date) });
    if (!l.cost_valid) add(l, "invalid_unit_cost", 0, { source_value: s(r.unit_cost_usd) });
    if (l.quantity_valid && l.delivery_date_valid && !l.actual && !l.promise) add(l, "missing_promise", (l.ordered - l.delivered) * l.cost, {});
    else if (l.quantity_valid && l.delivery_date_valid && !l.actual && l.due) add(l, "past_due_open", (l.ordered - l.delivered) * l.cost, { days_past: days(l.promise, asOf) });
    if (l.measurable && !l.onTime) add(l, "late_delivery", l.delivered * l.cost, { days_late: l.daysLate });
    if (l.measurable && l.delivered < l.ordered) add(l, "partial_delivery", (l.ordered - l.delivered) * l.cost, { short_qty: l.ordered - l.delivered });
    const baseline = partCost.get(l.part);
    if (l.cost_valid && Number.isFinite(baseline) && baseline > 0 && Math.abs(l.cost - baseline) / baseline >= priceVariancePct) {
      add(l, "price_variance", Math.abs(l.cost - baseline) * l.ordered, { baseline_usd: baseline, variance_pct: Math.abs(l.cost - baseline) / baseline * 100 });
    }
  }
  return out.sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || b.impact_usd - a.impact_usd || a.finding_id.localeCompare(b.finding_id));
}

// Kept as two numbers on purpose; there is no combined total.
export function exceptionTotals(list) {
  return { count: list.length, impact_usd: list.reduce((a, x) => a + x.impact_usd, 0), working_capital_usd: list.reduce((a, x) => a + x.working_capital_usd, 0) };
}

// DIO/DSO/DPO/CCC from working_capital.csv. Balances = average of the last two periods; cogs/revenue are annualized
// (trailing twelve months) per row. Any missing input -> that metric null; CCC only when all three exist.
export function workingCapital(rows) {
  const ps = rows.filter((r) => s(r.period)).slice().sort((a, b) => s(a.period).localeCompare(s(b.period)));
  if (!ps.length) return { period: null, dio: null, dso: null, dpo: null, ccc: null, state: "Missing" };
  const last = ps[ps.length - 1], prev = ps.length > 1 ? ps[ps.length - 2] : last;
  const avg = (k) => { const a = num(last[k]), b = num(prev[k]); return Number.isFinite(a) && Number.isFinite(b) ? (a + b) / 2 : NaN; };
  const ratio = (bal, flow) => { const b = avg(bal), f = num(last[flow]); return Number.isFinite(b) && f > 0 ? (b / f) * 365 : null; };
  const dio = ratio("inventory_value_usd", "cogs_usd"), dso = ratio("accounts_receivable_usd", "revenue_usd"), dpo = ratio("accounts_payable_usd", "cogs_usd");
  const ccc = dio != null && dso != null && dpo != null ? dio + dso - dpo : null;
  return { period: s(last.period), periods: ps.length, dio, dso, dpo, ccc, state: ccc != null ? "Ready" : dio != null ? "Partial" : "Missing" };
}

// Readiness of the three procurement files. Never reports "live": every sample row says synthetic.
export function procurementReadiness({ orders = [], comms = [], wc = [] }) {
  const ordCols = ["order_line_id", "order_date", "supplier", "promise_date", "actual_delivery_date", "ordered_qty", "delivered_qty"];
  const has = (rows, cols) => rows.length > 0 && cols.every((c) => Object.prototype.hasOwnProperty.call(rows[0], c));
  const duplicateIds = orders.length - new Set(orders.map((r) => s(r.order_line_id))).size;
  const state = (rows, cols, partial) => (!rows.length || !has(rows, cols) ? "Missing" : partial ? "Partial" : "Ready");
  const k = serviceKpis(has(orders, ordCols) ? orders : []);
  const w = workingCapital(wc);
  return [
    { key: "orders", file: "procurement_order_lines.csv", rows: orders.length, synthetic: synthetic(orders), state: state(orders, ordCols, k.data_missing > 0 || duplicateIds > 0), note: duplicateIds > 0 ? { k: "duplicateOrderLine", n: duplicateIds } : k.data_missing ? { k: "dataMissing", n: k.data_missing } : null },
    { key: "comms", file: "supplier_communications.csv", rows: comms.length, synthetic: synthetic(comms), state: state(comms, ["comm_id", "order_line_id", "topic"], false), note: null },
    { key: "wc", file: "working_capital.csv", rows: wc.length, synthetic: synthetic(wc), state: wc.length ? w.state : "Missing", note: null },
  ];
}
