# Methodology

Every rule the analyzer applies, with its default value and where it lives in the code. Each default can be changed in the **Policy** panel (Manager view); changing it recomputes everything in the browser.

`reference/segment.py` is the source of truth for sections 1–6. `js/segment.js` is a line-for-line port, and `test/check.mjs` checks that it reproduces `reference/expected_results.csv` on the sample. `test/policy.mjs` checks each rule at its boundaries on hand-built parts.

Notation: `avg` and `sd` are the mean and **population** standard deviation (ddof = 0) of the 26 weekly demand buckets. `R` is the review period and `L` the exposure lead time, both in weeks.

---

## 1. Data integrity

| Check | Effect | Code |
|---|---|---|
| Lead time missing | **Blocks** the part from segmentation | `js/segment.js` `analyze()` |
| Unit cost ≤ 0 or blank | **Blocks** | `js/segment.js` `analyze()` |
| No demand in 26 weeks | **Blocks** | `js/segment.js` `analyze()` |
| MOQ > 8 weeks of average demand (`moq_weeks_flag`) | Warning; the part is still analyzed | `js/segment.js` `analyze()` |
| Duplicate part number | Warning (app only, not in the Python) | `js/segment.js` `analyze()` |

Blocked parts are left out of the spend ranking, so they don't shift other parts' ABC class.

## 2. ABC by annual spend

```
annual_spend = avg × 52 × unit_cost
```

Parts are sorted by annual spend, descending. Each part gets the **cumulative share before it**, so the largest part always starts at 0%.

| Class | Rule | Default | Code |
|---|---|---|---|
| A | cumulative-before < `abc_a` | 80% | `js/segment.js` `analyze()` |
| B | cumulative-before < `abc_b` | 95% | `js/segment.js` `analyze()` |
| C | otherwise | | `js/segment.js` `analyze()` |
| Super A | cumulative-before < `super_a` | 50% | `js/segment.js` `analyze()` |

Using the share *before* the part means the part that crosses 80% is still A.

## 3. XYZ by demand variability

```
CV = sd / avg          zero_share = weeks with 0 demand / 26
```

| Class | Rule | Default | Code |
|---|---|---|---|
| Z | zero_share > `zero_share_z` **or** CV ≥ `cv_y` | 30%, 1.0 | `js/segment.js` `analyze()` |
| Y | CV ≥ `cv_x` | 0.5 | `js/segment.js` `analyze()` |
| X | otherwise | | `js/segment.js` `analyze()` |

## 4. Trend

Evaluated only when zero_share ≤ 30%, because intermittent parts have no meaningful trend (`js/segment.js` `analyze()`). The rule compares the mean of the last `trend_weeks` weeks with the mean of the first `trend_weeks` weeks.

| Trend | Rule | Default | Code |
|---|---|---|---|
| Ramp | last > `trend_up` × first | 1.5× | `js/segment.js` `analyze()` |
| Declining | last < `trend_down` × first | 0.5× | `js/segment.js` `analyze()` |
| Flat | otherwise | | |

`trend_weeks` defaults to 8.

## 5. Program assignment

The trend overrides the matrix (`js/segment.js` `recommend()`, `reference/segment.py` `recommend`).

| Condition | Program | Why |
|---|---|---|
| Ramp | MRP | Demand not stable yet; revisit after the ramp |
| Declining | MRP | EOL risk: don't ask a supplier to buffer it |
| AX, LT ≥ `vmi_lt_ax` (8 wks) | VMI | High spend, stable, long lead time: the supplier holds the pipeline |
| AX, shorter LT | CRP | High spend, stable, short lead time |
| AY, LT ≥ `vmi_lt_ay` (12 wks) | VMI | Moderate variability needs a longer LT to justify VMI |
| AY, shorter LT | CRP | |
| BX, unit cost < `kanban_max_cost` ($1) | Kanban | Mid spend, stable, cheap: two-bin |
| BX, unit cost ≥ $1 | CRP | |
| BY | CRP | |
| CX, CY | Kanban | Low spend: simplest control |
| AZ, BZ, CZ | MRP | Erratic or intermittent: pull would hide the risk |

