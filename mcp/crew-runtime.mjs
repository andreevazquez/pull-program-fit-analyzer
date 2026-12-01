// Runtime guardrails for the planning crew: which mode a run is in, what it may spend, and what it says about itself.
//
// Modes (closed set, lowercase in code, uppercase in labels):
//   live     a real Anthropic API call. Only a client built by liveClient() (fixed endpoint) AND an explicit opt-in
//            (allowLive: true, or --live on the CLI). Never the bridge default; the bridge cannot ask for it.
//   offline  no model: the deterministic playbook writes the roles.
//   mock     any injected scripted client (tests, demos). No API call.
//   replay   model responses re-served from a recorded transcript, checked request by request. No API call.
// A run can never be labelled LIVE unless it is one; a live client can never be passed off as mock/replay.
// Budgets: turns and tool calls per role, input tokens per run, and an optional cost cap that needs explicit
// per-million-token rates (this module does not ship prices; without rates a cost cap is refused, not guessed).
import Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";

export const RUNTIME_MODES = Object.freeze(["live", "offline", "mock", "replay"]);
export const LIVE_ENDPOINT = "https://api.anthropic.com";
export const TRANSCRIPT_SCHEMA = "ppfa-crew-transcript/1";
// Hard ceilings: a caller can lower a budget, never raise it past these.
export const HARD_LIMITS = Object.freeze({ maxTurnsPerRole: 12, maxToolCallsPerRole: 20, maxInputTokens: 400_000, maxOutputTokensPerCall: 8000, maxCostUsd: 25, maxTranscriptBytes: 2_000_000 });
export const DEFAULT_BUDGET = Object.freeze({ maxTurnsPerRole: 8, maxToolCallsPerRole: 20, maxInputTokens: 400_000, maxCostUsd: null, pricing: null });

export class RuntimeConfigError extends Error { constructor(m) { super(m); this.name = "RuntimeConfigError"; } }

export const redact = (s) => String(s ?? "").replace(/sk-[A-Za-z0-9_-]{8,}/g, "[redacted]").replace(/Bearer\s+\S+/gi, "Bearer [redacted]").slice(0, 240);
export const sha256 = (o) => createHash("sha256").update(typeof o === "string" ? o : JSON.stringify(o)).digest("hex");
const SECRETISH = /sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,}|x-api-key/i;
export const containsSecretLike = (value) => SECRETISH.test(typeof value === "string" ? value : JSON.stringify(value ?? ""));

/* ---------- live client: fixed endpoint, provenance by construction ---------- */
const LIVE = new WeakSet();
export function liveClient() {
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) throw new RuntimeConfigError("No ANTHROPIC_API_KEY in the environment. Export it in your shell (this tool does not read .env files) or run with --offline.");
  const c = new Anthropic({ baseURL: LIVE_ENDPOINT }); // fixed endpoint: an ANTHROPIC_BASE_URL override cannot redirect the data
  if (String(c.baseURL).replace(/\/+$/, "") !== LIVE_ENDPOINT) throw new RuntimeConfigError("live client endpoint is not the fixed Anthropic endpoint");
  LIVE.add(c);
  return c;
}
export const isLiveClient = (c) => !!c && LIVE.has(c);

