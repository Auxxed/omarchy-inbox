import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "Inbox.js"), "utf8").replace(/^\.pragma library\s*/, "");
const B = vm.runInNewContext(src + "\n({plain,unmark,hidden,safeGlyph,parseArgv,cleanRow,parseRows,serialise,keepDays,emptyState,parseState,serialiseState,withSeen,withCleared,withRemoved,pruneRemoved,merge,isNew,newRows,dayLabel,listing,look,headline,ipcStatus,ipcList,parseQuiet,MAX_ROWS,MIN_TS,MAX_TS})");

function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CHARS = ["a", " ", "\t", "\n", "\r", "<", ">", "&lt;", "&gt;", "&#60;", "<b>", "<img src=x>", "\u202E", "\u200B", "\uFEFF", "\uD83D\uDE00", "hello", "123"];
function randText(rng, n) {
  let s = "";
  for (let i = 0; i < n; i++) s += CHARS[Math.floor(rng() * CHARS.length)];
  return s;
}

// Regression property test for commit d2d9210: HTML-entity tooltip markup injection
test("Bug-fix property (d2d9210): look().tooltip never contains <, >, newlines, or hidden chars", () => {
  const rng = makeRng(0xd2d9210);
  const now = 1750000000;
  for (let i = 0; i < 400; i++) {
    const rawSummary = randText(rng, 25);
    const r = B.cleanRow({ key: "k" + i, ts: now - 10, closed_ts: now - 5, closed_reason: "expired", summary: rawSummary, body: "fallback", urgency: 1 }, false);
    if (!r) continue;
    const lk = B.look([r], now - 100, rng() < 0.5, rng() < 0.5);
    assert.ok(!lk.tooltip.includes("<") && !lk.tooltip.includes(">"), `Markup leaked: ${lk.tooltip}`);
    assert.ok(!lk.tooltip.includes("\n"), `Newline leaked: ${lk.tooltip}`);
    for (let c = 0; c < lk.tooltip.length; c++) assert.ok(!B.hidden(lk.tooltip.charCodeAt(c)), `Hidden char U+${lk.tooltip.charCodeAt(c).toString(16)}`);
  }
});

// Regression property test for commits fc9b7a3 + d2d9210: reload-safe QML handlers
test("Bug-fix property (fc9b7a3, d2d9210): all Timers, FileViews, Process, and Qt.callLater guard against torn-down root", () => {
  for (const file of ["Service.qml", "Panel.qml"]) {
    const qml = fs.readFileSync(path.join(ROOT, file), "utf8");
    for (const m of qml.matchAll(/onTriggered:\s*([^\n]+)/g)) {
      const body = m[1].trim();
      assert.ok(body.includes("root") || body === "{", `${file}: unguarded Timer onTriggered: ${body}`);
    }
    for (const m of qml.matchAll(/Qt\.callLater\(([^\n]+)\)/g)) {
      assert.ok(m[1].includes("if (root") || m[1].trim() === "showCursor", `${file}: unguarded Qt.callLater: ${m[0]}`);
    }
    for (const m of qml.matchAll(/onExited:\s*([^\n]+)/g)) {
      assert.ok(m[1].includes("if (root)"), `${file}: unguarded Process onExited: ${m[0]}`);
    }
  }
});

// Regression property test for Z3 counterexample: clock rollback in withCleared + NaN urgency
test("Property (Z3 regressions): withSeen/withCleared are monotonic; non-finite urgency defaults to 1", () => {
  const rng = makeRng(0x11223344);
  for (let i = 0; i < 300; i++) {
    const st = { seenAt: 1700000000 + Math.floor(rng() * 100000), clearedAt: 1700000000 + Math.floor(rng() * 100000), removed: ["a"] };
    const now = 1700000000 + Math.floor(rng() * 100000);
    const s1 = B.withSeen(st, now);
    const s2 = B.withCleared(st, now);
    assert.ok(s1.seenAt >= st.seenAt && s1.seenAt >= now);
    assert.ok(s2.seenAt >= st.seenAt && s2.seenAt >= now);
    assert.ok(s2.clearedAt >= st.clearedAt && s2.clearedAt >= now);
    assert.equal(s2.removed.length, 0);
  }
  for (const bad of [NaN, Infinity, -Infinity, -1, 3, 99, "2", null, undefined]) {
    const r = B.cleanRow({ key: "k", ts: 1750000000, closed_ts: 1750000005, summary: "x", urgency: bad }, false);
    assert.equal(r.urgency, 1, `urgency=${String(bad)} produced ${r.urgency}`);
  }
});

test("Property: plain() is bounded, idempotent, and never splits surrogate pairs", () => {
  const rng = makeRng(0x55667788);
  for (let i = 0; i < 400; i++) {
    const s = randText(rng, 40);
    const limit = 1 + Math.floor(rng() * 80);
    const lines = rng() < 0.5;
    const p1 = B.plain(s, limit, lines);
    assert.ok(p1.length <= limit, `length ${p1.length} > ${limit}`);
    const p2 = B.plain(p1, limit, lines);
    assert.equal(p2, p1, `not idempotent: ${JSON.stringify(p1)} -> ${JSON.stringify(p2)}`);
    // Check no unpaired high surrogate at end
    if (p1.length > 0) {
      const last = p1.charCodeAt(p1.length - 1);
      assert.ok(!(last >= 0xD800 && last <= 0xDBFF), "unpaired high surrogate at end");
    }
  }
});

test("Property: merge() deduplicates, respects cutoff/clearedAt/removed, sorts newest-first, and matches dayLabel in listing()", () => {
  const rng = makeRng(0x99aabbcc);
  const now = 1750000000;
  for (let trial = 0; trial < 200; trial++) {
    const mk = (n, live) => Array.from({ length: n }, () => {
      const k = "k" + Math.floor(rng() * 15);
      const ts = now - Math.floor(rng() * 12 * 86400);
      return B.cleanRow({ key: k, ts, closed_ts: live ? 0 : ts + Math.floor(rng() * 100), closed_reason: rng() < 0.5 ? "expired" : "dismissed", summary: "msg " + k, urgency: Math.floor(rng() * 3) }, live);
    }).filter(Boolean);
    const hist = mk(20, false), arch = mk(20, false), live = mk(5, true);
    const days = Math.floor(rng() * 35) - 2;
    const st = { seenAt: now - Math.floor(rng() * 50000), clearedAt: now - Math.floor(rng() * 5 * 86400), removed: ["k0", "k1"] };
    const merged = B.merge(hist, live, arch, st, now, days);

    assert.ok(merged.length <= B.MAX_ROWS);
    const seen = new Set();
    const cutoff = now - B.keepDays(days) * 86400;
    for (let i = 0; i < merged.length; i++) {
      const r = merged[i];
      assert.ok(!seen.has(r.key)); seen.add(r.key);
      assert.ok(!st.removed.includes(r.key));
      if (r.closed > 0) { assert.ok(r.closed > st.clearedAt); assert.ok(r.closed >= cutoff); }
      if (i > 0) assert.ok(merged[i - 1].ts >= r.ts);
    }
    // Verify fast listing() produces identical day labels to standalone dayLabel()
    const lst = B.listing(merged, now, merged.length);
    let curHeader = "";
    for (const item of lst.items) {
      if (item.header) curHeader = item.label;
      else assert.equal(curHeader, B.dayLabel(item.row.ts, now));
    }
  }
});
