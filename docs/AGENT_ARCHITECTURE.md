# Planning agent on the Pull Program Fit engine: architecture on one page

**What it is.** A planning agent that reviews purchased parts and recommends a pull program for each one (VMI, CRP, Kanban, or stay in MRP), with reasons a manager can defend line by line. It is the same pattern as an agent working on top of a planning system: the **engine owns the numbers**, the **model chooses what to look at and explains it**, and **a person approves**. Synthetic data only.

```mermaid
flowchart LR
  U["Manager / VP<br/>'Review Distribuidor Norte'"] --> A
  subgraph Agent["agent.mjs: the loop (Claude Haiku 5.5)"]
    A["Plan the next step"] --> C["MCP client"]
  end
  C <-- "stdio, JSON-RPC" --> S
  subgraph Server["server.mjs: MCP server"]
    S["7 tools<br/>schema validation<br/>rate limit"]
  end
  S --> E["Planning engine (js/)<br/>same code as the web app<br/>tested against reference results"]
  E --> D[("Synthetic sample<br/>parts, forecast, suppliers,<br/>lots, supply events")]
  A --> M["Memo + trace.json<br/>for a person to approve"]
```

## One request, step by step

1. The manager gives a scope: a list of parts, one supplier, or the whole portfolio.
2. The agent calls `portfolio_summary` for context, then `classify_part` or `find_parts` for the scope.
3. It picks the 2 to 4 recommendations with the most money at stake and calls `explain_recommendation` on each: the ABC rank, the XYZ rule, the trend, the program rule that fired, and the safety, cycle and floor stock that set the target.
4. It calls `flag_exceptions` for what needs attention this week, and `supplier_delay_whatif` if one supplier concentrates the risk.
5. It writes the memo: the bottom line, recommendations with reasons, exceptions with owners, money by type (never added together), and the decisions needed. Every tool call is logged.

## Who decides what

| | Decides | Can't |
|---|---|---|
| **Engine** (deterministic) | Classification, target days of supply, excess, exceptions, what-if. Same results as the web app and `reference/expected_results.csv` | Choose what matters most to a VP |
| **Model** (Claude Haiku 5.5) | Which tools to call, in what order, what to highlight, how to say it | Invent a number, add different kinds of money, change the data |
| **Person** | Approve program changes, contact suppliers, change the Policy | (all actions stay with people) |

## Guardrails

- **Inputs**: strict schemas, 25 parts per call, CSV at most 2 MB and 5,000 parts, no file paths, hostile text returned as data.
- **Read-only**: the agent cannot load or replace data, and no tool writes to any system.
- **Budgets**:
  - at most 10 turns, 30 tool calls and 400k input tokens per run;
  - 120 tool calls per minute at the server;
  - a refusal stops the run.
- **Local only**: stdio, no network listener. The API key lives in a git-ignored `.env`; the server needs no key.
- **Proof**: `test/mcp.mjs` runs in CI on every push and covers:
  - the tools against the reference results for all 150 parts;
  - malformed and oversized input;
  - the agent loop on a scripted model (parallel calls, errors, turn cap, refusal).
- **Fallback**: `--offline` runs a fixed playbook on the same tools, with no model and no key, so a demo cannot fail.

## Cost and speed

- **Tools**: every call takes milliseconds.
- **Model**: Claude Haiku 5.5 is $0.10 per million input tokens and $0.50 per million output tokens. `trace.json` records the tokens and estimated cost of each run.
- **Model choice**: the engine does the heavy reasoning, so a small, fast model is enough to orchestrate and write.

## Three-role crew (command line): Supply Risk, Planning Decision, Audit

`mcp/crew.mjs` chains three roles. Each one ends by submitting a typed handoff; the next role receives exactly that object, not the previous role's conversation. It is a local command-line demo, and **the web app does not run or show it**.

```mermaid
flowchart LR
  T["Scope<br/>supplier / parts / all"] --> R1
  subgraph Crew["crew.mjs"]
    R1["Supply Risk<br/>(model or offline playbook)"] -- "risk brief<br/>sha256 in trace" --> R2["Planning Decision<br/>(model or offline playbook)"]
    R2 -- "decision memo<br/>sha256 in trace" --> V["Audit step 1<br/>deterministic verifier<br/>(no model)"]
    V -- "report" --> R3["Audit step 2<br/>model review<br/>(can only tighten)"]
  end
  R1 & R2 & V <-- "MCP stdio" --> E["Engine tools (read-only)"]
  R1 & R2 <-- "local lexical search" --> D[("mcp/corpus/<br/>fictional policy, supplier,<br/>playbook documents")]
  R3 --> O["report.md + trace.json<br/>+ handoffs.json"]
  V --> O
```

