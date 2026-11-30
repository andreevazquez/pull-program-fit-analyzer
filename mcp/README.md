# Planning agent + MCP server

A small planning agent on top of the Pull Program Fit Analyzer. The analyzer's engine (the same `js/` modules the web app runs) is exposed as **tools** through an **MCP server**, and a **minimal agent** calls those tools to write a recommendation memo with reasons.

Synthetic data only: part numbers, manufacturers and suppliers are fictional. Architecture on one page: [docs/AGENT_ARCHITECTURE.md](../docs/AGENT_ARCHITECTURE.md) ([español](../docs/AGENT_ARCHITECTURE.es.md)).

## Run it

```bash
cd mcp
npm ci
```

```bash
node agent.mjs --offline --all --lang es
```

`--offline` needs no API key: a fixed playbook calls the same tools in a set order and fills a memo template. Use it for a demo that cannot fail.

Live mode: Claude decides which tools to call and writes the memo. Copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY`. The default model is Claude Haiku 5.5.

```bash
node agent.mjs --parts FX-POW-1784,FX-MLC-1007,FX-MLC-1056 --lang es
```

```bash
node agent.mjs --supplier "Distribuidor Norte"
```

Each run prints every tool call as it happens. It writes `out/memo.md` and `out/trace.json`, which records each call, the tokens used and an estimated cost.

| Option | Meaning |
|---|---|
| `--parts A,B,C` / `--supplier "name"` / `--all` | Scope (default `--all`) |
| `--offline` | Fixed playbook, no model, no key |
| `--lang es\|en` | Memo language |
| `--model` | Model ID (default `claude-haiku-5-5`, or `PPFA_AGENT_MODEL`) |
| `--max-turns` | Loop cap (default 10, max 20) |
| `--out dir` | Where memo.md and trace.json go (default `out/`) |

## Planning crew: Supply Risk, Planning Decision, Audit (command line)

Three roles hand work to each other through typed handoffs, call the engine over MCP, and search a small bundled corpus of **fictional** policy, supplier and playbook documents (`corpus/`, lexical search in `retrieval.mjs`). The audit has a deterministic step that re-reads every claimed number from the engine, then (with a model) a review that can only tighten the verdict. Details: [docs/AGENT_ARCHITECTURE.md](../docs/AGENT_ARCHITECTURE.md). It is a command-line demo; the web app does not run it.

```bash
node crew.mjs --offline --supplier "Distribuidor Norte" --lang es
```

`--offline` uses a deterministic playbook for the roles: no model, no key, nothing leaves the machine. Live requires an explicit `--live` plus `ANTHROPIC_API_KEY`; omitting the mode is rejected. The crew reads the key only from the environment, never from `.env`, and always uses the Anthropic endpoint. Live mode sends **synthetic** engine output and document fragments to the API; use it with the bundled sample only. It has been tested on scripted models, not yet against the real API.

| Option | Meaning |
|---|---|
| `--supplier "name"` / `--parts A,B` / `--all` | Scope (default `--all`) |
| `--offline` | No model |
| `--lang es\|en` | Report language |
| `--model`, `--max-turns` | Live model (default `claude-haiku-5-5`) and turns per role (default 8, max 12) |
| `--out dir` | Output directory, which must be inside the project (default `out/crew/`) |

There is no option to pass a CSV or a file path. Output: `report.md` (verdict, findings, decisions, audit checks, trace, limitations), `trace.json` (every step with its source: `live`, `mock`, `offline`, `engine_mcp`, `local_index`, `local`; the corpus hash; token use) and `handoffs.json`. Exit code 1 when the run stops early or the verdict is FAIL.

## Local Runtime Bridge

The web User Console can call the offline crew through a loopback-only HTTP bridge. It never accepts a CSV, file path, API key or external write. Start it from the project root:

```bash
npm run bridge --prefix mcp
```

The bridge exposes:

| Endpoint | Meaning |
|---|---|
| `GET /health` | Returns `offline`, `writes: false` |
| `POST /run` | Starts a bounded offline run and returns `run_id` |
| `GET /runs/:id` | Returns status, incremental trace and final report |

The Control Room tries `http://127.0.0.1:8787`. If the bridge is not running, it keeps the deterministic browser fallback and labels it as such. The bridge is local-only and is not available from GitHub Pages without a separately approved local/server adapter.

| File | Role |
|---|---|
| `crew.mjs` | Runtime, trace, report, CLI |
| `crew-schema.mjs` | Handoff contracts (strict zod schemas) |
| `crew-verify.mjs` | Deterministic audit |
| `crew-offline.mjs`, `crew-text.mjs` | Offline roles and EN/ES wording |
| `retrieval.mjs`, `corpus/` | Local search, citations, conflicts, injection flags |

Tests: `node ../test/retrieval.mjs`, `node ../test/crew-verify.mjs`, `node ../test/crew.mjs`.

## Use the tools from Claude Desktop or Claude Code

The server speaks MCP over stdio and never opens a network port.

Claude Code:

```bash
claude mcp add pull-program-fit -- node /absolute/path/to/mcp/server.mjs
```

Claude Desktop, in `claude_desktop_config.json`:

```json
{ "mcpServers": { "pull-program-fit": { "command": "node", "args": ["/absolute/path/to/mcp/server.mjs"] } } }
```

Then ask, for example: "Which parts from Distribuidor Norte should move to VMI, and why?"

## Tools

| Tool | What it returns | Writes? |
|---|---|---|
| `portfolio_summary` | Parts analyzed and blocked, spend, inventory now vs target, turns, program mix, value by type (kept apart), open exceptions | no |
| `find_parts` | Parts filtered by supplier, commodity, class, program, change-only, has-issue; sorted by spend or excess | no |
| `classify_part` | Up to 25 parts: class, trend, current vs recommended program, reason, days of supply, excess | no |
| `explain_recommendation` | One part step by step with real numbers: stats, ABC, XYZ, trend, rule, safety, cycle, floor, target | no |
| `flag_exceptions` | Open exceptions by severity, owner, supplier or part, with value kind, SLA and next action | no |
| `supplier_delay_whatif` | One supplier's open POs N weeks late: new expedites, added supply at risk, worst parts | no |
| `load_dataset` | Switch between the bundled sample and CSV text passed in | session only |

The agent gets every tool except `load_dataset`: it reviews the data that is loaded and cannot replace it.

## Guardrails

- **Inputs**:
  - Each tool has a strict schema with lengths and counts.
  - CSV text is capped at 2 MB and 5,000 parts; binary content and missing columns get a clear error.
  - Caller text is returned as data and never run.
  - No tool takes a file path.
- **Rate limit**: 120 tool calls per minute per server; beyond that the agent gets an error that tells it to summarize.
- **Agent budget**:
  - At most 10 turns, 30 tool calls and 400k input tokens.
  - The turn before the last one asks the model to write the memo.
  - A refusal stops the run.
- **Numbers only from tools**: the system prompt forbids estimates, and value types (one-time cash, P&L per year, ownership transfer, supply at risk) are never added together.
- **Secrets**:
  - `ANTHROPIC_API_KEY` lives only in `.env` (git-ignored) or the shell.
  - The server needs no key at all.
- **Dependencies**: three packages, pinned to exact versions with a lockfile; `npm audit` runs in CI.
- **Tests**: `node test/mcp.mjs`, also run in CI, covers:
  - the tools against `reference/expected_results.csv`;
  - hostile and oversized input;
  - the MCP schema;
  - both memo languages;
  - the live loop on a scripted fake model (parallel calls, refusal, turn cap, tool errors).
