// Checks for js/procurement.js: OTIF, fill rates, late rate, promise coverage, procurement exceptions, DIO/DSO/DPO/CCC.
// Usage: node test/procurement.mjs   (exit code 0 = pass)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { serviceKpis, bySupplier, bySupplierPeriod, procurementExceptions, exceptionTotals, workingCapital, procurementReadiness, COMM_TOPICS } from "../js/procurement.js?v=108";
import { parseCSV } from "./csv.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => parseCSV(readFileSync(join(root, f), "utf8"));
const orders = read("data/procurement_order_lines.csv"), comms = read("data/supplier_communications.csv");
const wc = read("data/working_capital.csv"), parts = read("data/sample_parts.csv"), suppliers = read("data/suppliers.csv");

let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.error("FAIL", m); } };
const near = (a, b, m, tol = 0.01) => ok(a != null && Math.abs(a - b) <= tol, `${m}: got ${a}, want ${b}`);

// 1. Hand-built boundaries
const L = (id, promise, actual, ord, del, extra = {}) => ({ order_line_id: id, order_date: "2026-09-01", supplier: "S", part_number: "P", promise_date: promise, actual_delivery_date: actual, ordered_qty: ord, promised_qty: ord, delivered_qty: del, unit_cost_usd: 2, status: actual ? "Closed" : "Open", ...extra });
{
  const k = serviceKpis([L("a", "2026-10-01", "2026-10-01", 10, 10), L("b", "2026-10-01", "2026-10-02", 10, 10), L("c", "2026-10-01", "2026-09-30", 10, 5), L("d", "2026-10-01", "", 10, 0), L("e", "", "", 10, 0), L("f", "2026-12-01", "", 10, 0)]);
  ok(k.due === 4 && k.measured === 3 && k.data_missing === 1, "due/measured/data_missing on boundaries");
  near(k.otif_pct, 100 / 3, "OTIF: on promise day counts, a day late fails, short fails");
  near(k.late_rate_pct, 100 / 3, "late rate");
  near(k.line_fill_pct, 50, "line fill uses all due lines");
  near(k.unit_fill_pct, 25 / 40 * 100, "unit fill uses all due quantities");
  near(k.promise_coverage_pct, 200 / 3, "promise coverage over open lines");
  const z = serviceKpis([]);
  ok(z.otif_pct === null && z.unit_fill_pct === null && z.promise_coverage_pct === null, "empty input gives null, not 0 or 100");
  ok(serviceKpis([L("bad", "2026-02-31", "2026-03-01", 1, 1)]).due === 0, "impossible ISO date is rejected");
}

// 2. Sample expected values
const k = serviceKpis(orders);
ok(k.lines === 24 && k.due === 22 && k.measured === 21 && k.data_missing === 1, `sample counts ${JSON.stringify(k)}`);
near(k.otif_pct, 15 / 21 * 100, "sample OTIF");
near(k.line_fill_pct, 18 / 22 * 100, "sample line fill uses all due lines");
near(k.late_rate_pct, 5 / 21 * 100, "sample late rate");
near(k.promise_coverage_pct, 2 / 3 * 100, "sample promise coverage");
ok(k.unit_fill_pct > 90 && k.unit_fill_pct < 100, "sample unit fill includes overdue open quantities");
const historical = serviceKpis([L("future", "2026-10-01", "2026-11-10", 10, 10)]);
ok(historical.measured === 0 && historical.open_lines === 1 && historical.data_missing === 1 && historical.unit_fill_pct === 0 && historical.line_fill_pct === 0, "future delivery is excluded from historical snapshot");
const badQty = serviceKpis([L("bad-qty", "2026-10-01", "2026-10-01", -1, 2)]);
ok(badQty.measured === 0 && badQty.unit_fill_pct === null && badQty.line_fill_pct === null, "invalid quantities are excluded from KPI denominators");
const noPromised = serviceKpis([L("no-promised", "2026-10-01", "2026-10-01", 10, 8, { promised_qty: "" })]);
ok(noPromised.unit_fill_pct === 80 && noPromised.line_fill_pct === 0, "fill rate remains computable without promised quantity");
const sup = bySupplier(orders);
ok(sup[0].otif_pct <= sup[sup.length - 1].otif_pct, "supplier list sorted worst OTIF first");
ok(sup.reduce((a, x) => a + x.measured, 0) === k.measured, "supplier rows add up to total measured lines");
const byPeriod = bySupplierPeriod(orders);
ok(byPeriod.length > 4 && byPeriod.every((x) => x.supplier && /^\d{4}-\d{2}$/.test(x.period)), "OTIF is available by supplier and period");
ok(byPeriod.reduce((a, x) => a + x.due, 0) === k.due, "supplier-period rows add up to due lines");

