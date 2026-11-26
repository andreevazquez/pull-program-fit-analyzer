// Checks for the MCP server and planning agent (mcp/). Needs `npm ci --prefix mcp` once.
// No API key needed: the live loop runs against a scripted fake model.
// Usage: node test/mcp.mjs   (exit code 0 = pass)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseCSV } from "./csv.mjs";
import * as T from "../mcp/planning-tools.mjs";
import { createServer, rateLimiter } from "../mcp/server.mjs";
import { connectMcp, runLive, runOffline, parseArgs, SYSTEM, LIMITS } from "../mcp/agent.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (label, ok, extra = "") => { console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${extra ? ` (${extra})` : ""}`); if (!ok) failures++; };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return e instanceof T.ToolInputError && re.test(e.message); } };
const quiet = () => {};

console.log("Tools match the engine and the reference:");
const ws = T.sampleWorkspace();
const S = T.portfolioSummary(ws);
check("portfolio: 150 parts, 143 analyzed, 7 blocked", S.parts === 150 && S.analyzed === 143 && S.blocked_by_data === 7);
check("portfolio: spend, inventory now and target as in CLAUDE.md", S.annual_spend_usd === 34652985 && S.inventory_now_usd === 4737299 && S.inventory_target_usd === 2466113);
check("portfolio: excess and consignment kept as separate value types", S.value_by_type_never_add.excess_gross_usd.value === 2664467 && S.value_by_type_never_add.consignment_transfer_usd.value === 838601);
check("portfolio: program mix and changes", JSON.stringify(S.recommended_programs) === JSON.stringify({ VMI: 19, CRP: 11, Kanban: 70, MRP: 43 }) && S.program_changes === 106);
const ref = parseCSV(readFileSync(join(root, "reference/expected_results.csv"), "utf8"));
let mism = 0;
for (let i = 0; i < ref.length; i += 25) {
  const out = T.classifyParts(ws, { part_numbers: ref.slice(i, i + 25).map((r) => r.part_number) });
  for (const p of out.parts) {
    const r = ref.find((x) => x.part_number === p.part_number);
    if (r.recommended_program && (p.recommended_program !== r.recommended_program || p.reason !== r.reason
      || Math.abs(p.dos_target - Number(r.dos_target)) > 0.05 || Math.abs(p.excess_usd - Math.round(Number(r.excess_value))) > 1)) mism++;
    if (!r.recommended_program && p.recommended_program) mism++;
  }
}
check("classify_part reproduces reference/expected_results.csv for all 150 parts", mism === 0, `${mism} mismatches`);
const e = T.explainRecommendation(ws, { part_number: "FX-MLC-1007" });
check("explain: target in the steps equals the classified target", e.target.qty === 267115 && e.steps.some((s) => s.detail.includes("267115")));
check("explain: blocked part says fix the data", T.explainRecommendation(ws, { part_number: "FX-MLC-1056" }).blocked === true);
check("explain: unknown part is not found, not an error", T.explainRecommendation(ws, { part_number: "NOPE" }).found === false);
const X = T.flagExceptions(ws, {});
check("exceptions: 157 open, 11 critical", X.matched === 157 && X.by_severity.Critical === 11);
check("exceptions: value kinds reported apart, no grand total", !("total_usd" in X) && Object.keys(X.by_value_kind_never_add).length > 1);
const W = T.supplierDelayWhatIf(ws, { supplier: "Distribuidor Norte", weeks: 4 });
check("what-if: Distribuidor Norte 4 weeks late adds $317k at risk", W.ran && W.added_supply_at_risk_usd === 317452);
check("lists are capped", T.findParts(ws, { limit: 999 }).returned <= T.LIMITS.listMax);

console.log("Untrusted input:");
check("more than 25 part numbers is refused", throws(() => T.classifyParts(ws, { part_numbers: Array(26).fill("X") }), /at most 25/));
check("CSV over the size limit is refused", throws(() => T.csvWorkspace({ parts_csv: "x".repeat(T.LIMITS.csvBytes + 1) }), /larger than/));
check("binary content is refused", throws(() => T.csvWorkspace({ parts_csv: "part_number\u0000" }), /binary/));
check("missing columns are named", throws(() => T.csvWorkspace({ parts_csv: "a,b\n1,2" }), /missing columns/));
const sampleText = readFileSync(join(root, "data/sample_parts.csv"), "utf8");
const head = sampleText.split("\n")[0], line = sampleText.split("\n")[1];
check("more than 5,000 parts is refused", throws(() => T.csvWorkspace({ parts_csv: [head, ...Array(5001).fill(line)].join("\n") }), /limit is 5000/));
const evil = `${head}\n${line.replace("FX-MLC-1007", "<img src=x onerror=alert(1)>").replace("MLCC Capacitor 01", "\"=HYPERLINK(\"\"http://x\"\")\"")}`;
const ev = T.csvWorkspace({ parts_csv: evil });
const evOut = T.findParts(ev, {});
check("hostile text comes back as plain data, never interpreted", evOut.parts[0].part_number === "<img src=x onerror=alert(1)>" && typeof evOut.parts[0].description === "string");
const up = T.csvWorkspace({ parts_csv: sampleText });
check("the sample uploaded as text gives the same portfolio", T.portfolioSummary(up).annual_spend_usd === S.annual_spend_usd);
const allow = (() => { let t = 0; return rateLimiter({ perMinute: 3, now: () => t }); })();
check("rate limiter: 4th call in a minute is refused", allow() && allow() && allow() && !allow());

