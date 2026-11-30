import { strict as assert } from "node:assert";
import {
  RUNTIME_MODES, TRANSCRIPT_SCHEMA, DEFAULT_BUDGET, resolveBudget, resolveRuntime,
  provenance, makeTranscript, validateTranscript, replayClient, requestDigest, RuntimeConfigError,
} from "../mcp/crew-runtime.mjs";

const check = async (label, fn) => { try { await fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${e.message}`); process.exitCode = 1; } };

console.log("Crew runtime guardrails:");
check("uses the closed runtime mode set", () => assert.deepEqual(RUNTIME_MODES, ["live", "offline", "mock", "replay"]));
check("default budget is bounded", () => { const b = resolveBudget(); assert.equal(b.maxTurnsPerRole, DEFAULT_BUDGET.maxTurnsPerRole); assert.equal(b.maxToolCallsPerRole, 20); });
check("rejects a cost cap without explicit pricing", () => assert.throws(() => resolveBudget({ maxCostUsd: 1 }), RuntimeConfigError));
check("rejects budget values above hard ceilings", () => assert.throws(() => resolveBudget({ maxTurnsPerRole: 13 }), RuntimeConfigError));
check("offline resolution cannot accept a client", () => assert.throws(() => resolveRuntime({ mode: "offline", client: { messages: { create() {} } } }), RuntimeConfigError));
check("injected clients resolve only as mock", () => { const client = { messages: { create: async () => ({}) } }; assert.equal(resolveRuntime({ client }).mode, "mock"); assert.throws(() => resolveRuntime({ mode: "live", client, allowLive: true }), RuntimeConfigError); });
check("live requires explicit opt-in", () => assert.throws(() => resolveRuntime({ mode: "live", client: { messages: { create() {} } } }), RuntimeConfigError));
check("provenance never claims an API call for local modes", () => { const p = provenance({ mode: "offline", model: null, budget: resolveBudget(), usage: { calls: 0, input: 0, output: 0 } }); assert.equal(p.label, "OFFLINE"); assert.equal(p.network, "none"); assert.equal(p.api_called, false); });
const req = { model: "scripted", system: "ROLE: supply_risk", tools: [], messages: [{ role: "user", content: "synthetic" }] };
const response = { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [] };
const transcript = makeTranscript({ source_mode: "mock", model: "scripted", corpus_sha256: "a".repeat(64), responses: [{ role: "supply_risk", n: 1, request_sha256: requestDigest(req), response }] });
check("replay transcript is synthetic, bounded and schema-validated", () => { assert.equal(transcript.schema, TRANSCRIPT_SCHEMA); assert.equal(validateTranscript(transcript).responses.length, 1); });
check("replay serves the recorded response without changing provenance", async () => { const c = replayClient(transcript); const r = await c.messages.create(req); assert.equal(r.stop_reason, "end_turn"); });
check("replay rejects request drift", async () => { const c = replayClient(transcript); await assert.rejects(() => c.messages.create({ ...req, messages: [{ role: "user", content: "drift" }] }), /replay diverged/); });
check("replay rejects key-like transcript content", () => assert.throws(() => validateTranscript({ ...transcript, responses: [{ ...transcript.responses[0], response: { stop_reason: "end_turn", content: [{ type: "text", text: "sk-test-key-12345678" }] } }] }), /key-like/));
if (process.exitCode) process.exit(1);
console.log("All crew runtime checks passed");