// 3. Exceptions and communications evidence
const ex = procurementExceptions(orders, comms, { parts, suppliers });
const count = (t) => ex.filter((x) => x.type === t).length;
ok(ex.length === 15, `15 exceptions, got ${ex.length}`);
ok(count("late_delivery") === 5 && count("partial_delivery") === 3 && count("missing_promise") === 1 && count("past_due_open") === 1 && count("price_variance") === 2, "exception types");
ok(count("unknown_part") === 1 && count("unknown_supplier") === 1 && count("supplier_mismatch") === 1, "data exceptions on OL-0023/OL-0024");
ok(ex.every((x) => typeof x.impact_usd === "number" && typeof x.working_capital_usd === "number"), "impact_usd and working_capital_usd both present");
const tot = exceptionTotals(ex);
ok(!("total_usd" in tot) && Object.keys(tot).join() === "count,impact_usd,working_capital_usd", "totals keep the two value kinds apart");
const ol11 = ex.find((x) => x.order_line_id === "OL-0011" && x.type === "partial_delivery");
ok(ol11 && ol11.evidence_state === "Supplier evidence" && ol11.comm_ids.includes("COM-0005"), "OL-0011 linked to supplier evidence");
const ol14 = ex.find((x) => x.type === "missing_promise");
ok(ol14.order_line_id === "OL-0014" && ol14.evidence_state === "Followed up, no evidence", "OL-0014 followed up without promise");
ok(ex.find((x) => x.order_line_id === "OL-0009" && x.type === "late_delivery").evidence_state === "No follow-up", "OL-0009 late with no follow-up");
const badCost = procurementExceptions([L("bad-cost", "2026-10-01", "2026-10-01", 10, 10, { unit_cost_usd: "" })], [], { parts: [{ part_number: "P", supplier: "S", unit_cost_usd: "2" }], suppliers: [{ supplier: "S" }] });
ok(badCost.some((x) => x.type === "invalid_unit_cost") && !badCost.some((x) => x.type === "price_variance"), "missing unit cost is a data exception, not fabricated price variance");
const badQuantityEx = procurementExceptions([L("bad-qty", "2026-10-01", "2026-10-01", -1, 2)], [], { parts: [{ part_number: "P", supplier: "S", unit_cost_usd: "2" }], suppliers: [{ supplier: "S" }] });
ok(badQuantityEx.some((x) => x.type === "invalid_quantity") && !badQuantityEx.some((x) => x.type === "partial_delivery"), "invalid quantity is a data exception, not an operational delivery failure");
const badDateEx = procurementExceptions([L("bad-date", "2026-10-01", "2026-08-31", 10, 10)], [], { parts: [{ part_number: "P", supplier: "S", unit_cost_usd: "2" }], suppliers: [{ supplier: "S" }] });
ok(badDateEx.some((x) => x.type === "invalid_delivery_date") && !badDateEx.some((x) => x.type === "late_delivery"), "delivery before order is a data exception, not an on-time delivery");
ok(JSON.stringify(procurementExceptions(orders, comms, { parts, suppliers })) === JSON.stringify(ex), "deterministic");

// 4. Communications dataset: synthetic, local, no addresses, every link resolves
const lineIds = new Set(orders.map((r) => r.order_line_id));
ok(comms.length >= 10 && comms.every((c) => c.synthetic === "true"), "communications all synthetic:true");
ok(comms.every((c) => !/@|mailto:|https?:/i.test(Object.values(c).join(" "))), "no email addresses or URLs in communications");
ok(comms.every((c) => lineIds.has(c.order_line_id) && COMM_TOPICS.includes(c.topic)), "every communication links to an order line and a known topic");
ok(COMM_TOPICS.every((t) => comms.some((c) => c.topic === t)), "every topic represented");
ok(comms.every((c) => { const o = orders.find((r) => r.order_line_id === c.order_line_id); return o.supplier === c.supplier && o.po_number === c.po_number && o.part_number === c.part_number; }), "communication supplier/PO/part match the order line");

// 5. Working capital
const w = workingCapital(wc);
near(w.dio, 13950000 / 104000000 * 365, "DIO");
near(w.dso, 19850000 / 122400000 * 365, "DSO");
near(w.dpo, 17000000 / 104000000 * 365, "DPO");
near(w.ccc, w.dio + w.dso - w.dpo, "CCC = DIO + DSO - DPO");
ok(w.state === "Ready" && w.period === "2026-Q3", "working capital Ready at latest period");
const noAp = workingCapital(wc.map((r) => ({ ...r, accounts_payable_usd: "" })));
ok(noAp.ccc === null && noAp.dpo === null && noAp.dio != null && noAp.state === "Partial", "CCC unavailable without DPO; never CCC = DIO");
ok(workingCapital([]).state === "Missing", "no file -> Missing");

// 6. Readiness
const rd = procurementReadiness({ orders, comms, wc });
ok(rd.map((r) => r.state).join() === "Partial,Ready,Ready", `readiness states ${rd.map((r) => r.state)}`);
ok(rd.every((r) => r.synthetic), "sample flagged synthetic");
ok(procurementReadiness({}).every((r) => r.state === "Missing"), "no files -> all Missing");
ok(procurementReadiness({ orders: [orders[0], orders[0]], comms, wc })[0].state === "Partial", "duplicate order lines make readiness Partial");

if (fail) { console.error(`${fail} procurement check(s) failed`); process.exit(1); }
console.log(`procurement OK: OTIF ${k.otif_pct.toFixed(1)}%, line fill ${k.line_fill_pct.toFixed(1)}%, late ${k.late_rate_pct.toFixed(1)}%, ${ex.length} exceptions, CCC ${w.ccc.toFixed(1)} days`);
