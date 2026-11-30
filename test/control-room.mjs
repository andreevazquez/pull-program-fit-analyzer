import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const html = readFileSync(join(root, "docs", "control-room-v2.html"), "utf8");
let failures = 0;
const check = (label, ok) => { console.log(`  ${ok ? "ok  " : "FAIL"} ${label}`); if (!ok) failures++; };

check("offline user console exists", html.includes('id="crewConsole"') && html.includes('id="crewPrompt"'));
check("offline run is explicitly labeled", html.includes("OFFLINE · DETERMINISTIC PLAYBOOK"));
check("console uses approved use cases", ["shortage", "supplier exposure", "audit"].every((x) => html.toLowerCase().includes(x)));
check("procurement readiness block exists", html.includes('id="procurementReadiness"'));
check("procurement readiness loads deterministic data", html.includes('procurement-readiness.mjs'));
check("OTIF synthetic metric is visible", html.includes("OTIF · 71.4%") && /synthetic/i.test(html));
check("unit fill synthetic metric is visible", html.includes("Unit fill · 98.7%") && html.includes("Line fill"));
check("CCC synthetic metric is visible", html.includes("CCC · 48.5 days") && html.includes("DSO"));
check("offline response does not claim live", html.includes("No model call · no purchase action"));
check("Control Room localizes console controls and prompt payloads", html.includes("set('#answerLabel','Crew response')") && html.includes("data-prompt-en"));
check("fallback answers state their scope instead of inventing part findings", html.includes("Bridge unavailable") && !html.includes("Planning reviews FX-POW-1784, FX-DIS-1910 and FX-BOA-1567 against VMI agreements and lead time."));
check("trace replay ends with all stations complete", html.includes("if(pos===events.length&&events.length){document.querySelectorAll('.station').forEach") && html.includes("REPLAY"));

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log("\nAll Control Room offline console checks passed");
