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

## From demo to production

| Demo | Production |
|---|---|
| Synthetic CSVs | ERP/APS extracts behind the same tool contracts |
| Local stdio server | Remote MCP server with OAuth, per-user limits, audit log |
| Read-only tools | Write tools (create PO suggestion, open supplier case) behind a human approval step |
| Memo reviewed by hand | Evals on memos (numbers match the engine, no summed value types, every claim tied to a part) |
| One agent | Planner, buyer and director agents sharing the same tools |

**Demo (2 minutes):**

```bash
cd mcp && npm ci
```

```bash
node agent.mjs --offline --supplier "Distribuidor Norte" --lang es
```

Then open the web app on the same supplier to show that the numbers match.