/* ---------- budget ---------- */
const posInt = (name, v, max, min = 1) => {
  if (!Number.isInteger(v) || v < min || v > max) throw new RuntimeConfigError(`budget.${name} must be an integer between ${min} and ${max}`);
  return v;
};
const rate = (name, v) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1000) throw new RuntimeConfigError(`pricing.${name} must be a number of USD per million tokens between 0 and 1000`);
  return v;
};
/** Validate a budget against the hard ceilings. Unknown keys are refused so a typo cannot silently disable a limit. */
export function resolveBudget(b = {}) {
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new RuntimeConfigError("budget must be an object");
  const known = new Set(Object.keys(DEFAULT_BUDGET));
  for (const k of Object.keys(b)) if (!known.has(k)) throw new RuntimeConfigError(`unknown budget key ${k}`);
  const x = { ...DEFAULT_BUDGET, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
  const out = {
    maxTurnsPerRole: posInt("maxTurnsPerRole", x.maxTurnsPerRole, HARD_LIMITS.maxTurnsPerRole, 2),
    maxToolCallsPerRole: posInt("maxToolCallsPerRole", x.maxToolCallsPerRole, HARD_LIMITS.maxToolCallsPerRole),
    maxInputTokens: posInt("maxInputTokens", x.maxInputTokens, HARD_LIMITS.maxInputTokens),
    maxOutputTokensPerCall: HARD_LIMITS.maxOutputTokensPerCall,
    maxCostUsd: null, pricing: null,
  };
  if (x.pricing != null) {
    if (typeof x.pricing !== "object") throw new RuntimeConfigError("pricing must be { inputPerMTok, outputPerMTok }");
    out.pricing = Object.freeze({ inputPerMTok: rate("inputPerMTok", x.pricing.inputPerMTok), outputPerMTok: rate("outputPerMTok", x.pricing.outputPerMTok) });
  }
  if (x.maxCostUsd != null) {
    if (typeof x.maxCostUsd !== "number" || !Number.isFinite(x.maxCostUsd) || x.maxCostUsd <= 0 || x.maxCostUsd > HARD_LIMITS.maxCostUsd) throw new RuntimeConfigError(`budget.maxCostUsd must be a number above 0 and at most ${HARD_LIMITS.maxCostUsd}`);
    if (!out.pricing) throw new RuntimeConfigError("a cost cap needs explicit pricing (inputPerMTok and outputPerMTok in USD): prices are not built in, and an unpriced cap cannot be enforced");
    out.maxCostUsd = x.maxCostUsd;
  }
  return Object.freeze(out);
}

/** Estimated cost from token usage and the supplied rates; null when no rates were given. */
export const estimateCost = (usage, pricing) => pricing ? Math.round(((usage.input * pricing.inputPerMTok + usage.output * pricing.outputPerMTok) / 1e6) * 1e6) / 1e6 : null;

/**
 * Which budget, if any, is exhausted. `projectedInput` is the input of the next call (at least the last call's: the
 * conversation only grows), so the check can stop a call before it is made instead of after.
 */
export function budgetExceeded(budget, usage, projectedInput = 0) {
  if (usage.input > budget.maxInputTokens) return { what: "input_tokens", limit: budget.maxInputTokens, used: usage.input };
  if (budget.maxCostUsd != null) {
    const cost = estimateCost(usage, budget.pricing);
    if (cost > budget.maxCostUsd) return { what: "cost_usd", limit: budget.maxCostUsd, used: cost };
    if (projectedInput > 0) {
      const next = estimateCost({ input: usage.input + projectedInput, output: usage.output + budget.maxOutputTokensPerCall }, budget.pricing);
      if (next > budget.maxCostUsd) return { what: "cost_usd_projected", limit: budget.maxCostUsd, used: cost, projected: next };
    }
  }
  if (projectedInput > 0 && usage.input + projectedInput > budget.maxInputTokens) return { what: "input_tokens_projected", limit: budget.maxInputTokens, used: usage.input, projected: usage.input + projectedInput };
  return null;
}

/* ---------- mode ---------- */
/**
 * Resolve and validate the runtime mode. Throws RuntimeConfigError before anything runs when the request is
 * ambiguous or would mislabel a run. Legacy inference: offline:true -> offline, replay -> replay, a liveClient() ->
 * live (still needs allowLive), any other client -> mock.
 */
export function resolveRuntime({ mode, client = null, offline = false, replay = null, allowLive = false } = {}) {
  if (mode !== undefined && mode !== null && !RUNTIME_MODES.includes(mode)) throw new RuntimeConfigError(`mode must be one of ${RUNTIME_MODES.join(", ")}`);
  if (allowLive !== true && allowLive !== false) throw new RuntimeConfigError("allowLive must be true or false");
  const live = isLiveClient(client);
  const want = mode ?? (offline ? "offline" : replay ? "replay" : client ? (live ? "live" : "mock") : null);
  if (!want) throw new RuntimeConfigError("runCrew needs a mode: a model client, offline:true or a replay transcript. It never falls back to offline silently");
  if (offline && want !== "offline") throw new RuntimeConfigError(`offline:true conflicts with mode ${want}`);
  if (replay && want !== "replay") throw new RuntimeConfigError(`a replay transcript conflicts with mode ${want}`);
  if (allowLive && want !== "live") throw new RuntimeConfigError(`allowLive is only valid with mode live, not ${want}`);
  let runClient = null, replayInfo = null;
  if (want === "live") {
    if (!live) throw new RuntimeConfigError("mode live needs a client built by liveClient(); an injected client is mock, never live");
    if (!allowLive) throw new RuntimeConfigError("LIVE needs an explicit opt-in (allowLive: true, or --live on the command line)");
    runClient = client;
  } else if (want === "mock") {
    if (!client || typeof client.messages?.create !== "function") throw new RuntimeConfigError("mode mock needs an injected client with messages.create");
    if (live) throw new RuntimeConfigError("a client built by liveClient() makes real API calls and cannot be labelled mock");
    runClient = client;
  } else if (want === "replay") {
    if (client) throw new RuntimeConfigError("mode replay builds its own client from the transcript; do not pass a client");
    const t = validateTranscript(replay);
    runClient = replayClient(t);
    replayInfo = { transcript_sha256: sha256(t), source_mode: t.source_mode, model: t.model, responses: t.responses.length };
  } else if (client) throw new RuntimeConfigError("mode offline takes no client");
  return { mode: want, client: runClient, replay: replayInfo, transcriptModel: replayInfo?.model ?? null };
}

/** What a run says about itself. Built from the resolved mode, never from a client's own properties. */
export function provenance({ mode, model, budget, usage, replay = null, allowLive = false }) {
  const apiCalled = mode === "live" && usage.calls > 0;
  return {
    mode, label: mode.toUpperCase(),
    model: mode === "offline" ? null : model,
    endpoint: mode === "live" ? LIVE_ENDPOINT : null,
    network: mode === "live" ? "anthropic_api" : "none",
    api_called: apiCalled, live_opt_in: mode === "live" ? allowLive === true : false,
    billable: mode === "live",
    replay_of: replay ? { source_mode: replay.source_mode, transcript_sha256: replay.transcript_sha256, responses: replay.responses } : null,
    budget: { max_turns_per_role: budget.maxTurnsPerRole, max_tool_calls_per_role: budget.maxToolCallsPerRole, max_input_tokens: budget.maxInputTokens, max_output_tokens_per_call: budget.maxOutputTokensPerCall, max_cost_usd: budget.maxCostUsd, pricing_usd_per_mtok: budget.pricing },
    usage: { model_calls: usage.calls, input_tokens: usage.input, output_tokens: usage.output, ...(mode === "replay" ? { recorded: true } : {}) },
    cost_usd_estimate: mode === "live" ? estimateCost(usage, budget.pricing) : 0,
    secrets_in_output: false,
  };
}

/* ---------- transcript (record live/mock, replay without a network) ---------- */
export const requestDigest = (req) => {
  const system = Array.isArray(req.system)
    ? req.system.map((b) => typeof b === "string" ? b : b?.text || "").join("\n")
    : req.system;
  return sha256({ model: req.model, system, tools: req.tools, messages: req.messages });
};

export function makeTranscript({ source_mode, model, corpus_sha256, responses }) {
  return { schema: TRANSCRIPT_SCHEMA, synthetic: true, source_mode, model, corpus_sha256, responses };
}

const ROLES = new Set(["supply_risk", "planning", "audit"]);
/** Validate a recorded transcript before it can drive a replay. Fails closed. */
export function validateTranscript(t) {
  if (!t || typeof t !== "object" || Array.isArray(t)) throw new RuntimeConfigError("replay transcript must be an object");
  let text;
  try { text = JSON.stringify(t); } catch { throw new RuntimeConfigError("replay transcript must be plain JSON"); }
  if (text.length > HARD_LIMITS.maxTranscriptBytes) throw new RuntimeConfigError("replay transcript is too large");
  if (t.schema !== TRANSCRIPT_SCHEMA) throw new RuntimeConfigError(`replay transcript schema must be ${TRANSCRIPT_SCHEMA}`);
  if (t.synthetic !== true) throw new RuntimeConfigError("replay transcript must be marked synthetic: true");
  if (!["live", "mock"].includes(t.source_mode)) throw new RuntimeConfigError("replay transcript source_mode must be live or mock");
  if (typeof t.model !== "string" || !t.model || t.model.length > 80) throw new RuntimeConfigError("replay transcript needs a model id");
  if (SECRETISH.test(text)) throw new RuntimeConfigError("replay transcript contains key-like text; refusing it");
  const max = HARD_LIMITS.maxTurnsPerRole * ROLES.size;
  if (!Array.isArray(t.responses) || !t.responses.length || t.responses.length > max) throw new RuntimeConfigError(`replay transcript needs 1 to ${max} responses`);
  for (const r of t.responses) {
    if (!r || !ROLES.has(r.role) || !Number.isInteger(r.n) || r.n < 1 || r.n > HARD_LIMITS.maxTurnsPerRole) throw new RuntimeConfigError("replay response needs a known role and turn number");
    if (!/^[0-9a-f]{64}$/.test(r.request_sha256 || "")) throw new RuntimeConfigError("replay response needs request_sha256");
    const x = r.response;
    if (!x || typeof x.stop_reason !== "string" || !Array.isArray(x.content)) throw new RuntimeConfigError("replay response needs stop_reason and content");
  }
  return structuredClone(t);
}

export function assertTranscriptCorpus(t, corpusSha256) {
  if (typeof corpusSha256 !== "string" || !/^[0-9a-f]{64}$/.test(corpusSha256)) throw new RuntimeConfigError("replay transcript needs a valid corpus_sha256");
  if (t.corpus_sha256 !== corpusSha256) throw new RuntimeConfigError("replay transcript corpus_sha256 does not match the current corpus");
  return true;
}

/** A client that re-serves recorded responses. It never touches the network; a request that differs from the recording stops the run. */
export function replayClient(t) {
  const counts = {};
  return { messages: { create: async (req) => {
    const systemText = Array.isArray(req.system)
      ? req.system.map((b) => typeof b === "string" ? b : b?.text || "").join("\n")
      : String(req.system || "");
    const role = /ROLE: (\w+)/.exec(systemText)?.[1] ?? "unknown";
    counts[role] = (counts[role] || 0) + 1;
    const rec = t.responses.find((r) => r.role === role && r.n === counts[role]);
    if (!rec) throw new Error(`replay exhausted: no recorded response for ${role} turn ${counts[role]}`);
    if (rec.request_sha256 !== requestDigest(req)) throw new Error(`replay diverged at ${role} turn ${counts[role]}: the request differs from the recording`);
    return structuredClone(rec.response);
  } } };
}
