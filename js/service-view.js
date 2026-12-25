// Presentation for js/service.js: the service-step table (Story card) and the cash conversion cycle card (Executive).
// Render functions return HTML strings. No computation beyond presentation.
import { esc, fmtN, fmtM, fmtPct } from "./format.js?v=119";
import { t } from "./i18n.js?v=119";

const lvl = (x) => fmtPct(x, x * 1000 % 10 ? 1 : 0); // 97.5%, 99.5%, 95%
const th = (k, n, vars) => `<th${n ? ' class="n"' : ""}>${t(k, vars)}</th>`;

// Cost of each service step, for the Story card (js/story.js draws the chart).
export function serviceTable(F) {
  const pts = F.points;
  const rows = pts.map((p, i) => {
    const prev = pts[i - 1], perPt = prev ? p.step / ((p.level - prev.level) * 100) : NaN;
    return `<tr><td>${lvl(p.level)}</td><td class="n">${fmtN(p.z, 2)}</td><td class="n"><b>${fmtM(p.inv)}</b></td><td class="n">${fmtM(p.safety)}</td>
      <td class="n">${prev ? "+" + fmtM(perPt) : "—"}</td><td class="n">${fmtN(p.floorBound)}</td></tr>`;
  }).join("");
  return `<div class="table-wrap story-table"><table class="grid"><thead><tr>${th("svc.level")}${th("svc.z", 1)}${th("svc.inv", 1)}${th("svc.safety", 1)}${th("svc.perPt", 1)}${th("svc.floors", 1)}</tr></thead>
      <tbody>${rows}</tbody></table></div>
    <p class="hint small">${t("svc.note", { n: fmtN(F.policy.floorBound), N: fmtN(F.n) })}</p>`;
}

export function renderCashCycleCard(K, P) {
  if (!Number.isFinite(K?.dio_now)) return "";
  const d = (v) => (Number.isFinite(v) ? fmtN(v, 0) : "—");
  const row = (op, label, now, tgt, note, cls = "") => `<tr class="${cls}"><td class="nowrap">${op}</td><td>${label}</td><td class="n">${d(now)}</td><td class="n">${d(tgt)}</td><td class="muted small">${note}</td></tr>`;
  const lever = K.terms_lever.slice(0, 3).map((x) => t(x.terms > 0 ? "ccc.leverItem" : "ccc.leverPrepay", { s: esc(x.supplier), d0: d(x.terms), v: fmtM(x.value) })).join("; ");
  return `<article class="card story-card" id="cccCard">
    <div class="story-card-head"><div class="eyebrow">${t("ccc.eyebrow")}</div></div>
    <h2 class="headline">${t("ccc.head", { a: d(K.ccc_now), b: d(K.ccc_target), v: fmtM(K.per_day) })}</h2>
    <div class="table-wrap story-table"><table class="grid bridge ccc"><thead><tr><th></th>${th("bridge.step")}${th("ccc.now", 1)}${th("ccc.target", 1)}${th("bridge.what")}</tr></thead><tbody>
      ${row("", t("ccc.dio"), K.dio_now, K.dio_target, t("ccc.dioNote"))}
      ${row("+", t("ccc.dso"), K.dso, K.dso, t("ccc.dsoNote"))}
      ${row("−", t("ccc.dpo"), K.dpo, K.dpo, t("ccc.dpoNote", { c: fmtPct(K.terms_coverage) }))}
      ${row("=", t("ccc.ccc"), K.ccc_now, K.ccc_target, t("ccc.cccNote"), "sub")}
    </tbody></table></div>
    <p class="hint">${K.terms_lever.length ? t("ccc.lever", { n: K.terms_lever.length, td: P.terms_target_days, v: fmtM(K.terms_lever_value), c: d(K.ccc_after_terms), list: lever }) : t("ccc.leverNone", { td: P.terms_target_days })}</p>
  </article>`;
}
