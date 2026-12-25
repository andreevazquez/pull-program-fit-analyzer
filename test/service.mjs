// Checks for js/service.js: service level vs inventory frontier and the cash conversion cycle.
// Usage: node test/service.mjs   (exit code 0 = pass)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { analyze, clonePolicy } from "../js/segment.js?v=119";
import { freshness } from "../js/freshness.js?v=119";
import { scorecard, dio } from "../js/v2.js?v=119";
import { serviceFrontier, cashCycle, inventoryAt, normInv, normCdf, SERVICE_LEVELS } from "../js/service.js?v=119";
import { parseCSV } from "./csv.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => parseCSV(readFileSync(join(root, f), "utf8"));
const parts = read("data/sample_parts.csv"), sup = read("data/suppliers.csv"), lots = read("data/inventory_lots.csv");
let failures = 0;
const check = (label, ok, detail = "") => { console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${!ok && detail ? `  (${detail})` : ""}`); if (!ok) failures++; };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

console.log("Normal distribution:");
check("z(95%) = 1.6449", near(normInv(0.95), 1.644854, 1e-5));
check("z(99%) = 2.3263", near(normInv(0.99), 2.326348, 1e-5));
check("z(1%) = −2.3263 (lower tail branch)", near(normInv(0.01), -2.326348, 1e-5));
check("Φ(1.65) = 95.05%", near(normCdf(1.65), 0.950529, 1e-5));
check("Φ(z(p)) round-trips", SERVICE_LEVELS.every((p) => near(normCdf(normInv(p)), p, 1e-6)));
check("out-of-range probability is NaN", Number.isNaN(normInv(0)) && Number.isNaN(normInv(1)));

function run(label, tweak, expect = {}) {
  const P = clonePolicy(); tweak?.(P);
  const res = analyze(parts, P), F = freshness(lots, sup, res.parts, P), score = scorecard(res, sup, F, P);
  const SF = serviceFrontier(res, P), K = cashCycle(res, score, P);
  console.log(`${label}:`);
  check("Policy point reproduces analyze() target inventory to the cent", near(SF.policy.inv, res.summary.inv_target, 0.005), `${SF.policy.inv} vs ${res.summary.inv_target}`);
  check("inventory rises with service level", SF.points.every((p, i, a) => !i || p.inv >= a[i - 1].inv));
  check("safety stock rises with service level", SF.points.every((p, i, a) => !i || p.safety > a[i - 1].safety));
  check("floor-bound parts never increase with service", SF.points.every((p, i, a) => !i || p.floorBound <= a[i - 1].floorBound));
  check("steps add up to the span", near(SF.points.reduce((t, p) => t + p.step, 0), SF.span.extra, 0.01));
  const flat = inventoryAt(res, () => 0);
  check("z = 0 leaves only cycle stock and floors (below every point)", SF.points.every((p) => p.inv >= flat.inv) && flat.safety === 0);
  check("implied service level sits between the class levels", SF.policy.implied >= Math.min(...Object.values(SF.policy.classes).map((c) => c.level)) - 1e-9
    && SF.policy.implied <= Math.max(...Object.values(SF.policy.classes).map((c) => c.level)) + 1e-9);
  check("CCC = DIO + DSO − DPO (now and target)", near(K.ccc_now, K.dio_now + K.dso - K.dpo, 1e-9) && near(K.ccc_target, K.dio_target + K.dso - K.dpo, 1e-9));
  check("DIO matches the executive roll-up", near(K.dio_now, dio(res.summary.annual_spend, res.summary.inv_now), 1e-9));
  check("terms lever only lists suppliers below the target", K.terms_lever.every((x) => x.terms < P.terms_target_days && x.value > 0));
  check("terms lever never shortens DPO", K.dpo_after >= K.dpo - 1e-9 && K.ccc_after_terms <= K.ccc_target + 1e-9);
  check("a day of DIO is worth annual spend ÷ 365", near(K.per_day * 365, res.summary.annual_spend, 0.01));
  for (const [k, v] of Object.entries(expect)) check(`${k} ≈ ${v[0]}`, near(k.split(".").reduce((o, x) => o[x], { SF, K }), v[0], v[1]), String(k.split(".").reduce((o, x) => o[x], { SF, K })));
  return { SF, K };
}

const base = run("Default policy", null, {
  "SF.points.1.inv": [2448716, 1], "SF.points.3.inv": [2920278, 1], "SF.policy.floorBound": [89, 0],
  "K.dpo": [44.03, 0.01], "K.ccc_now": [50.87, 0.01], "K.ccc_target": [26.95, 0.01], "K.terms_lever_value": [1516384, 1],
});
console.log(`  → 95% ${Math.round(base.SF.points[1].inv)} | 99% ${Math.round(base.SF.points[3].inv)} | CCC ${base.K.ccc_now.toFixed(1)} → ${base.K.ccc_target.toFixed(1)} d`);
run("Higher z, DSO 60, terms target 30", (P) => { P.z = { A: 2.33, B: 2.05, C: 1.65 }; P.dso_days = 60; P.terms_target_days = 30; });
run("Consignment off, MRP floors 35 days", (P) => { P.consignment = false; P.floor_days.MRP = 35; });

console.log(failures ? `\n${failures} service check(s) FAILED` : "\nAll service checks passed");
process.exit(failures ? 1 : 0);
