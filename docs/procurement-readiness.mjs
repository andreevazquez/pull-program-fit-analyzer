import { serviceKpis, workingCapital } from "../js/procurement.js?v=108";

const asOf = "2026-11-04";
const parseCsv = (text) => {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const flushCell = () => { row.push(cell); cell = ""; };
  const flushRow = () => { if (row.some((v) => v !== "")) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i], next = text[i + 1];
    if (ch === '"' && quoted && next === '"') { cell += '"'; i += 1; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) flushCell();
    else if ((ch === "\n" || ch === "\r") && !quoted) { if (ch === "\r" && next === "\n") i += 1; flushCell(); flushRow(); }
    else cell += ch;
  }
  if (cell || row.length) { flushCell(); flushRow(); }
  const [head, ...body] = rows;
  return body.map((values) => Object.fromEntries(head.map((key, i) => [key, values[i] ?? ""])));
};

const read = (path) => fetch(`../data/${path}`).then((r) => { if (!r.ok) throw new Error(path); return r.text(); }).then(parseCsv);
const cards = document.querySelectorAll("#procurementReadiness .readiness-card");
const lang = document.documentElement.lang === "en";
const unavailable = () => {
  if (cards[0]) { cards[0].querySelector("strong").textContent = "OTIF · unavailable"; cards[0].querySelector("small").textContent = lang ? "Synthetic · source data unavailable." : "Synthetic · datos fuente no disponibles."; }
  if (cards[1]) { cards[1].querySelector("strong").textContent = "Unit fill · unavailable"; cards[1].querySelector("small").textContent = lang ? "Synthetic · source data unavailable." : "Synthetic · datos fuente no disponibles."; }
  if (cards[2]) { cards[2].querySelector("strong").textContent = "CCC · unavailable"; cards[2].querySelector("small").textContent = lang ? "Synthetic · source data unavailable." : "Synthetic · datos fuente no disponibles."; }
};
const render = (orders, wc) => {
  if (cards[0]) {
    const k = orders ? serviceKpis(orders, { asOf }) : null;
    const otif = k?.otif_pct == null ? "unavailable" : `${k.otif_pct.toFixed(1)}%`;
    cards[0].querySelector("strong").textContent = `OTIF · ${otif}`;
    cards[0].querySelector("small").textContent = k ? (lang ? `Synthetic · ${k.otif_lines}/${k.measured} lines OTIF; ${k.data_missing} excluded for missing or future data.` : `Synthetic · ${k.otif_lines}/${k.measured} líneas OTIF; ${k.data_missing} excluidas por data missing o futura.`) : (lang ? "Synthetic · source data unavailable." : "Synthetic · datos fuente no disponibles.");
  }
  if (cards[1]) {
    const k = orders ? serviceKpis(orders, { asOf }) : null;
    const unit = k?.unit_fill_pct == null ? "unavailable" : `${k.unit_fill_pct.toFixed(1)}%`;
    const line = k?.line_fill_pct == null ? "unavailable" : `${k.line_fill_pct.toFixed(1)}%`;
    const late = k?.late_rate_pct == null ? "unavailable" : `${k.late_rate_pct.toFixed(1)}%`;
    const coverage = k?.promise_coverage_pct == null ? "unavailable" : `${k.promise_coverage_pct.toFixed(1)}%`;
    cards[1].querySelector("strong").textContent = `Unit fill · ${unit}`;
    cards[1].querySelector("small").textContent = k ? `Synthetic · Line fill ${line}; late delivery ${late}; promise coverage ${coverage}.` : (lang ? "Synthetic · source data unavailable." : "Synthetic · datos fuente no disponibles.");
  }
  if (cards[2]) {
    const c = wc ? workingCapital(wc) : null;
    const ccc = c?.ccc == null ? "unavailable" : `${c.ccc.toFixed(1)} ${lang ? "days" : "días"}`;
    cards[2].querySelector("strong").textContent = `CCC · ${ccc}`;
    cards[2].querySelector("small").textContent = !c ? (lang ? "Synthetic · source data unavailable." : "Synthetic · datos fuente no disponibles.") : c.ccc == null ? (lang ? "Synthetic · DSO and DPO are required." : "Synthetic · se requieren DSO y DPO.") : `Synthetic · DIO ${c.dio.toFixed(1)} · DSO ${c.dso.toFixed(1)} · DPO ${c.dpo.toFixed(1)}.`;
  }
};

let orders = null, wc = null;
const renderCurrent = () => render(orders, wc);
read("procurement_order_lines.csv").then((value) => { orders = value; renderCurrent(); }).catch(() => { orders = null; renderCurrent(); });
read("working_capital.csv").then((value) => { wc = value; renderCurrent(); }).catch(() => { wc = null; renderCurrent(); });
