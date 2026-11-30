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
check("OTIF is unavailable without order-line data", html.includes("OTIF · unavailable"));
check("fill rate is labeled as proxy", html.includes("Fill rate · proxy"));
check("CCC is partial without DSO and DPO", html.includes("CCC · partial"));
check("offline response does not claim live", html.includes("No model call · no purchase action"));

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log("\nAll Control Room offline console checks passed");
