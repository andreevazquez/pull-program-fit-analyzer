# Pull Program Fit Analyzer: review and audit document

[Español](PROJECT_REVIEW.es.md)

**Date:** 2026-11-27 · **Version:** v27 (verified local release; commit and remote deployment pending) · **Author:** Ricardo Vázquez ([LinkedIn](https://www.linkedin.com/in/ricardovazquez88)) · **License:** MIT

| | |
|---|---|
| Site | https://andreevazquez.github.io/pull-program-fit-analyzer/ (Cloudflare mirror: https://pull-program-fit-analyzer.ricardovazqueztovar.workers.dev/) |
| Repository | https://github.com/andreevazquez/pull-program-fit-analyzer |
| Data | **Synthetic only.** Part numbers, manufacturers and suppliers are fictional. |

---

## 1. What it is

A decision tool for whoever owns purchasing policy at an electronics manufacturing (EMS) plant. It takes a list of purchased components with 26 weeks of demand and recommends which pull program each part belongs in: **VMI/SMI, CRP, Kanban, or stay in MRP**.

For each part it gives:
- the target days of supply (DOS);
- how much inventory the change frees up;
- the reason for the recommendation, defensible line by line.

The point: **pull programs are a portfolio decision, and the policy is explicit and adjustable.**

The same engine is used in three ways:
- A static **web app** with role views (Executive, Manager, Planner).
- A **Claude skill** that runs the engine on an ERP export.
- A **planning agent over MCP** that calls the engine as tools and writes a recommendation memo, and a command-line **three-role crew** (Supply Risk, Planning Decision, Audit) that adds local document retrieval and a deterministic audit.

## 2. Objectives and audience

| Objective | How it is met |
|---|---|
| Show supply chain business knowledge in EMS | ABC×XYZ rules, trend, lead time, MOQ, safety stock and DOS. Exceptions, lot freshness, pipeline coverage and VMI/CRP proposals. |
| Defensible decisions | Each recommendation comes with its reason and a step-by-step calculation with real numbers. |
| Explicit policy | Every parameter can be edited in the Policy panel, and everything recomputes instantly. |
| Demo for professional conversations | Reviewed by VPs who know the business and are not technical, and by certified Claude Code architects. |
| Professional and safe to share | No backend; synthetic data; CSP, SRI, input validation, CI tests and no secrets in the repo. |

## 3. Scope built

| Version | Date | What it adds |
|---|---|---|
| v1 | 2026-11-04 | Segmentation and sizing engine, KPI summary, ABC×XYZ matrix, program migration, parts table, part detail, data integrity, supplier view, CSV export. |
| v1.1 | 2026-11-04 to 11-09 | Story view and PowerPoint deck. Carrying cost, stockout risk, E&O, rollout waves, scenarios. Supplier impact view (sell-in vs sell-through). Role layers. 13-week pipeline coverage, supplier scorecard, MOQ and LT, executive roll-up and cash bridge. Freshness claims. Exceptions inbox with supply events. EN/ES. Security and performance hardening. |
| v1.2 | 2026-11-14 | Inspired by Claude for Manufacturing (not an official integration): supplier delay what-if, VMI/CRP proposal draft with review before sending, data readiness (which analyses your files can run), ERP header aliases, and the engine packaged as a Claude skill. |
| v1.3 | 2026-11-26 | MCP server with 7 tools and a minimal planning agent on Claude Haiku 5.5, plus an offline mode. One-page architecture (EN/ES). |
| v1.4 | 2026-11-26 | Command-line planning crew (Supply Risk, Planning Decision, Audit) with typed handoffs, local document retrieval over fictional documents, and a deterministic audit. Not in the web app. Live mode tested on scripted models only. |
| v1.5 | 2026-12-24 | Service level vs inventory curve (Story card, in the deck): the target formula re-run at 90–99.5% cycle service, with the Policy marked. Cash conversion cycle card (DIO + DSO − DPO) with the payables lever kept apart from plant value. Both also in the MCP `portfolio_summary`. Numeric columns align right in every table. |

Out of scope by decision: supplier capacity, multi-site, forecast vs actual, login, and persistence beyond the session.

## 4. Architecture

```mermaid
flowchart TB
  subgraph Engine["Planning engine (js/, pure ES modules, no DOM)"]
    SEG["segment.js<br/>ABC/XYZ, trend, program rule, sizing"]
    EXT["insights · v2 · exceptions · freshness<br/>whatif · proposal · readiness · headers"]
  end
  REF["reference/segment.py<br/>+ expected_results.csv<br/>(source of truth)"] -. "test/check.mjs" .-> SEG
  WEB["Static web app<br/>index.html + js/app.js, layers.js<br/>GitHub Pages / Cloudflare"] --> Engine
  SK["Claude skill<br/>claude-skill/ (generated copy of the engine)"] --> Engine
  MCP["MCP server<br/>mcp/server.mjs (stdio)"] --> Engine
  AG["Planning agent<br/>mcp/agent.mjs (Claude Haiku 5.5)"] <--> MCP
  CR["Planning crew (CLI)<br/>mcp/crew.mjs: 3 roles + audit"] <--> MCP
  CR --> DOCS[("mcp/corpus/<br/>fictional documents")]
  DATA[("data/<br/>synthetic CSVs")] --> WEB & SK & MCP
```

- **One engine.** The web app, the skill and the MCP server run the same code. The skill carries a generated copy (`scripts/build-skill.mjs`), and a test fails if that copy goes stale.
- **Source of truth.** `reference/segment.py` and `reference/expected_results.csv`. The JS must reproduce those results exactly, to rounding.
- **No backend.** Everything is computed in the browser, and no uploaded data leaves the page. The only external call besides the CDNs is Cloudflare Web Analytics: anonymous page views, no cookies, no access to the data.
- **No build step.** Plain ES modules. Caches are busted with `?v=N`, which `scripts/release.mjs` bumps on every release after running all the tests.

## 5. Agents and AI components

### 5.1 Planning agent over MCP (`mcp/`)

| Piece | What it does |
|---|---|
| `planning-tools.mjs` | Pure functions over the engine, with input limits. |
| `server.mjs` | MCP server over stdio, no network port. Zod schemas, read-only annotations, at most 120 calls per minute. |
| `agent.mjs` | Manual Messages API loop, visible on purpose. Default model `claude-haiku-5-5`. Writes `out/memo.md` and `out/trace.json`. |

**Tools:**

| Tool | Returns | Access |
|---|---|---|
| `portfolio_summary` | KPIs, program mix, value by type (kept apart), open exceptions | read |
| `find_parts` | Parts filtered and sorted by spend or excess | read |
| `classify_part` | Up to 25 parts: class, trend, current and recommended program, reason, DOS, excess | read |
| `explain_recommendation` | One part step by step with real numbers | read |
| `flag_exceptions` | Exceptions with severity, owner, value kind, SLA and next action | read |
| `supplier_delay_whatif` | One supplier's POs N weeks late: new expedites, value at risk | read |
| `load_dataset` | Switches between the sample and CSV text. **Not given to the agent.** | session |

**Who decides what:**
- **Engine (deterministic):** classification, target, excess, exceptions and what-if.
- **Model:** which tools to call, in what order, what to highlight and how to write it.
- **Person:** approves changes and talks to suppliers.

No tool writes to a system or contacts anyone.

**Agent guardrails:**
- **Per-run limits:** at most 10 turns, 30 tool calls and 400k input tokens. On the second-to-last turn the model is told to write the memo.
- **Refusal:** a model `refusal` stops the run.
- **System prompt:** forbids estimating or inventing numbers and adding different value types together.
- **`--offline` mode:** a fixed playbook on the same tools, with no model and no key. It keeps the demo from failing and writes with the site's EN/ES dictionaries.
- **Use from Claude:** the same server connects from Claude Desktop or Claude Code (instructions in `mcp/README.md`).

**Framing:** "inspired by the pattern of planning agents that call the engine through MCP". The repo does not use other companies' names or branding.

### 5.2 Planning crew: Supply Risk, Planning Decision, Audit (`mcp/crew*.mjs`, `mcp/retrieval.mjs`)

A command-line demo; the web app does not run or show it. Full description in `docs/AGENT_ARCHITECTURE.md`.

| Piece | What it does |
|---|---|
| `crew.mjs` | Runs the three roles in sequence. Each submits a strict, typed handoff (`crew-schema.mjs`); the next role receives that object and not the previous conversation. Every engine call, retrieval, handoff (with a hash) and verification is a trace entry with a source. Writes `out/crew/report.md`, `trace.json`, `handoffs.json` |
| `crew-verify.mjs` | Deterministic audit, no model: re-reads every claimed number from the engine over MCP, checks citations, conflicts, agreement evidence for the part's own supplier, figures in prose (never a sum of value kinds), allowlisted read-only tools and synthetic data |
| `retrieval.mjs`, `corpus/` | Lexical (BM25) search over 6 fictional documents (15 fragments). Hits carry source and fragment id, `no_evidence` when nothing matches, conflicts when documents disagree on a claim, and flags for instruction-like text |
| `crew-offline.mjs` | A playbook that fills the same schemas without a model |

- **Modes:** `live` (real SDK client built by `liveClient()`, the only way to be labelled live), `mock` (a scripted client injected by a test) and `offline` (no model). The trace labels each entry, and a scripted client cannot claim to be live.
- **Verdict:** `final = worst(deterministic, model review)`. A model's approval cannot rescue a wrong number.
- **Untrusted documents:** wrapped in `<untrusted_document>`, flagged, never obeyed. A role that tries a tool outside its allowlist is blocked and the audit fails. There is no write tool.
- **Privacy:** no CSV or path option; the engine must report the synthetic sample before any model call; live mode sends only synthetic engine output and fragments to the Anthropic API; the key comes from the environment only and the endpoint is fixed.
- **Limits:** lexical retrieval; the audit checks facts and provenance, not whether a decision is wise; live mode has been tested only on scripted models.

### 5.3 Claude skill (`claude-skill/pull-program-fit/`)

- A CLI (`scripts/analyze.mjs`) with the same engine. It writes `results.csv`, the expedite list, the what-if, the proposal and `summary.md`/`.json`.
- Distributed as a deterministic zip in `downloads/pull-program-fit-skill.zip`.
- Not uploaded to any Claude account; the user does that in Settings → Capabilities → Skills.

### 5.4 How it was built (AI-assisted development)

The project was developed with **Claude Code** (Opus model) under the author's direction:
- **Project contract:** `CLAUDE.md` sets the business rules, acceptance tests, conventions and constraints. It is updated on every version.
- **Quality gate:** no deploy unless every test passes (`scripts/release.mjs`); CI runs them on every push.
- **Author's decisions:** the author confirmed design decisions (scope, audience, model, format) before implementation.

## 6. Business rules an auditor should check

1. **Statistics:** population standard deviation (ddof=0), CV = sd/average, and the share of weeks with zero demand.
2. **Blocked by data:** missing lead time, cost ≤ 0, or no demand in 26 weeks. An MOQ above 8 weeks of demand is a warning only.
3. **ABC** by annual spend, using the cumulative share *before* the part: A < 80%, B < 95%. Super A < 50%.
4. **XYZ:** Z if the zero share is above 30% or CV ≥ 1.0; Y if CV ≥ 0.5.
5. **Trend:** last 8 weeks vs first 8. Above 1.5× is Ramp and below 0.5× is Declining, and both send the part to MRP.
6. **Program matrix:**
   - AX → VMI if LT is 8 weeks or more; otherwise CRP.
   - AY → VMI if LT is 12 weeks or more; otherwise CRP.
   - BX → Kanban if cost is under $1; otherwise CRP.
   - BY → CRP.
   - CX and CY → Kanban.
   - Any Z class → MRP.
7. **Target:**
   - safety = z × sd × √(R+L), with z = 1.65 for A and B and 2.05 for C;
   - cycle = max(average × R, MOQ) / 2;
   - target = max(safety + cycle, floor).
   - Floors: 14 days for VMI and CRP, 21 for Kanban and MRP.
8. **Value types that are never added together:**
   - excess (cash, one-time);
   - net working capital (cash, one-time);
   - carrying cost (P&L, per year);
   - consignment (ownership transfer, not a saving);
   - build-up (cash to commit);
   - supply at risk (risk).

Every rule is documented with its code location in `docs/METHODOLOGY.md` (Spanish: `docs/METHODOLOGY.es.md`).

## 7. Reference figures (sample, default policy)

For the reviewer to check results in the web app, the skill or the agent.

| Metric | Value |
|---|---|
| Parts / analyzable / blocked / with any issue | 150 / 143 / 7 / 9 |
| ABC×XYZ (X/Y/Z) | A 18/7/3 · B 28/4/11 · C 51/9/12 |
| Super A · trend | 8 · Flat 126, Declining 9, Ramp 8 |
| Recommended program | Kanban 70, MRP 43, VMI 19, CRP 11 · 106 program changes |
| Annual spend | $34,652,985 |
| Inventory now → target | $4,737,299 → $2,466,113 (turns 7.3 → 14.1, DIO 50 → 26 days) |
| Excess (gross) · consignment | $2,664,467 · $838,601 |
| Service level vs inventory | 95% → $2.45M, 99% → $2.92M (+19%); Policy ≈ 95.2% |
| Cash conversion cycle | 51 → 27 days (DSO 45 assumed, DPO 44), $95k per day; payables lever $1.52M (apart) |
| Open exceptions | 157 (11 critical) |
| What-if: Distribuidor Norte 4 weeks late | +$317,452 supply at risk |

## 8. Security and privacy

| Area | Control |
|---|---|
| Data | Synthetic only. The sample's bad rows are deliberate: they demonstrate data integrity. |
| Web input | Every CSV value is untrusted: escaped with `esc()` or rendered with `textContent`. `.csv` only, at most 10 MB; empty, binary or missing-column files give a notice. |
| HTTP headers | CSP, `nosniff`, Referrer-Policy, Permissions-Policy, X-Frame-Options and COOP in `_headers` (Cloudflare), and the same CSP as a `<meta>` tag in `index.html` (GitHub Pages). |
| Web dependencies | Papa Parse and Chart.js from CDNs, pinned with SRI. PptxGenJS loads only when the deck is downloaded. |
| MCP input | Strict schemas, 25 parts per call, lists of at most 50, CSV at most 2 MB and 5,000 parts, no file paths. Internal errors don't expose details. |
| Secrets | The API key lives only in `mcp/.env`, which git ignores (`.env.example` is in the repo). The server needs no key. The repo secret scan came back clean. |
| MCP dependencies | 3 packages pinned to exact versions with a lockfile; `npm audit` in CI (0 vulnerabilities as of 2026-11-26). |
| Network surface | The MCP server talks only over stdio and opens no ports. The web app has no backend. |

## 9. Quality and tests

24 suites; GitHub Actions runs them on every push (`.github/workflows/test.yml`). Local v27 release ran all of them successfully on 2026-11-27; remote CI/deployment verification remains pending an authorized push:

| Test | Covers |
|---|---|
| `check.mjs` | The JS reproduces `expected_results.csv` from the Python reference |
| `policy.mjs` | Every classification and sizing rule at its boundaries |
| `insights.mjs`, `v2.mjs`, `service.mjs`, `sales.mjs`, `freshness.mjs`, `exceptions.mjs` | Director views, pipeline, scorecard, cash bridge, service level vs inventory, cash cycle, sell-in, freshness and exceptions |
| `robustness.mjs` | Formatted numbers, misspelled programs, duplicates |
| `whatif.mjs`, `proposal.mjs`, `readiness.mjs` | Delay what-if, proposal min/max, data readiness |
| `skill.mjs` | The engine copy is current and the CLI matches the reference |
| `i18n.mjs` | EN/ES parity of keys, plurals and placeholders |
| `browser.mjs` | Headless Chrome under the site's CSP: XSS CSVs, malformed files, 5,000 parts, Spanish at 390 px, deck |
| `retrieval.mjs` | 27 checks: fragments and stable ids, citations, no result, conflicts, injection flags, loader limits |
| `crew-numeric-verification.mjs` | 76 regressions: metric, entity, unit, period, label and value-kind separation for referenced figures |
| `crew-verify.mjs` | Handoff schemas, figures, citations, agreement evidence, value kinds, read-only tools, and P1 closure: a Critical/High exception cannot be hidden through Medium/Low, `data`, or another entity's what-if claims; truncated results fail closed |
| `crew.mjs` | Three roles with handoffs on a scripted model, live/mock/offline labelling, injection, no evidence, conflicts, refusal, API error, budgets, privacy, offline crew (EN/ES) and the CLI |
| `mcp.mjs` | 51 checks: tools against the reference for all 150 parts, hostile and oversized input, MCP schema, EN/ES memos, agent loop on a scripted model |

**Performance:**
- Live Lighthouse mobile (2026-11-09, EN and ES): performance 99–100, accessibility 100, best practices 100, SEO 100.
- 5,000 parts: under 100 ms locally and about 270 ms on the CI runner.

## 10. How to verify

To run the tests, first install the agent's dependencies:

```bash
npm ci --prefix mcp
```

Then run every suite:

```bash
for t in test/*.mjs; do [ "$t" = test/csv.mjs ] || node "$t" || break; done
```

Crew demo without an API key (three roles, deterministic audit):

```bash
cd mcp && node crew.mjs --offline --supplier "Distribuidor Norte" --lang en
```

Agent demo without an API key:

```bash
cd mcp && node agent.mjs --offline --supplier "Distribuidor Norte" --lang en
```

The skill on the sample:

```bash
node claude-skill/pull-program-fit/scripts/analyze.mjs --sample
```

## 11. Known limitations and open items

- **Live agent and crew:** the loops were tested on scripted models. A run against the real API needs a key and is still to be done before the demo; the crew has never run live.
- **Scoped P1 closure:** Sonnet's independent review closed the verifier's P1 protections, backed by the local v27 release. It does not replace a live run or demonstrate complete human semantic judgement.
- **Crew scope:** command line only, no web UI. Retrieval is lexical over 15 fictional fragments. The audit verifies numbers and provenance, not the quality of a decision, and a model review is an opinion.
- **Fixed analysis date** (2026-11-04) so freshness and exception results don't drift with the clock.
- **Session state:** exception status, claims, proposals and scenarios live only in the session; there is no persistence.
- **What-if:** exists only in the Manager's Pipeline tab, not in the Executive and Planner views.
- **Sample calibration:** the sample's open POs arrive tight, so a 2-week delay already leaves many parts short. That comes from the calibration, not a bug.
- **Local deployment:** the MCP server is local. Production would need a remote MCP with OAuth, per-user limits, an audit log and write tools behind human approval (see `docs/AGENT_ARCHITECTURE.md`).
- **Skill:** not uploaded to any Claude account.

## 12. Suggested review checklist

- [ ] The figures in section 7 match in the web app, the skill's `--sample` run and the agent's memo.
- [ ] `test/check.mjs` passes: the JS matches the Python reference.
- [ ] The repo has no secrets: `.env` is ignored and there are no keys in the history.
- [ ] No memo or view adds different value types together.
- [ ] All data is synthetic and the footer says so.
- [ ] The MCP tools reject out-of-limit input with a clear message.
- [ ] The agent cannot change data or do anything beyond reading and writing a memo.
- [ ] In the crew, a wrong number fails the audit even when the model approves, a role cannot reach a tool outside its allowlist, and the trace shows live, mock or offline for every step.
- [ ] The framing is honest: "inspired by", not "integrated with".

## 13. Repository map

```
index.html, css/, js/     web app and engine (ES modules)
js/i18n/                  EN/ES dictionaries
data/                     synthetic CSVs (parts, forecast, suppliers, lots, events)
reference/                Python reference implementation and expected results
mcp/                      MCP server, planning agent, three-role crew, fictional corpus, pinned dependencies
claude-skill/             Claude skill (scripts/engine/ is generated)
downloads/                the skill packaged as a zip
docs/                     methodology, agent architecture, V2/V3 specs, glossary
test/                     24 test suites
scripts/                  release (tests + version bump) and skill build
.github/workflows/        CI
CLAUDE.md                 project contract for AI-assisted development
```
