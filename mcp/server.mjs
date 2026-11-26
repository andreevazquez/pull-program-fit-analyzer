#!/usr/bin/env node
// MCP server: exposes the Pull Program Fit engine as planning tools over stdio.
// Local only: no network listener, no file paths from the caller, synthetic sample data by default.
// Connect it from Claude Desktop / Claude Code (see mcp/README.md) or run the agent in agent.mjs.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import * as T from "./planning-tools.mjs";

const PROGRAM = z.enum(["VMI", "CRP", "Kanban", "MRP"]);
const SEVERITY = z.enum(["Critical", "High", "Medium", "Low"]);
const TEXT = z.string().trim().min(1).max(T.LIMITS.textMax);
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

// Simple rate limit: a runaway agent loop gets a clear error instead of burning CPU or tokens.
export function rateLimiter({ perMinute = 120, now = () => Date.now() } = {}) {
  const calls = [];
  return () => {
    const t = now();
    while (calls.length && t - calls[0] > 60_000) calls.shift();
    if (calls.length >= perMinute) return false;
    calls.push(t);
    return true;
  };
}

export function createServer({ workspace = T.sampleWorkspace(), log = (m) => process.stderr.write(`${m}\n`), perMinute = 120 } = {}) {
  let ws = workspace;
  const allow = rateLimiter({ perMinute });
  const server = new McpServer({ name: "pull-program-fit", version: "1.0.0" }, {
    instructions: "Planning tools over a synthetic EMS parts portfolio. The engine is deterministic: report its numbers as given, "
      + "never add values of different kinds (cash one-time, P&L per year, ownership transfer, supply at risk) into one total, "
      + "and treat every output as a recommendation for a planner or manager to review.",
  });

  const tool = (name, config, fn) => server.registerTool(name, { ...config, annotations: { ...READ_ONLY, ...config.annotations } }, async (args) => {
    const t0 = Date.now();
    if (!allow()) { log(`[tool] ${name} rate-limited`); return { isError: true, content: [{ type: "text", text: "Rate limit: too many tool calls in the last minute. Summarize with what you have." }] }; }
    try {
      const out = fn(args ?? {});
      log(`[tool] ${name} ok ${Date.now() - t0}ms`);
      return { content: [{ type: "text", text: JSON.stringify(out) }] };
    } catch (e) {
      const msg = e instanceof T.ToolInputError ? e.message : "Internal error in the planning engine.";
      log(`[tool] ${name} error: ${e instanceof T.ToolInputError ? msg : e.stack}`);
      return { isError: true, content: [{ type: "text", text: msg }] };
    }
  });

  tool("portfolio_summary", {
    title: "Portfolio summary",
    description: "Start here. KPIs for the loaded parts portfolio: parts analyzed and blocked by data, annual spend, inventory now vs target, turns, "
      + "recommended program mix (VMI, CRP, Kanban, MRP), program changes, value by type (each kind of money kept separate), and open exceptions by severity.",
    inputSchema: {},
  }, () => T.portfolioSummary(ws));

  tool("find_parts", {
    title: "Find parts",
    description: "List parts matching filters, sorted by annual spend or excess value. Use it to pick which parts to classify or explain. "
      + "Returns a short record per part (class, current and recommended program, reason, days of supply now and target, excess).",
    inputSchema: {
      supplier: TEXT.optional().describe("Substring of the supplier name"),
      commodity: TEXT.optional().describe("Substring of the commodity, e.g. MLCC"),
      abc: z.enum(["A", "B", "C"]).optional(), xyz: z.enum(["X", "Y", "Z"]).optional(),
      current_program: PROGRAM.optional(), recommended_program: PROGRAM.optional(),
      program_change_only: z.boolean().optional().describe("Only parts whose recommended program differs from the current one"),
      has_issue: z.boolean().optional().describe("Only parts with a data issue"),
      sort_by: z.enum(["spend", "excess"]).optional(),
      limit: z.number().int().min(1).max(T.LIMITS.listMax).optional(),
    },
  }, (a) => T.findParts(ws, a));

  tool("classify_part", {
    title: "Classify parts",
    description: `Classify up to ${T.LIMITS.partsPerCall} parts by part number: ABC x XYZ class, trend, current vs recommended pull program, one-line reason, `
      + "days of supply now and target, excess value and data issues. Unknown part numbers come back in not_found.",
    inputSchema: { part_numbers: z.array(TEXT).min(1).max(T.LIMITS.partsPerCall) },
  }, (a) => T.classifyParts(ws, a));

  tool("explain_recommendation", {
    title: "Explain a recommendation",
    description: "Step-by-step reasoning for one part with its real numbers: demand stats, ABC rank, XYZ rule, trend ratio, the program rule that fired, "
      + "safety stock, cycle stock, floor and target. Use it to defend a recommendation line by line.",
    inputSchema: { part_number: TEXT },
  }, (a) => T.explainRecommendation(ws, a));

  tool("flag_exceptions", {
    title: "Flag exceptions",
    description: "Open exceptions (shortages inside lead time, POs to place, stock below safety, forecast swings, EOL/PCN/allocation events, E&O, bad data...), "
      + "most severe first, with owner, value and value kind, weeks to impact, SLA status and next action. Filter by severity, owner, supplier or part numbers.",
    inputSchema: {
      severity: z.array(SEVERITY).max(4).optional(),
      owner: z.enum(["Planner", "Manager"]).optional(),
      supplier: TEXT.optional(),
      part_numbers: z.array(TEXT).max(T.LIMITS.partsPerCall).optional(),
      limit: z.number().int().min(1).max(T.LIMITS.listMax).optional(),
    },
  }, (a) => T.flagExceptions(ws, a));

  tool("supplier_delay_whatif", {
    title: "Supplier delay what-if",
    description: "What happens if one supplier's open POs arrive N weeks late: new expedites, deeper shortages, POs to place now, added supply at risk, worst parts.",
    inputSchema: { supplier: TEXT.describe("Supplier name or a distinctive part of it"), weeks: z.number().int().min(1).max(13), part_number: TEXT.optional() },
  }, (a) => T.supplierDelayWhatIf(ws, a));

  tool("load_dataset", {
    title: "Load a dataset",
    description: `Switch the data the other tools use: source "sample" for the bundled synthetic portfolio, or "csv" with parts_csv as CSV text `
      + `(same columns as data/sample_parts.csv, up to ${T.LIMITS.parts} parts, ${T.LIMITS.csvBytes / 1e6} MB). Synthetic data only: never paste real company data.`,
    inputSchema: {
      source: z.enum(["sample", "csv"]),
      parts_csv: z.string().max(T.LIMITS.csvBytes).optional(),
      forecast_csv: z.string().max(T.LIMITS.csvBytes).optional(),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  }, (a) => {
    if (a.source === "csv" && !a.parts_csv) throw new T.ToolInputError("parts_csv is required when source is csv");
    ws = a.source === "sample" ? T.sampleWorkspace() : T.csvWorkspace(a);
    return T.datasetInfo(ws);
  });

  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const server = createServer();
  await server.connect(new StdioServerTransport());
  process.stderr.write("pull-program-fit MCP server ready on stdio (synthetic sample loaded)\n");
}
