#!/usr/bin/env node
// Local-only offline runtime bridge for the Planning Crew User Console.
// It exposes no model, no API key, no external writes and no CSV/file-path input.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { connectMcp } from "./agent.mjs";
import { loadCorpus } from "./retrieval.mjs";
import { runCrew } from "./crew.mjs";

export const BRIDGE_LIMITS = Object.freeze({
  maxPromptChars: 500,
  maxBodyBytes: 16_384,
  maxJobs: 1,
  maxRetainedJobs: 20,
  jobTtlMs: 10 * 60 * 1000,
});
const KNOWN_SUPPLIERS = ["Distribuidor Norte", "Distribuidor Pacífico", "Franchise Direct", "Broker Bajío"];
const TRUSTED_ORIGINS = new Set([
  "https://andreevazquez.github.io",
  "http://localhost",
  "http://127.0.0.1",
]);
const jobs = new Map();
let activeJob = null;

function isTrustedOrigin(origin) {
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return TRUSTED_ORIGINS.has(url.origin)
      || ((url.hostname === "localhost" || url.hostname === "127.0.0.1") && url.port !== "");
  } catch { return false; }
}

const json = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  });
  res.end(text);
};
const cleanText = (value) => typeof value === "string" ? value.trim() : "";

function pruneJobs(now = Date.now()) {
  for (const [runId, job] of jobs) {
    if (job.status !== "running" && now - Date.parse(job.created_at) > BRIDGE_LIMITS.jobTtlMs) jobs.delete(runId);
  }
  while (jobs.size > BRIDGE_LIMITS.maxRetainedJobs) {
    const oldest = jobs.keys().next().value;
    if (!oldest) break;
    jobs.delete(oldest);
  }
}

export function validateRunRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("request body must be an object");
  const prompt = cleanText(body.prompt);
  if (!prompt) throw new Error("prompt must be non-empty");
  if (prompt.length > BRIDGE_LIMITS.maxPromptChars) throw new Error(`prompt must be at most ${BRIDGE_LIMITS.maxPromptChars} characters`);
  const lang = body.lang === undefined ? "es" : body.lang;
  if (lang !== "es" && lang !== "en") throw new Error("lang must be es or en");
  return { prompt, lang };
}

export function routePrompt(prompt) {
  const parts = [...new Set((prompt.match(/\bFX-[A-Z0-9]+-\d+\b/gi) || []).map((part) => part.toUpperCase()))].slice(0, 25);
  if (parts.length) return { parts, all: false };
  const lower = prompt.toLocaleLowerCase("es-MX");
  const supplier = KNOWN_SUPPLIERS.find((name) => lower.includes(name.toLocaleLowerCase("es-MX")));
  return supplier ? { supplier, all: false } : { all: true };
}

function publicJob(job) {
  const body = { run_id: job.run_id, status: job.status, mode: "offline", trace: job.trace };
  if (job.status === "complete" && job.result) Object.assign(body, job.result);
  if (job.status === "error") body.error = job.error;
  return body;
}

async function executeJob(job, request) {
  let mcp;
  try {
    mcp = await connectMcp();
    const task = { ...routePrompt(request.prompt), request: request.prompt };
    const result = await runCrew({
      task,
      offline: true,
      mcp,
      index: loadCorpus(),
      lang: request.lang,
      log: () => {},
      onTrace: (entry) => { job.trace.push(entry); },
    });
    job.trace = result.trace?.entries || job.trace;
    job.status = result.status === "complete" ? "complete" : "error";
    job.result = {
      report: result.report,
      task: result.task,
      verdict: result.audit?.final || null,
      audit: result.audit ? { final: result.audit.final, numbers: result.audit.report?.numbers || null } : null,
    };
    if (job.status === "error") job.error = result.error || `${result.status} at ${result.stage || "crew"}`;
  } catch (error) {
    job.status = "error";
    job.error = String(error?.message || error).slice(0, 240);
  } finally {
    activeJob = null;
    try { await mcp?.close?.(); } catch {}
  }
}

async function readBody(req) {
  let total = 0;
  const chunks = [];
  for await (const chunk of req) {
    total += chunk.length;
    if (total > BRIDGE_LIMITS.maxBodyBytes) throw new Error("request body too large");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("request body must be valid JSON"); }
}

export function createBridgeServer() {
  return createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (!isTrustedOrigin(origin)) return json(res, 403, { error: "origin not allowed" });
    if (origin) res.setHeader("access-control-allow-origin", origin);
    if (req.method === "OPTIONS") return json(res, 204, {});
    pruneJobs();
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { status: "ok", mode: "offline", writes: false });
    if (req.method === "POST" && url.pathname === "/run") {
      try {
        const request = validateRunRequest(await readBody(req));
        if (activeJob) return json(res, 409, { error: "another offline run is already active" });
        const run_id = `crew-${Date.now()}-${randomUUID().slice(0, 8)}`;
        const job = { run_id, status: "running", trace: [], created_at: new Date().toISOString() };
        pruneJobs();
        jobs.set(run_id, job); activeJob = job;
        void executeJob(job, request);
        return json(res, 202, { run_id, status: "running", mode: "offline" });
      } catch (error) { return json(res, 400, { error: String(error?.message || error).slice(0, 240) }); }
    }
    const match = req.method === "GET" && url.pathname.match(/^\/runs\/([A-Za-z0-9-]+)$/);
    if (match) {
      const job = jobs.get(match[1]);
      return job ? json(res, 200, publicJob(job)) : json(res, 404, { error: "run not found" });
    }
    return json(res, 404, { error: "not found" });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const index = process.argv.indexOf("--port");
  const port = Number(index >= 0 ? process.argv[index + 1] : 8787);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) { console.error("--port must be an integer between 1024 and 65535"); process.exit(2); }
  const server = createBridgeServer();
  server.listen(port, "127.0.0.1", () => console.log(`Planning Crew offline bridge listening on http://127.0.0.1:${port}`));
}
