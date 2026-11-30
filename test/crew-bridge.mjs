import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { routePrompt, validateRunRequest } from "../mcp/crew-bridge.mjs";

const check = (label, fn) => { try { fn(); console.log(`  ok   ${label}`); } catch (e) { console.error(`  FAIL ${label}: ${e.message}`); process.exitCode = 1; } };

check("routes explicit part numbers", () => {
  assert.deepEqual(routePrompt("Revisa FX-POW-1784 y FX-MLC-1007"), { parts: ["FX-POW-1784", "FX-MLC-1007"], all: false });
  assert.deepEqual(routePrompt("Revisa fx-pow-1784"), { parts: ["FX-POW-1784"], all: false });
});
check("routes a known supplier without trusting arbitrary text", () => {
  const routed = routePrompt("Analiza Distribuidor Norte por cuatro semanas");
  assert.equal(routed.supplier, "Distribuidor Norte");
  assert.equal(routed.all, false);
  assert.equal(routePrompt("Analiza supplier inventado por cuatro semanas").all, true);
});
check("rejects empty or oversized request", () => {
  assert.throws(() => validateRunRequest({ prompt: "" }), /non-empty/);
  assert.throws(() => validateRunRequest({ prompt: "x".repeat(501) }), /500/);
  assert.throws(() => validateRunRequest({ prompt: "x", lang: "fr" }), /lang/);
});
check("accepts bounded offline request", () => {
  assert.deepEqual(validateRunRequest({ prompt: "Revisa shortage AY", lang: "es" }), { prompt: "Revisa shortage AY", lang: "es" });
});

const port = 8791;
const child = spawn(process.execPath, ["mcp/crew-bridge.mjs", "--port", String(port)], { cwd: new URL("..", import.meta.url).pathname, stdio: ["ignore", "pipe", "pipe"] });
let output = "";
child.stdout.on("data", (b) => { output += b; });
child.stderr.on("data", (b) => { output += b; });
try {
  let health;
  for (let i = 0; i < 30; i++) {
    try { health = await fetch(`http://127.0.0.1:${port}/health`); if (health.ok) break; } catch {}
    await delay(100);
  }
  const healthBody = health ? await health.json() : null;
  check("health endpoint reports offline-only bridge", () => { assert.ok(health?.ok); assert.deepEqual(healthBody, { status: "ok", mode: "offline", writes: false }); });
  const trustedHealth = await fetch(`http://127.0.0.1:${port}/health`, { headers: { origin: "https://andreevazquez.github.io" } });
  const untrustedHealth = await fetch(`http://127.0.0.1:${port}/health`, { headers: { origin: "https://evil.example" } });
  check("allows the deployed Control Room origin and rejects arbitrary web origins", () => {
    assert.equal(trustedHealth.status, 200);
    assert.equal(trustedHealth.headers.get("access-control-allow-origin"), "https://andreevazquez.github.io");
    assert.equal(untrustedHealth.status, 403);
  });
  const started = await fetch(`http://127.0.0.1:${port}/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "Revisa el riesgo de shortage de FX-POW-1784", lang: "es" }) });
  const startedBody = await started.json();
  check("POST /run returns a run id without exposing a secret", () => { assert.equal(started.status, 202); assert.match(startedBody.run_id, /^crew-/); assert.equal(startedBody.mode, "offline"); });
  const first = startedBody;
  let finalBody;
  for (let i = 0; i < 80; i++) { const r = await fetch(`http://127.0.0.1:${port}/runs/${first.run_id}`); finalBody = await r.json(); if (["complete", "error"].includes(finalBody.status)) break; await delay(100); }
  check("GET /runs/:id returns incremental trace and final report", () => { assert.equal(finalBody.status, "complete"); assert.equal(finalBody.mode, "offline"); assert.ok(finalBody.trace.length > 0); assert.match(finalBody.report, /offline|offline trace/i); assert.ok(!JSON.stringify(finalBody).match(/sk-[A-Za-z0-9_-]{8,}/)); });
} finally { child.kill("SIGTERM"); await delay(100); }
if (process.exitCode) { console.error(output); }
else console.log("All crew bridge checks passed");
