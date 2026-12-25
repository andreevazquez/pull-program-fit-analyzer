// Generated from js/service.js by scripts/build-skill.mjs. Edit the source, not this copy.
// Service level vs inventory, and the cash conversion cycle. Executive extensions built on analyze()
// results: they never change segment.py outputs. Pure functions, no DOM.
//
// Service frontier: the same target formula as computeTarget() in segment.js
//   target = max(z × sd × √(R+L) + max(avg × R, MOQ) / 2, floor_days × avg / 7)
// re-run with one z for every class, at several cycle service levels. "Cycle service level" is the
// chance of not running out in a replenishment cycle under normal demand; it is not fill rate.
//
// Cash conversion cycle (purchased material): CCC = DIO + DSO − DPO.
//   DIO from analyze() (inventory ÷ annual spend per day), DPO = payment terms weighted by spend
//   (suppliers.csv), DSO = a Policy assumption, because no receivables are in the files.

export const SERVICE_DEFAULTS = Object.freeze({
  dso_days: 45,            // days sales outstanding: an assumption, no receivables data in the files
  terms_target_days: 60,   // payment terms to negotiate toward; suppliers below it are the payables lever
});

export const SERVICE_LEVELS = [0.9, 0.95, 0.975, 0.99, 0.995];

const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);

// numpy-compatible rounding, same as segment.js (kept local so this module has no import cycle).
function rint(x) {
  const f = Math.floor(x), diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}
const npRound = (x, d = 0) => { const m = 10 ** d; return rint(x * m) / m; };

// Standard normal CDF (Abramowitz–Stegun 7.1.26 on erf, |error| < 1.5e-7).
export function normCdf(z) {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

// Inverse standard normal CDF (Acklam's rational approximation, relative error < 1.2e-9).
export function normInv(p) {
  if (!(p > 0 && p < 1)) return NaN;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - lo) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// Portfolio target inventory if every part used safety factor zOf(part). Same rounding as analyze().
export function inventoryAt(result, zOf) {
  let inv = 0, safety = 0, floorBound = 0;
  for (const p of result.analyzed) {
    const { R, L, cycle, floorQty } = p.calc;
    const ss = zOf(p) * p.sd_weekly * Math.sqrt(R + L);
    const target = npRound(Math.max(ss + cycle, floorQty), 0);
    inv += npRound(target * p.unit_cost_usd, 2);
    safety += ss * p.unit_cost_usd;
    if (floorQty > ss + cycle) floorBound++;
  }
  return { inv, safety, floorBound };
}

export function serviceFrontier(result, P, levels = SERVICE_LEVELS) {
  const points = levels.map((level) => {
    const z = normInv(level);
    return { level, z, ...inventoryAt(result, () => z) };
  });
  points.forEach((pt, i) => { pt.step = i ? pt.inv - points[i - 1].inv : 0; });
  const policy = inventoryAt(result, (p) => P.z[p.abc]);
  const classes = Object.fromEntries(["A", "B", "C"].map((k) => [k, { z: P.z[k], level: normCdf(P.z[k]),
    parts: result.analyzed.filter((p) => p.abc === k).length }]));
  // Spend-weighted service level the current Policy implies (for one marker on the curve).
  const spend = sum(result.analyzed, (p) => p.annual_spend);
  const implied = spend ? sum(result.analyzed, (p) => p.annual_spend * normCdf(P.z[p.abc])) / spend : NaN;
  const lo = points[0], hi = points[points.length - 1];
  return { points, policy: { ...policy, implied, classes }, n: result.analyzed.length,
    span: { from: lo.level, to: hi.level, extra: hi.inv - lo.inv } };
}

export function cashCycle(result, score, P) {
  const S = result.summary, perDay = S.annual_spend / 365;
  const known = score.rows.filter((g) => Number.isFinite(g.terms) && g.terms >= 0);
  const knownSpend = sum(known, (g) => g.spend);
  const dpo = knownSpend ? sum(known, (g) => g.spend * g.terms) / knownSpend : NaN;
  const dioNow = perDay > 0 ? S.inv_now / perDay : NaN, dioTarget = perDay > 0 ? S.inv_target / perDay : NaN;
  const below = known.filter((g) => g.terms < P.terms_target_days)
    .map((g) => ({ supplier: g.supplier, spend: g.spend, terms: g.terms, days: P.terms_target_days - g.terms, value: (g.spend / 365) * (P.terms_target_days - g.terms) }))
    .sort((a, b) => b.value - a.value);
  const dpoAfter = knownSpend ? sum(known, (g) => g.spend * Math.max(g.terms, P.terms_target_days)) / knownSpend : NaN;
  return {
    dio_now: dioNow, dio_target: dioTarget, dso: P.dso_days, dpo, dpo_after: dpoAfter,
    ccc_now: dioNow + P.dso_days - dpo, ccc_target: dioTarget + P.dso_days - dpo,
    ccc_after_terms: dioTarget + P.dso_days - dpoAfter,
    per_day: perDay,                       // cash per day of DIO or DPO, purchased material
    terms_coverage: S.annual_spend ? knownSpend / S.annual_spend : 0,
    terms_lever: below, terms_lever_value: sum(below, (x) => x.value),
  };
}