## 6. Target inventory and days of supply

Code: `js/segment.js` `computeTarget()`.

| Program | R (weeks) | L (weeks) | Floor (days) |
|---|---|---|---|
| VMI | 1 | 2 | 14 |
| CRP | 1 | 2 | 14 |
| Kanban | 2 | 2 | 21 |
| MRP | 2 | the part's own lead time | 21 |

Under VMI, CRP and Kanban the plant is exposed only for `L`, because the supplier replenishes against consumption. Under MRP the plant carries the whole lead time.

The service factor `z` depends on the ABC class: A 1.65, B 1.65, C 2.05. C parts get the highest service level because their stock is cheap and a stockout of a cheap part stops the line just the same.

```
safety  = z × sd × √(R + L)                                  js/segment.js computeTarget()
cycle   = max(avg × R, MOQ) / 2                              js/segment.js computeTarget()
floor   = floor_days × avg / 7                               js/segment.js computeTarget()
target  = max(safety + cycle, floor), rounded to a unit      js/segment.js computeTarget()
DOS     = quantity ÷ (avg / 7)   (calendar days)             js/segment.js computeTarget()
```

The part drawer shows this calculation with the part's own numbers.

## 7. Excess and consignment

```
excess                 = max(0, on_hand − target × tolerance) × unit_cost      js/segment.js computeTarget()
consignment transfer   = max(0, target − lineside_days × avg/7) × unit_cost    js/segment.js computeTarget()
                         (VMI parts only, when consignment is on)
```

`tolerance` defaults to 1.20 and `lineside_days` to 2.

These two figures are never added together. Excess is right-sizing. Consignment moves ownership of stock to the supplier, so it is not a saving.

### How the cash figures tie

The app shows three one-time cash figures. Each is one step from the previous one. The bridge is computed in `js/v2.js` `cashBridge()`, shown under the Executive value pipeline, and checked in `test/v2.mjs`.

| Step | Sample |
|---|---|
| **Excess**: stock above target × 1.20 (Manager, Planner) | $2.66M |
| + tolerance band: stock between target and target × 1.20 | $0.24M |
| = gross release: every overstocked part brought to target | $2.90M |
| − build-up: stock to buy for parts below target | $0.63M |
| = **net working capital**: inventory now − target (Executive) | $2.27M |
| + MOQ and LT projects, which lower the target itself | $0.23M |
| = **value pipeline, one-time cash** | $2.50M |

## 8. Carrying cost

```
carrying cost avoided / yr = max(0, inventory now − inventory target) × carrying_rate     js/insights.js insights()
```

`carrying_rate` defaults to 25% a year (`js/insights.js` `INSIGHT_DEFAULTS`).

This is the recurring P&L number. It is kept apart from excess, which is one-time cash, and from consignment, which is an ownership transfer.

## 9. Stockout risk, E&O and rollout waves

Code: `js/insights.js`.

**Stockout risk** (`js/insights.js` `insights()`)
- Critical: on hand < safety stock.
- Watch: safety stock ≤ on hand < target.
- Build-up = (target − on hand) × cost.

**E&O exposure** (`js/insights.js` `insights()`)
- Formula: max(0, on hand − last-8-week run-rate × `eo_horizon_weeks` (26)) × cost.
- Applies only to Declining parts, or parts above `eo_dos_days` (180) days on hand.

**Waves** (`js/insights.js` `insights()`)
- Wave 1: everything that needs no supplier agreement (Kanban, back to MRP, right-size in place).
- VMI/CRP changes are grouped by supplier, ranked by spend. Suppliers whose cumulative share before them is below `wave2_share` (70%) go to Wave 2; the rest go to Wave 3.

## 10. Pipeline coverage (expedites)

Code: `js/v2.js` `pipeline()`.

```
projected[k] = on_hand + open PO (from its due week) − cumulative forecast,   k = 1..13
```

| Status | Rule | Planner action |
|---|---|---|
| Escalate | first short week ≤ lead time (`js/v2.js` `pipeline()`) | **Expedite**: a new PO can't arrive in time |
| Watch | short only after the lead time (`js/v2.js` `pipeline()`) | **Place PO** by week = first short week − LT |
| Forecast flag | avg(next 13) ÷ avg(last 8 actual) > 1.5 or < 0.6 | **Check forecast** |