| Role | Does | Tools |
|---|---|---|
| **Supply Risk** | Finds what could break supply in the scope and hands over a risk brief: findings with severity, the numbers behind them and cited evidence | `portfolio_summary`, `find_parts`, `classify_part`, `flag_exceptions`, `supplier_delay_whatif`, document search |
| **Planning Decision** | Turns the brief and the engine's recommendations into decisions: move (only to the engine's program), stay, hold, fix data, expedite. Every decision names who approves it | `portfolio_summary`, `find_parts`, `classify_part`, `explain_recommendation`, document search |
| **Audit** | Step 1, no model: re-reads every claimed number from the engine over MCP and checks citations, conflicts, figures in prose, tool use and data provenance. Step 2, model: reviews what a machine cannot (does the evidence support the claim, is the wording over-confident) | none besides submitting its review |

**What the deterministic audit checks.**
- Every number a role claimed, against the engine: wrong claim means `FAIL`, with the claimed and the engine's value.
- Parts exist (no invented parts), and a `move_program` decision goes only to the program the engine recommends.
- Cited fragments exist, the quote is in the fragment, and the role really retrieved it. A cited fragment that holds instruction-like text is a warning.
- A VMI move needs a cited document that records an agreement for **that part's own supplier**; a note about another supplier does not count.
- Conflicting evidence the roles saw must be acknowledged. A figure in prose must appear in an engine output, and one that equals a sum of value kinds that are never added fails.
- No role tried a tool outside its allowlist, every tool called is read-only, and the engine says the data is the synthetic sample.

The model review can only tighten the verdict: `final = worst(deterministic, model)`. A model that approves cannot rescue a failed number.

**Documents are untrusted data.** The corpus is a few clearly fictional Markdown files (`mcp/corpus/`). Search is lexical (BM25). Each hit carries its source and fragment id (for example `policy-pull-programs.md#1`) and reaches the model inside an `<untrusted_document>` block. Instruction-like text is flagged, never followed: one fictional portal note carries an injection on purpose, and a role that reaches for a tool because of it is blocked and fails the audit. When nothing matches, the role gets `no_evidence` and must say so. When two documents disagree on one claim (the approved policy says 12 weeks, an unapproved draft says 8), retrieval reports a conflict and the roles must acknowledge it, not choose silently.

**Three modes, never mixed up.** Every trace entry has a source.

| Mode | Meaning |
|---|---|
| `live` | The roles are written by a model through the Anthropic API. Only a client built by `liveClient()` is labelled live; a scripted client cannot claim it |
| `mock` | A scripted client injected by a test. No API call was made |
| `offline` | No model: a deterministic playbook fills the same schemas, uses the same tools and goes through the same audit |

**Guardrails.**
- At most 8 turns, 20 tool calls and 400k input tokens in total, with a refusal, an API error or a missing handoff stopping the run at that role.
- No write tools exist, so nothing is written to a system and nothing is sent to a supplier.
- The `--out` directory must be inside the project.

**Privacy and limits.**
- Synthetic data only. The command has no option to pass a CSV or a path, and before any model call the engine must report the synthetic sample, or the run stops with `blocked_privacy`.
- In live mode the **synthetic** engine output and document fragments are sent to the Anthropic API. In mock and offline mode nothing leaves the machine. Do not point it at real company data.
- The key is read only from the environment (`ANTHROPIC_API_KEY`); the crew does not read `.env` files and fixes the API endpoint.
- Retrieval is lexical: no synonyms, no embeddings, English documents.
- The audit cannot judge whether a recommendation is wise.
- **The live mode has been tested only on scripted models.** It has not been run against the real API.

```bash
cd mcp && npm ci
node crew.mjs --offline --supplier "Distribuidor Norte" --lang es
```

The run prints every step as it happens and writes `out/crew/report.md`, `trace.json` and `handoffs.json`. Live requires `--live` and an explicit `ANTHROPIC_API_KEY`; omitting the mode is rejected.

## From demo to production

| Demo | Production |
|---|---|
| Synthetic CSVs | ERP/APS extracts behind the same tool contracts |
| Local stdio server | Remote MCP server with OAuth, per-user limits, audit log |
| Read-only tools | Write tools (create PO suggestion, open supplier case) behind a human approval step |
| Memo reviewed by hand | Evals on memos (numbers match the engine, no summed value types, every claim tied to a part) |
| One agent, plus a local three-role crew with a deterministic audit | Planner, buyer and director agents sharing the same tools, with the same audit gate |

**Demo (2 minutes):**

```bash
cd mcp && npm ci
```

```bash
node agent.mjs --offline --supplier "Distribuidor Norte" --lang es
```

Then open the web app on the same supplier to show that the numbers match.
