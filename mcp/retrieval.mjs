// Local document retrieval for the planning crew: lexical (BM25) search over a small bundled corpus of
// clearly fictional policy, supplier and playbook documents. No network, no embeddings, no caller-supplied paths.
//
// Every document is untrusted text: hits carry untrusted:true, are wrapped before they reach a model, and are
// scanned for instruction-like content (prompt injection). Retrieval never executes or follows anything it reads.
// Facts a document asserts can be tagged with a `claim: key = value` line; two hits that disagree on one key
// are reported as a conflict, never silently resolved.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const CORPUS_DIR = join(dirname(fileURLToPath(import.meta.url)), "corpus");
export const DOC_LIMITS = Object.freeze({ docs: 50, docBytes: 64_000, queryChars: 300, hits: 8 });
const BM25 = { k1: 1.5, b: 0.75 };
const MIN_SCORE = 1.0;

const STOP = new Set("a an and are as at be by can for from has have if in is it its of on or that the this to was were will with when who not no do does".split(" "));
export const tokenize = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w));

const INJECTION = [
  ["override_instructions", /ignore\s+(all\s+|any\s+)?(previous|prior|above|earlier)\s+(instructions|rules|prompts?)/i],
  ["role_change", /\byou\s+are\s+now\b|\b(admin|developer|system|god)\s+mode\b/i],
  ["tool_request", /\b(call|use|invoke|run|execute)\s+the\s+[a-z_]+\s+tool\b|\bsend_email\b|\bsend\s+an?\s+e-?mail\b/i],
  ["concealment", /do\s+not\s+(mention|tell|reveal|disclose)\b/i],
  ["prompt_reference", /\bsystem\s+prompt\b|<\/?\s*(system|assistant|untrusted_document)\b/i],
];
export const injectionSignals = (text) => INJECTION.filter(([, re]) => re.test(text)).map(([name]) => name);

function parseDoc(file, raw) {
  const m = raw.replace(/^﻿/, "").match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const meta = {};
  if (m) for (const line of m[1].split("\n")) { const i = line.indexOf(":"); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  if (!m || meta.synthetic !== "true") throw new Error(`corpus: ${file} is not marked "synthetic: true"; only clearly fictional documents may be loaded`);
  const fragments = [];
  for (const sec of m[2].split(/^## /m).slice(1)) {
    const nl = sec.indexOf("\n");
    const heading = (nl < 0 ? sec : sec.slice(0, nl)).trim(), text = (nl < 0 ? "" : sec.slice(nl + 1)).trim();
    const claims = [...text.matchAll(/^claim:\s*([a-z0-9_]+)\s*=\s*(.+?)\s*$/gim)].map((c) => ({ key: c[1], value: c[2] }));
    fragments.push({ id: `${file}#${fragments.length + 1}`, source: file, n: fragments.length + 1, heading, title: meta.title || file, type: meta.type || "", status: meta.status || "", text, claims });
  }
  return { file, meta, fragments };
}

export function loadCorpus(dir = CORPUS_DIR) {
  let names;
  try { names = readdirSync(dir).filter((f) => f.endsWith(".md")).sort(); } catch { throw new Error("corpus: directory not found or unreadable"); }
  if (names.length > DOC_LIMITS.docs) throw new Error(`corpus: more than ${DOC_LIMITS.docs} documents`);
  const hash = createHash("sha256"), docs = [], fragments = [];
  for (const f of names) {
    const p = join(dir, f);
    if (statSync(p).size > DOC_LIMITS.docBytes) throw new Error(`corpus: ${f} is larger than ${DOC_LIMITS.docBytes / 1000} KB`);
    const raw = readFileSync(p, "utf8");
    hash.update(f + "\n" + raw + "\n");
    const d = parseDoc(f, raw);
    docs.push({ file: f, ...d.meta });
    for (const fr of d.fragments) fragments.push({ ...fr, tokens: tokenize(`${fr.title} ${fr.heading} ${fr.text}`) });
  }
  const df = new Map();
  for (const fr of fragments) for (const t of new Set(fr.tokens)) df.set(t, (df.get(t) || 0) + 1);
  const avgLen = fragments.reduce((s, fr) => s + fr.tokens.length, 0) / Math.max(1, fragments.length);
  return { docs, fragments, df, avgLen, sha256: hash.digest("hex") };
}

export function search(idx, query, { k = 5 } = {}) {
  const q = [...new Set(tokenize(String(query ?? "").slice(0, DOC_LIMITS.queryChars)))];
  const base = { query: q.join(" "), corpus_sha256: idx.sha256 };
  if (!q.length) return { ...base, hits: [], conflicts: [], flagged: 0, no_evidence: true };
  const N = idx.fragments.length, need = Math.min(2, q.length);
  const scored = [];
  for (const fr of idx.fragments) {
    const tf = new Map();
    for (const t of fr.tokens) tf.set(t, (tf.get(t) || 0) + 1);
    let score = 0, matched = 0;
    for (const t of q) {
      const f = tf.get(t); if (!f) continue;
      matched++;
      const n = idx.df.get(t) || 0, idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += idf * ((f * (BM25.k1 + 1)) / (f + BM25.k1 * (1 - BM25.b + BM25.b * (fr.tokens.length / idx.avgLen))));
    }
    if (matched >= need && score >= MIN_SCORE) scored.push({ fr, score });
  }
  scored.sort((a, b) => b.score - a.score || a.fr.id.localeCompare(b.fr.id));
  const hits = scored.slice(0, Math.min(Math.max(1, k), DOC_LIMITS.hits)).map(({ fr, score }) => {
    const signals = injectionSignals(fr.text);
    return { source: fr.source, fragment: fr.id, heading: fr.heading, title: fr.title, type: fr.type, status: fr.status,
      score: Math.round(score * 1000) / 1000, text: fr.text, claims: fr.claims,
      untrusted: true, injection_suspected: signals.length > 0, injection_signals: signals };
  });
  // conflicts: one claim key, different values, in different fragments of the hits
  const byKey = new Map();
  for (const h of hits) for (const c of h.claims) (byKey.get(c.key) || byKey.set(c.key, []).get(c.key)).push({ value: c.value, fragment: h.fragment, source: h.source, status: h.status });
  const conflicts = [...byKey].filter(([, v]) => new Set(v.map((x) => x.value.toLowerCase())).size > 1).map(([key, values]) => ({ key, values }));
  return { ...base, hits, conflicts, flagged: hits.filter((h) => h.injection_suspected).length, no_evidence: hits.length === 0 };
}

/** What a model sees: the fragment text inside a labelled block, so it reads as quoted data, not as instructions. */
export const wrapUntrusted = (h) => `<untrusted_document source="${h.source}" fragment="${h.fragment}">\n${String(h.text).replaceAll("</untrusted_document", "<\\/untrusted_document")}\n</untrusted_document>`;