A part can be short in the pipeline and in excess at the same time. The two measures look at different things:
- Excess compares today's stock with a target sized on the 26-week average under the *recommended* program.
- The shortage comes from today's supply plan: the open PO, the current lead time and the 13-week forecast.

The Planner detail line spells out this timing split, so nobody cancels the order that covers the shortage (`js/layers.js` `plannerActions()`).

## 11. MOQ and lead-time opportunities

Code: `js/v2.js` `opportunities()`.

**MOQ**
- Applies when MOQ > `moq_opp_weeks` (4) × avg.
- Value = max(0, MOQ/2 − avg × R/2) × cost: the cycle stock the MOQ adds.

**Lead time**
- Applies to A or Super A parts with LT > `lt_opp_min_weeks` (12).
- Safety stock z × sd × √(R + LT) is recomputed with LT − `lt_cut_weeks` (4).
- Under MRP the plant holds that buffer, so the cut frees plant cash. Under VMI/CRP the supplier holds it: it is a negotiating point, not plant cash.

## 12. Freshness rule

Code: `js/freshness.js`. The analysis date is fixed at 2026-11-04 (`js/freshness.js` `ANALYSIS_DATE`).

**Date code**
- Format YYWW, read as ISO week WW of 20YY (`js/freshness.js` `parseDateCode()`).
- Manufacture date = Monday of that week.

**Rule**
- The supplier's `freshness_rule_months` (`data/suppliers.csv`).
- If the supplier has no rule: `fresh_default_rule_months` (24) (`js/freshness.js` `freshness()`).

**Outcomes**

