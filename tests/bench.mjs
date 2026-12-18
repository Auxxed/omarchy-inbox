import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (src) => vm.runInNewContext(
  src.replace(/^\.pragma library\s*/, "") +
  "\n({parseRows, parseState, merge, listing, look, plain, unmark})"
);

const oldB = load(execFileSync("git", ["show", "d2d9210f67ca:Inbox.js"], { cwd: ROOT, encoding: "utf8" }));
const newB = load(fs.readFileSync(path.join(ROOT, "Inbox.js"), "utf8"));

const now = 1750000000;
const sampleRows = Array.from({ length: 600 }, (_, i) => ({
  key: "notif_" + i, ts: now - i * 400, closed_ts: now - i * 400 + 5,
  closed_reason: i % 2 ? "expired" : "dismissed",
  app: "App" + (i % 10), source: "src",
  summary: "Build finished for project #" + i + " cleanly",
  body: "Line 1 of notification " + i + "\nLine 2 with details about task " + i,
  glyph: "", appIcon: "mail-unread", urgency: i % 3, execArgv: ""
}));
const jsonText = JSON.stringify(sampleRows);
const stateJson = JSON.stringify({ seenAt: now - 3600, clearedAt: 0, removed: Array.from({ length: 400 }, (_, i) => "old_" + i) });
const parsedOld = oldB.parseRows(jsonText, false);
const parsedNew = newB.parseRows(jsonText, false);

function runCycle(B, parsed) {
  const pr = B.parseRows(jsonText, false);
  const ps = B.parseState(stateJson);
  const m = B.merge(pr, [], parsed, ps, now, 7);
  const lst = B.listing(m, now, 600);
  const lk = B.look(m, ps.seenAt, false, true);
  return lst.items.length + lk.count;
}

for (let i = 0; i < 10; i++) { runCycle(oldB, parsedOld); runCycle(newB, parsedNew); }

const ITERS = 50;
let t0 = performance.now(), sinkOld = 0;
for (let i = 0; i < ITERS; i++) sinkOld += runCycle(oldB, parsedOld);
const dtOld = performance.now() - t0;

let t1 = performance.now(), sinkNew = 0;
for (let i = 0; i < ITERS; i++) sinkNew += runCycle(newB, parsedNew);
const dtNew = performance.now() - t1;

// Isolated listing(600) + parseState(400) hot-path benchmark
const mOld = oldB.merge(parsedOld, [], parsedOld, oldB.parseState(stateJson), now, 7);
const mNew = newB.merge(parsedNew, [], parsedNew, newB.parseState(stateJson), now, 7);
let t2 = performance.now(), lOld = 0;
for (let i = 0; i < 200; i++) { lOld += oldB.listing(mOld, now, 600).items.length + oldB.parseState(stateJson).removed.length; }
const dtHotOld = performance.now() - t2;

let t3 = performance.now(), lNew = 0;
for (let i = 0; i < 200; i++) { lNew += newB.listing(mNew, now, 600).items.length + newB.parseState(stateJson).removed.length; }
const dtHotNew = performance.now() - t3;

if (sinkOld !== sinkNew || lOld !== lNew) throw new Error(`Mismatch: ${sinkOld}/${sinkNew}, ${lOld}/${lNew}`);
console.log(`Full 600-row cycle x${ITERS}: baseline=${dtOld.toFixed(2)} ms, optimized=${dtNew.toFixed(2)} ms -> ${(dtOld / dtNew).toFixed(1)}x faster`);
console.log(`listing+parseState hot path x200: baseline=${dtHotOld.toFixed(2)} ms, optimized=${dtHotNew.toFixed(2)} ms -> ${(dtHotOld / dtHotNew).toFixed(1)}x faster`);
