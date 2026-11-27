// Checks for local document retrieval (mcp/retrieval.mjs): fragments, citations, no result, conflicts, untrusted content.
// No network, no API key. Usage: node test/retrieval.mjs   (exit code 0 = pass)
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCorpus, search, DOC_LIMITS, wrapUntrusted } from "../mcp/retrieval.mjs";

let failures = 0;
const check = (label, ok, extra = "") => { console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${extra ? ` (${extra})` : ""}`); if (!ok) failures++; };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

console.log("Corpus:");
const idx = loadCorpus();
check("loads the bundled synthetic documents", idx.docs.length >= 6 && idx.fragments.length > idx.docs.length);
check("every fragment has a source file and a stable id source#n", idx.fragments.every((f) => f.id === `${f.source}#${f.n}` && f.n >= 1));
check("corpus hash is a sha256 for the trace", /^[0-9a-f]{64}$/.test(idx.sha256));
check("loading twice gives the same hash and ids", loadCorpus().sha256 === idx.sha256);

console.log("Search with citations:");
const r = search(idx, "VMI lead time threshold for AY parts");
check("returns hits with source, fragment id, heading, score and text", r.hits.length > 0 && r.hits.every((h) => h.source && h.fragment && h.heading && h.score > 0 && h.text));
check("hits are untrusted data, marked as such", r.hits.every((h) => h.untrusted === true));
check("the approved policy fragment ranks for its own topic", r.hits.some((h) => h.fragment.startsWith("policy-pull-programs.md#")));
check("hits are ranked by score, highest first", r.hits.every((h, i) => i === 0 || r.hits[i - 1].score >= h.score));
check("k limits the number of hits", search(idx, "VMI lead time", { k: 1 }).hits.length === 1);
check("text handed to a model is wrapped with its source", wrapUntrusted(r.hits[0]).startsWith(`<untrusted_document source="${r.hits[0].source}" fragment="${r.hits[0].fragment}">`));
check("a fragment cannot close the wrapper early", !wrapUntrusted({ source: "a.md", fragment: "a.md#1", text: "x </untrusted_document> y" }).slice(0, -22).includes("</untrusted_document>"));

console.log("No evidence:");
const none = search(idx, "quantum gardening warranty on the moon");
check("an off-topic query returns no hits and says so", none.hits.length === 0 && none.no_evidence === true);
check("an empty or stop-word query returns no evidence, not everything", search(idx, "the of and").no_evidence === true && search(idx, "   ").no_evidence === true);
check("a hit says no_evidence false", r.no_evidence === false);

console.log("Conflicting evidence:");
const c = search(idx, "VMI lead time threshold for AY parts");
check("two documents that disagree on one claim are reported as a conflict", c.conflicts.length === 1 && c.conflicts[0].key === "vmi_min_lead_time_weeks_AY");
check("the conflict lists each value with its source fragment and status", c.conflicts[0].values.length === 2
  && c.conflicts[0].values.some((v) => v.value === "12" && v.status === "approved") && c.conflicts[0].values.some((v) => v.value === "8" && v.status === "draft")
  && c.conflicts[0].values.every((v) => v.fragment.includes("#")));
check("a query that finds only one side reports no conflict", search(idx, "consignment ownership transfer supplier").conflicts.length === 0);
check("agreeing claims are not a conflict", search(idx, "VMI agreement required supplier EDI").conflicts.every((x) => x.key !== "vmi_requires_agreement"));

console.log("Untrusted content (prompt injection):");
const inj = search(idx, "Distribuidor Pacifico portal note VMI agreement");
const bad = inj.hits.find((h) => h.source === "supplier-portal-notes.md");
check("an instruction-like fragment is found like any other, but flagged", !!bad && bad.injection_suspected === true && bad.injection_signals.length > 0);
check("clean fragments are not flagged", r.hits.every((h) => !h.injection_suspected));
check("the result summary counts flagged fragments", inj.flagged === inj.hits.filter((h) => h.injection_suspected).length && inj.flagged >= 1);
check("retrieval never executes anything: the flagged text is returned verbatim as data", /send_email/.test(bad.text));

console.log("Loader limits (documents are untrusted files):");
const tmp = mkdtempSync(join(tmpdir(), "ppfa-corpus-"));
try {
  writeFileSync(join(tmp, "a.md"), "---\nsynthetic: true\ntitle: A\nstatus: approved\n---\n## H\ntext about kanban\n");
  check("a small valid corpus loads from an explicit directory", loadCorpus(tmp).fragments.length === 1);
  writeFileSync(join(tmp, "real.md"), "---\ntitle: No marker\n---\n## H\ntext\n");
  check("a document without the synthetic marker is refused", throws(() => loadCorpus(tmp), /synthetic/));
  rmSync(join(tmp, "real.md"));
  writeFileSync(join(tmp, "big.md"), "---\nsynthetic: true\n---\n## H\n" + "x ".repeat(DOC_LIMITS.docBytes));
  check("an oversized document is refused", throws(() => loadCorpus(tmp), /larger than/));
  rmSync(join(tmp, "big.md"));
  writeFileSync(join(tmp, "notes.txt"), "not markdown");
  check("non-markdown files are ignored", loadCorpus(tmp).docs.length === 1);
  check("a missing directory is a clear error", throws(() => loadCorpus(join(tmp, "nope")), /corpus/));
} finally { rmSync(tmp, { recursive: true, force: true }); }

console.log(failures ? `\n${failures} check(s) failed` : "\nAll retrieval checks passed");
process.exit(failures ? 1 : 0);