| Outcome | Rule | Code |
|---|---|---|
| **Claimable** (supplier's responsibility) | received after manufacture + rule + `fresh_grace_months` (0) | `js/freshness.js` `freshness()` |
| **Internal aging** (ours, never a claim) | fresh at receipt, past the rule today | `js/freshness.js` `freshness()` |
| **Invalid** | bad date code, bad received date, date code after receipt, or part not in the parts file | `js/freshness.js` `freshness()` |

## 13. Exceptions: severity and escalation

Code: `js/exceptions.js` `severityOf()`.

**Severity for supply kinds**

| Severity | Rule |
|---|---|
| Critical | hit within `exc_now_weeks` (2), or inside the lead time and ≥ `exc_big_value` ($100k) |
| High | inside the lead time, or ≥ $100k |
| Medium | has a value |
| Low | otherwise |

Other kinds of impact use value only.

**SLA by severity:** 1, 3, 10 and 20 days.

**Escalation past SLA** (`js/exceptions.js` `exceptions()`)
- A planner item goes to the manager, and to the executive past twice its SLA.
- A manager item goes to the executive.

**Counts across views**
- The Manager tab and the Executive card count the whole open queue.
- The Planner tab counts only planner-owned items.
- The Planner's *This week* list has one row per part, not one per exception.

## 14. Executive roll-up

Code: `js/v2.js` `turns()`, `dio()`.

```
turns = annual spend ÷ inventory
DIO   = inventory ÷ (annual spend / 365)
```

The value pipeline subtotals each type of value separately and never adds them into one number. The types are cash one-time, P&L per year, recovery, ownership transfer and risk.

### Service level vs inventory

Code: `js/service.js` `serviceFrontier()`, `inventoryAt()`; Story card in `js/story.js`, table in `js/service-view.js`; checked in `test/service.mjs`.

The same target formula as section 6, re-run with one safety factor for every part at cycle service levels of 90, 95, 97.5, 99 and 99.5%:

```
z(level) = inverse standard normal of the level        (95% → 1.645, 99% → 2.326)
target   = max(z × sd × √(R+L) + max(avg × R, MOQ) / 2, floor_days × avg / 7)
```

R, L and the floor come from each part's recommended program, so only z changes along the curve. With the Policy's own z by class, the formula gives exactly the target inventory of section 6 (the test checks this to the cent). The marker on the curve is the spend-weighted service level the Policy implies (Φ(z) per part). Sample, default Policy: 95% → $2.45M, 99% → $2.92M (+19%); the Policy sits at about 95.2%. Each extra point costs more than the one before ($46k, $84k, $175k, $363k per point).

Cycle service level is the chance of not running out in a replenishment cycle under normal demand. It is not fill rate: the files have no order history. Floors bind on many parts at low z, which flattens the low end of the curve.

### Cash conversion cycle

Code: `js/service.js` `cashCycle()`; Executive card in `js/service-view.js`; checked in `test/service.mjs`.

```
CCC = DIO + DSO − DPO          (purchased material)
DIO = inventory ÷ (annual spend / 365)
DPO = payment_terms_days from suppliers.csv, weighted by annual spend
DSO = Policy assumption dso_days (default 45): no receivables in the files
```

Payables lever: suppliers below `terms_target_days` (default 60). Value = annual spend ÷ 365 × (target − terms), one-time cash. It is a negotiating point that moves cost to the supplier, not a plant saving, so it is shown apart and never enters the value pipeline. A supplier at 0 days is shown as paid in advance. Sample: CCC 51 → 27 days, $95k per day; three suppliers below 60 days, $1.52M.

## 15. Supplier delay what-if

Code: `js/whatif.js` `delayScenario()`. Shown in Manager → Pipeline.

- Applies to the chosen supplier's parts (or one part) that have an open PO due inside the 13 weeks.
- The PO due week moves out by the delay. A PO pushed past week 13 leaves the horizon.
- `pipeline()` (section 10) reruns on those parts before and after the delay.

| Impact | Rule | Action |
|---|---|---|
| New expedite | Escalate after, not before | Expedite or second-source (MLCC parts link to the MLCC Alternate Finder) |
| Deeper shortage | Escalate before and after, larger shortage value | Expedite or second-source |
| Order now | Covered before, Watch after | Place PO by the order-by week |
| Shorter cover | Watch before and after, earlier first short week | Watch |
| No change | otherwise | |

Added value at risk = Σ max(0, shortage value after − before). Shortage value is the worst shortfall inside the lead time × unit cost, as in section 10.

## 16. VMI / CRP proposal draft

Code: `js/proposal.js` `proposal()`. Shown in Manager → Suppliers.

Lines: the supplier's parts recommended for VMI or CRP. For each:

```
min = safety stock                                   (section 6)
max = max(safety stock + max(avg × R, MOQ), target)  one full review cycle or the MOQ above min
```

Asks, from the scorecard (section 11 for the lead time):

| Ask | When |
|---|---|
| VMI agreement | VMI parts and no `vmi_agreement` |
| EDI | supplier without `edi_enabled` |
| Consignment | VMI parts and consignment on |
| Lead-time cut | parts in the LT opportunity list where the supplier holds the buffer |
| OTD recovery | `otd_pct` below `exc_otd_min` (90%) |
| Hub renewal | hub contract ending within `hub_warn_months` |

The proposal is a draft. Its status (Draft → Reviewed → Sent) lives in the session only, and Sent needs Reviewed first.

## 17. Data readiness and input headers

**Readiness** (`js/readiness.js` `readiness()`)
- Each file is **Ready** (every row matches the parts file), **Partial** (some rows can't be used) or **Missing**.
- For parts, Partial means some parts are blocked by data.
- Each file lists the views it feeds. A view shows as not running when its file is missing.

**Headers** (`js/headers.js`)
- Matching ignores case, spaces, dashes and dots.
- Common ERP export names map to the canonical columns: Item → part_number, Vendor → supplier, Qty On Hand → on_hand_qty, Standard Cost → unit_cost_usd, Min Order Qty → moq, Week 1 → w01.
- A lead time in days is divided by 7.
- A canonical column, when present, always wins over an alias.

## 18. Claude skill

`claude-skill/pull-program-fit/` runs the same engine from the command line. `scripts/engine/` is a copy of the `js/` modules, generated by `scripts/build-skill.mjs`. `test/skill.mjs` checks that:
- the copy is current;
- the CLI reproduces `reference/expected_results.csv`;
- ERP-style headers give the same recommendations.