console.log("MCP over stdio:");
const mcp = await connectMcp();
const { tools } = await mcp.listTools();
check("seven tools listed", tools.length === 7, tools.map((t) => t.name).join(", "));
check("every tool but load_dataset is read-only", tools.every((t) => (t.name === "load_dataset") !== (t.annotations?.readOnlyHint === true)));
check("every tool has a description and an object schema", tools.every((t) => t.description?.length > 40 && t.inputSchema?.type === "object"));
const bad = await mcp.callTool({ name: "classify_part", arguments: { part_numbers: "FX-1" } });
check("schema rejects a string where a list is expected", bad.isError === true);
const ok = await mcp.callTool({ name: "classify_part", arguments: { part_numbers: ["FX-POW-1784"] } });
check("a valid call returns JSON", JSON.parse(ok.content[0].text).parts[0].recommended_program === "VMI");
const srv = createServer({ log: quiet });
check("createServer builds without a transport", !!srv);

console.log("Offline agent (fixed playbook):");
for (const lang of ["en", "es"]) {
  const run = await runOffline({ task: { all: true }, lang, mcp, log: quiet });
  const m = run.memo;
  check(`${lang}: memo has the five sections and the synthetic-data line`, (m.match(/^## /gm) || []).length >= 4 && /Synthetic|sintéticos/.test(m));
  check(`${lang}: no NaN, undefined or [object`, !/NaN|undefined|\[object/.test(m));
  check(`${lang}: quotes the engine numbers`, m.includes("$2.27M") && m.includes("$2.66M") && m.includes("106"));
  check(`${lang}: every call is in the trace`, run.trace.length >= 5 && run.trace.every((c) => c.ok));
}
const es = await runOffline({ task: { parts: ["FX-POW-1784", "NOPE-1"] }, lang: "es", mcp, log: quiet });
check("es: engine sentences are translated with the site's dictionaries", es.memo.includes("Gasto alto, demanda estable, LT largo") && !es.memo.includes("High spend"));
check("unknown parts are listed, not invented", es.memo.includes("NOPE-1") && !/\| NOPE-1 \|/.test(es.memo));

console.log("Live agent loop (scripted fake model):");
function fakeModel(script) {
  const seen = [];
  return { seen, messages: { create: async (req) => { seen.push(structuredClone(req)); const step = script(seen.length, req); return { usage: { input_tokens: 1000, output_tokens: 200 }, ...step }; } } };
}
const tu = (id, name, input) => ({ type: "tool_use", id, name, input });
const fm = fakeModel((n) => n === 1
  ? { stop_reason: "tool_use", content: [{ type: "text", text: "Looking." }, tu("a", "portfolio_summary", {}), tu("b", "classify_part", { part_numbers: ["FX-POW-1784"] })] }
  : { stop_reason: "end_turn", content: [{ type: "text", text: "# Memo\nFX-POW-1784 to VMI." }] });
const live = await runLive({ task: { parts: ["FX-POW-1784"] }, mcp, anthropic: fm, log: quiet });
check("two parallel tool calls run through MCP and both results go back in one message", live.trace.length === 2 && fm.seen[1].messages.at(-1).content.filter((c) => c.type === "tool_result").length === 2);
check("tool results carry the engine's JSON", JSON.parse(fm.seen[1].messages.at(-1).content[1].content).parts[0].recommended_program === "VMI");
check("assistant content is passed back unchanged", fm.seen[1].messages.at(-2).content.length === 3);
check("memo comes from the final text; usage and cost are counted", live.memo.startsWith("# Memo") && live.usage.input === 2000 && live.usage.est_cost_usd > 0);
check("the agent cannot swap the dataset", !fm.seen[0].tools.some((t) => t.name === "load_dataset") && fm.seen[0].tools.length === 6);
check("system prompt forbids invented numbers and summed value types", /Never estimate/.test(SYSTEM) && /Never add different kinds of value/.test(SYSTEM));
check("default model is Haiku 5.5", fm.seen[0].model === "claude-haiku-5-5");
const ref2 = await runLive({ task: { all: true }, mcp, anthropic: fakeModel(() => ({ stop_reason: "refusal", content: [] })), log: quiet });
check("a refusal stops the loop with no memo", ref2.stop === "refusal" && ref2.memo === "");
const loop = fakeModel((n) => ({ stop_reason: "tool_use", content: [tu(`t${n}`, "portfolio_summary", {})] }));
const capped = await runLive({ task: { all: true }, mcp, anthropic: loop, maxTurns: 4, log: quiet });
check("a model that never stops is cut at max turns", capped.stop === "max_turns" && loop.seen.length === 4);
check("the turn before the last asks for the memo", loop.seen[3].messages.at(-1).content.some((c) => c.type === "text" && /write the memo now/.test(c.text)));
const errRun = await runLive({ task: { all: true }, mcp, anthropic: fakeModel((n) => n === 1 ? { stop_reason: "tool_use", content: [tu("x", "classify_part", { part_numbers: [] })] } : { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] }), log: quiet });
check("an invalid tool call returns is_error to the model instead of crashing", errRun.trace[0].ok === false && errRun.memo === "done");
check("tool-call budget is set", LIMITS.maxToolCalls > 0 && LIMITS.maxTurns > 0);

console.log("CLI arguments:");
check("--parts splits and trims", JSON.stringify(parseArgs(["--parts", "A, B ,C"]).task.parts) === '["A","B","C"]');
check("control characters in part numbers are refused", (() => { try { parseArgs(["--parts", "A\u0007"]); return false; } catch { return true; } })());
check("max turns is clamped to 20", parseArgs(["--max-turns", "999"]).maxTurns === 20);

await mcp.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll MCP and agent checks passed");
process.exit(failures ? 1 : 0);
