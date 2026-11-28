// Tests for Inbox.js and the plugin's source. Run: node tests/test_inbox.js
const fs = require("fs")
const path = require("path")
const assert = require("assert")

const ROOT = path.join(__dirname, "..")
const src = fs.readFileSync(path.join(ROOT, "Inbox.js"), "utf8").replace(/^\.pragma library\s*/, "")
const exported = "return {" + [...src.matchAll(/^(?:function|var) (\w+)/gm)].map(m => m[1]).join(",") + "}"
const B = new Function(src + "\n" + exported)()

let passed = 0
function test(name, fn) {
  try {
    fn()
    passed++
  } catch (e) {
    console.error("FAIL " + name)
    throw e
  }
}

const NOW = 1794622500          // Fri 13 Nov 2026, evening
const RLO = String.fromCharCode(0x202E)
const ZWSP = String.fromCharCode(0x200B)
const NUL = String.fromCharCode(0)

// A history row as the daemon writes it.
function entry(over) {
  return Object.assign({
    key: "abc123", originalId: 7, senderPid: 0, execArgv: "", execActions: "", glyph: "", app: "Scanner",
    appIcon: "", summary: "Scan saved", body: "scan.jpg in Pictures/Scanned", rawBody: "", source: "Scanner",
    groupKey: "toast:abc123", urgency: 1, expireTimeout: 0, duration: 5000, ts: NOW - 600,
    closed_ts: NOW - 595, closed_reason: "expired"
  }, over || {})
}

function row(over) { return B.cleanRow(entry(over), false) }
function state(over) { return Object.assign(B.emptyState(), over || {}) }

// ------------------------------------------------------------------ text

test("plain keeps ordinary text", () => {
  assert.strictEqual(B.plain("Your ISP (Comcast) is down", 200), "Your ISP (Comcast) is down")
})

test("plain is empty for anything but a string", () => {
  for (const v of [null, undefined, 5, {}, [], true]) assert.strictEqual(B.plain(v, 50), "")
})

test("plain drops bidi overrides and zero-width characters", () => {
  assert.strictEqual(B.plain("pay" + RLO + "fdp.exe", 50), "payfdp.exe")
  assert.strictEqual(B.plain("a" + ZWSP + "b", 50), "ab")
})

test("plain turns control characters and runs of spaces into one space", () => {
  assert.strictEqual(B.plain("a\t\tb\r\n  c" + NUL + "d", 50), "a b c d")
  assert.strictEqual(B.plain("   padded   ", 50), "padded")
})

test("plain keeps line breaks only when asked, one blank line at most", () => {
  assert.strictEqual(B.plain("a\nb", 50), "a b")
  assert.strictEqual(B.plain("a\nb", 50, true), "a\nb")
  assert.strictEqual(B.plain("a\n\n\n\n\nb\n\n", 50, true), "a\n\nb")
  assert.strictEqual(B.plain("\n\nfirst", 50, true), "first")
})

test("plain cuts long text with an ellipsis and never splits a surrogate pair", () => {
  const cut = B.plain("x".repeat(500), 20)
  assert.strictEqual(cut.length, 20)
  assert.ok(cut.endsWith(B.ELLIPSIS))
  const emoji = String.fromCodePoint(0x1F600)
  const out = B.plain("ab" + emoji.repeat(10), 4)
  for (let i = 0; i < out.length; i++) {
    const c = out.charCodeAt(i)
    if (c >= 0xD800 && c <= 0xDBFF) assert.ok(out.charCodeAt(i + 1) >= 0xDC00, "high surrogate left alone")
  }
})

test("plain bounds its work on enormous input", () => {
  assert.ok(B.plain("y".repeat(5e6), 100).length <= 100)
})

test("unmark strips tags and spells out entities", () => {
  assert.strictEqual(B.unmark("<b>Bold</b> &amp; <i>plain</i>"), "Bold & plain")
  assert.strictEqual(B.unmark("line<br>two<br/>three"), "line\ntwo\nthree")
  assert.strictEqual(B.unmark("&lt;script&gt; &#39;q&#x27; &quot;x&quot;"), "<script> 'q' \"x\"")
  assert.strictEqual(B.unmark("&bogus; &#0; &#xD800;"), "&bogus;  ")
})

test("unmark removes an image tag whole, so its address is never shown as a link", () => {
  assert.strictEqual(B.unmark("hi <img src=\"https://example.invalid/t.png\"> there"), "hi  there")
  assert.strictEqual(B.unmark("a < b and c > d"), "a < b and c > d")
})

test("safeGlyph takes a few visible code points", () => {
  const bell = String.fromCodePoint(0xF009A)
  assert.strictEqual(B.safeGlyph(bell), bell)
  assert.strictEqual(B.safeGlyph(""), "")
  assert.strictEqual(B.safeGlyph(7), "")
  assert.strictEqual(B.safeGlyph("a" + RLO), "")
  assert.strictEqual(B.safeGlyph("a b"), "")
  assert.strictEqual(Array.from(B.safeGlyph("abcdefgh")).length, 4)
})

test("safeGlyph keeps icon-font glyphs whole and refuses half of one", () => {
  const wifi = String.fromCodePoint(0xF05F6), alert = String.fromCodePoint(0xF16A1)
  assert.strictEqual(B.safeGlyph(wifi + alert), wifi + alert)
  assert.strictEqual(B.safeGlyph(wifi.charAt(0)), "")
  assert.strictEqual(B.safeGlyph(wifi.charAt(1)), "")
  assert.strictEqual(B.safeGlyph("a" + wifi.charAt(0)), "")
  assert.strictEqual(Array.from(B.safeGlyph(wifi.repeat(9))).length, 4)
  assert.strictEqual(B.safeGlyph(String.fromCharCode(0xE900)), "")
})

test("the library asks nothing of the engine's string iterator", () => {
  // QML's engine walks strings by UTF-16 unit, so Array.from and for...of
  // would cut every icon-font glyph in half.
  assert.ok(!/Array\.from|for \(\w+ \w+ of /.test(src))
})

test("parseArgv accepts a list of strings only", () => {
  assert.deepStrictEqual(B.parseArgv('["/usr/bin/omarchy-shell","sessions","focus","136540"]'),
    ["/usr/bin/omarchy-shell", "sessions", "focus", "136540"])
  assert.deepStrictEqual(B.parseArgv(["xdg-open", "/tmp/a b"]), ["xdg-open", "/tmp/a b"])
  for (const bad of ["", "rm -rf /", "{}", "[]", '[1]', '["-c","x"]', '[""]', '["a",null]', null, 5, '["a' + "b".repeat(20000) + '"]'])
    assert.strictEqual(B.parseArgv(bad), null, JSON.stringify(bad))
  assert.strictEqual(B.parseArgv(["ok", "has" + NUL + "nul"]), null)
  assert.strictEqual(B.parseArgv(new Array(40).fill("a")), null)
})

// ------------------------------------------------------------------ rows

test("cleanRow reads a daemon history row", () => {
  const r = row()
  assert.strictEqual(r.key, "abc123")
  assert.strictEqual(r.summary, "Scan saved")
  assert.strictEqual(r.body, "scan.jpg in Pictures/Scanned")
  assert.strictEqual(r.reason, "expired")
  assert.strictEqual(r.closed, NOW - 595)
  assert.strictEqual(r.urgency, 1)
  assert.strictEqual(r.argv, null)
})

test("cleanRow refuses what is not a notification", () => {
  for (const bad of [null, 5, "x", [], {}, { key: "ok" }])
    assert.strictEqual(B.cleanRow(bad, false), null)
  assert.strictEqual(row({ key: "../etc" }), null)
  assert.strictEqual(row({ key: "" }), null)
  assert.strictEqual(row({ key: 12 }), null)
  assert.strictEqual(row({ key: "placeholder9" }), null)
  assert.strictEqual(row({ closed_ts: "soon" }), null)
  assert.strictEqual(row({ closed_ts: 12 }), null)
  assert.strictEqual(row({ closed_ts: 9e12 }), null)
  assert.strictEqual(row({ summary: "", body: "" }), null)
  assert.strictEqual(row({ summary: "<b></b>", body: ZWSP }), null)
})

test("cleanRow falls back to the closing time when the arrival time is unusable", () => {
  assert.strictEqual(row({ ts: "x" }).ts, NOW - 595)
  assert.strictEqual(row({ ts: -5 }).ts, NOW - 595)
})

test("cleanRow uses the first body line as the title when there is none", () => {
  const r = row({ summary: "", body: "first line\nsecond line" })
  assert.strictEqual(r.summary, "first line")
  assert.strictEqual(r.body, "second line")
})

test("cleanRow holds every field to its type and size", () => {
  const r = row({ summary: "s".repeat(5000), body: "b".repeat(50000), app: "a".repeat(500), urgency: 9,
                  closed_reason: "DROP TABLE", appIcon: "../../etc/passwd", glyph: "x" + NUL })
  assert.ok(r.summary.length <= B.MAX_SUMMARY)
  assert.ok(r.body.length <= B.MAX_BODY)
  assert.ok(r.app.length <= 60)
  assert.strictEqual(r.urgency, 1)
  assert.strictEqual(r.reason, "")
  assert.strictEqual(r.icon, "")
  assert.strictEqual(r.glyph, "")
})

test("cleanRow keeps a click command and a themed icon name", () => {
  const r = row({ execArgv: '["omarchy-agent-crash","118059","quickshell"]', appIcon: "org.mozilla.firefox" })
  assert.deepStrictEqual(r.argv, ["omarchy-agent-crash", "118059", "quickshell"])
  assert.strictEqual(r.icon, "org.mozilla.firefox")
})

test("cleanRow shows a redacted sign-in code as such, with nothing to run", () => {
  const r = row({ summary: B.REDACTED_SUMMARY, body: B.REDACTED_BODY, execArgv: '["xdg-open","https://example.invalid"]' })
  assert.strictEqual(r.secret, true)
  assert.strictEqual(r.summary, "Sign-in code")
  assert.strictEqual(r.argv, null)
  assert.strictEqual(r.glyph, B.GLYPH.key)
})

test("a live row needs no closing time and is marked live", () => {
  const e = entry()
  delete e.closed_ts
  delete e.closed_reason
  assert.strictEqual(B.cleanRow(e, false), null)
  const r = B.cleanRow(e, true)
  assert.strictEqual(r.reason, "live")
  assert.strictEqual(r.closed, 0)
})

test("parseRows reads a list and nothing else", () => {
  assert.strictEqual(B.parseRows(JSON.stringify([entry(), entry({ key: "k2" }), { junk: 1 }, null])).length, 2)
  for (const bad of ["", "   \n", "not json", "{}", '"x"', "5", null, undefined, 7])
    assert.deepStrictEqual(B.parseRows(bad), [])
})

test("parseRows refuses an oversized file and caps the row count", () => {
  assert.deepStrictEqual(B.parseRows("[" + " ".repeat(B.MAX_FILE) + "]"), [])
  const many = []
  for (let i = 0; i < B.MAX_ROWS + 50; i++) many.push(entry({ key: "k" + i }))
  assert.strictEqual(B.parseRows(JSON.stringify(many)).length, B.MAX_ROWS)
})

test("the archive round-trips through the same reader", () => {
  const rows = [row({ execArgv: '["xdg-open","/tmp/x"]', glyph: B.GLYPH.bell, appIcon: "scanner" }), row({ key: "k2", urgency: 2 })]
  const back = B.parseRows(B.serialise(rows))
  assert.deepStrictEqual(back, rows)
})

test("the archive never holds live rows, and keeps a sign-in code redacted", () => {
  const liveRow = B.cleanRow(entry({ key: "live1" }), true)
  const secret = row({ key: "s1", summary: B.REDACTED_SUMMARY, body: B.REDACTED_BODY })
  const text = B.serialise([liveRow, secret])
  const list = JSON.parse(text)
  assert.strictEqual(list.length, 1)
  assert.strictEqual(list[0].summary, B.REDACTED_SUMMARY)
  assert.strictEqual(list[0].body, B.REDACTED_BODY)
  assert.strictEqual(B.parseRows(text)[0].secret, true)
})

test("keepDays stays between a day and a month", () => {
  assert.strictEqual(B.keepDays(7), 7)
  assert.strictEqual(B.keepDays(0), 1)
  assert.strictEqual(B.keepDays(-3), 1)
  assert.strictEqual(B.keepDays(900), 30)
  assert.strictEqual(B.keepDays("3"), 3)
  assert.strictEqual(B.keepDays("many"), 7)
  assert.strictEqual(B.keepDays(undefined), 7)
})

// ----------------------------------------------------------------- state

test("parseState reads its own file and survives any other", () => {
  const s = B.parseState(B.serialiseState({ seenAt: NOW, clearedAt: NOW - 50, removed: ["a", "b"] }))
  assert.deepStrictEqual(s, { seenAt: NOW, clearedAt: NOW - 50, removed: ["a", "b"] })
  for (const bad of ["", "nope", "[]", "5", null, '{"seenAt":"x","clearedAt":-1,"removed":"all"}'])
    assert.deepStrictEqual(B.parseState(bad), B.emptyState())
  assert.deepStrictEqual(B.parseState('{"removed":["ok","../x",5,"ok"]}').removed, ["ok"])
})

test("reading only ever moves forward", () => {
  assert.strictEqual(B.withSeen(state({ seenAt: NOW }), NOW - 100).seenAt, NOW)
  assert.strictEqual(B.withSeen(state({ seenAt: NOW - 100 }), NOW).seenAt, NOW)
})

test("removing remembers the key once and refuses a bad one", () => {
  const s = state()
  const one = B.withRemoved(s, "abc")
  assert.deepStrictEqual(one.removed, ["abc"])
  assert.strictEqual(B.withRemoved(one, "abc"), one)
  assert.strictEqual(B.withRemoved(one, "../x"), one)
  assert.strictEqual(B.withRemoved(one, 5), one)
})

test("a removed key is forgotten once the daemon no longer lists it", () => {
  const s = state({ removed: ["abc123", "gone"] })
  assert.deepStrictEqual(B.pruneRemoved(s, [row()]).removed, ["abc123"])
  const same = state({ removed: ["abc123"] })
  assert.strictEqual(B.pruneRemoved(same, [row()]), same)
})

// ----------------------------------------------------------------- merge

test("merge lists newest first", () => {
  const rows = B.merge([row({ key: "old", ts: NOW - 900 }), row({ key: "new", ts: NOW - 10, closed_ts: NOW - 5 })], [], [], state(), NOW, 7)
  assert.deepStrictEqual(rows.map(r => r.key), ["new", "old"])
})

test("merge joins the daemon's day with the archive's week, once each", () => {
  const history = [row({ key: "both" }), row({ key: "today", ts: NOW - 30, closed_ts: NOW - 20 })]
  const archive = [row({ key: "both" }), row({ key: "monday", ts: NOW - 4 * 86400, closed_ts: NOW - 4 * 86400 + 5 })]
  const rows = B.merge(history, [], archive, state(), NOW, 7)
  assert.deepStrictEqual(rows.map(r => r.key), ["today", "both", "monday"])
})

test("merge keeps the first closing of a notification shown again from history", () => {
  const first = row({ closed_ts: NOW - 500, closed_reason: "expired" })
  const again = row({ closed_ts: NOW - 20, closed_reason: "dismissed" })
  for (const order of [[again, first], [first, again]]) {
    const rows = B.merge(order, [], [], state(), NOW, 7)
    assert.strictEqual(rows.length, 1)
    assert.strictEqual(rows[0].closed, NOW - 500)
    assert.strictEqual(rows[0].reason, "expired")
  }
})

test("merge prefers the closed row over the same one back on screen", () => {
  const liveRow = B.cleanRow(entry(), true)
  const rows = B.merge([row()], [liveRow], [], state(), NOW, 7)
  assert.strictEqual(rows.length, 1)
  assert.strictEqual(rows[0].reason, "expired")
})

test("merge shows what is on screen now", () => {
  const liveRow = B.cleanRow(entry({ key: "onscreen", ts: NOW - 3 }), true)
  const rows = B.merge([row()], [liveRow], [], state(), NOW, 7)
  assert.deepStrictEqual(rows.map(r => r.reason), ["live", "expired"])
})

test("merge drops what is older than the keeping time", () => {
  const old = row({ key: "old", ts: NOW - 8 * 86400, closed_ts: NOW - 8 * 86400 })
  assert.strictEqual(B.merge([], [], [old], state(), NOW, 7).length, 0)
  assert.strictEqual(B.merge([], [], [old], state(), NOW, 30).length, 1)
})

test("merge drops what was cleared or removed, but not what is still on screen", () => {
  const liveRow = B.cleanRow(entry({ key: "onscreen" }), true)
  const cleared = B.merge([row()], [liveRow], [row({ key: "arch" })], state({ clearedAt: NOW }), NOW, 7)
  assert.deepStrictEqual(cleared.map(r => r.key), ["onscreen"])
  const removed = B.merge([row(), row({ key: "keep" })], [], [], state({ removed: ["abc123"] }), NOW, 7)
  assert.deepStrictEqual(removed.map(r => r.key), ["keep"])
})

test("merge shows what closed after the last clear", () => {
  const rows = B.merge([row({ closed_ts: NOW - 5 })], [], [], state({ clearedAt: NOW - 100 }), NOW, 7)
  assert.strictEqual(rows.length, 1)
})

test("merge caps the list", () => {
  const many = []
  for (let i = 0; i < B.MAX_ROWS; i++) many.push(row({ key: "h" + i, ts: NOW - i }))
  const more = []
  for (let i = 0; i < 100; i++) more.push(row({ key: "a" + i, ts: NOW - 5000 - i }))
  assert.strictEqual(B.merge(many, [], more, state(), NOW, 7).length, B.MAX_ROWS)
})

// ------------------------------------------------------------------- new

test("new means it went by untouched since the list was last read", () => {
  assert.strictEqual(B.isNew(row(), 0), true)
  assert.strictEqual(B.isNew(row({ closed_reason: "silenced" }), 0), true)
  assert.strictEqual(B.isNew(row({ closed_reason: "dismissed" }), 0), false)
  assert.strictEqual(B.isNew(row({ closed_reason: "activated" }), 0), false)
  assert.strictEqual(B.isNew(row({ closed_reason: "closed" }), 0), false)
  assert.strictEqual(B.isNew(row(), NOW), false)
  assert.strictEqual(B.isNew(B.cleanRow(entry(), true), 0), false)
  assert.strictEqual(B.isNew(null, 0), false)
})

test("low-urgency chatter is listed but never counted", () => {
  assert.strictEqual(B.isNew(row({ urgency: 0 }), 0), false)
  assert.strictEqual(B.isNew(row({ urgency: 2 }), 0), true)
})

// ------------------------------------------------------------------ words

test("sender hides the names that say nothing", () => {
  assert.strictEqual(B.sender(row()), "Scanner")
  assert.strictEqual(B.sender(row({ app: "omarchy-action", source: "omarchy-action" })), "")
  assert.strictEqual(B.sender(row({ app: "notify-send", source: "" })), "")
  assert.strictEqual(B.sender(row({ app: "Chromium", source: "mail.example" })), "mail.example")
})

test("ago covers the first hour only", () => {
  assert.strictEqual(B.ago(NOW - 5, NOW), "now")
  assert.strictEqual(B.ago(NOW - 61, NOW), "1 min ago")
  assert.strictEqual(B.ago(NOW - 3599, NOW), "59 min ago")
  assert.strictEqual(B.ago(NOW - 3600, NOW), "")
})

test("dayLabel says today, yesterday, then the date", () => {
  const noon = new Date(2026, 10, 13, 12, 0, 0).getTime() / 1000
  assert.strictEqual(B.dayLabel(noon - 3600, noon), "Today")
  assert.strictEqual(B.dayLabel(new Date(2026, 10, 13, 0, 0, 1).getTime() / 1000, noon), "Today")
  assert.strictEqual(B.dayLabel(new Date(2026, 10, 12, 23, 59, 0).getTime() / 1000, noon), "Yesterday")
  assert.strictEqual(B.dayLabel(new Date(2026, 10, 11, 9, 0, 0).getTime() / 1000, noon), "Wednesday 11 Nov")
})

test("dayLabel gets yesterday right across a clock change", () => {
  // 1 Nov 2026 is 25 hours long in the US; 8 Mar 2026 is 23.
  const afterFallBack = new Date(2026, 10, 2, 0, 30, 0).getTime() / 1000
  assert.strictEqual(B.dayLabel(new Date(2026, 10, 1, 0, 30, 0).getTime() / 1000, afterFallBack), "Yesterday")
  const afterSpring = new Date(2026, 2, 9, 0, 30, 0).getTime() / 1000
  assert.strictEqual(B.dayLabel(new Date(2026, 2, 8, 0, 30, 0).getTime() / 1000, afterSpring), "Yesterday")
  assert.strictEqual(B.dayLabel(new Date(2026, 2, 7, 23, 30, 0).getTime() / 1000, afterSpring), "Saturday 7 Mar")
})

test("listing puts a heading before each day and lays out only the first page", () => {
  const noon = new Date(2026, 10, 13, 12, 0, 0).getTime() / 1000
  const rows = [row({ key: "a", ts: noon - 60 }), row({ key: "b", ts: noon - 120 }), row({ key: "c", ts: noon - 86400 })]
  const all = B.listing(rows, noon, 40)
  assert.deepStrictEqual(all.items.map(i => i.header ? i.label : i.row.key), ["Today", "a", "b", "Yesterday", "c"])
  assert.deepStrictEqual(all.items.filter(i => !i.header).map(i => i.index), [0, 1, 2])
  assert.strictEqual(all.more, 0)
  const page = B.listing(rows, noon, 2)
  assert.strictEqual(page.shown, 2)
  assert.strictEqual(page.more, 1)
  assert.deepStrictEqual(page.items.map(i => i.header ? i.label : i.row.key), ["Today", "a", "b"])
  assert.deepStrictEqual(B.listing([], noon, 40), { items: [], shown: 0, more: 0 })
})

test("caption says who sent it and what became of it", () => {
  assert.strictEqual(B.caption(row()), "Scanner")
  assert.strictEqual(B.caption(row({ closed_reason: "silenced" })), "Scanner" + B.DOT + "held back by Do Not Disturb")
  assert.strictEqual(B.caption(B.cleanRow(entry({ app: "omarchy-action", source: "" }), true)), "on screen now")
  assert.strictEqual(B.caption(row({ app: "omarchy-action", source: "omarchy-action" })), "")
})

test("copyText is the title and the body", () => {
  assert.strictEqual(B.copyText(row()), "Scan saved\nscan.jpg in Pictures/Scanned")
  assert.strictEqual(B.copyText(row({ body: "" })), "Scan saved")
})

test("the bar shows a count while something is new", () => {
  const rows = [row({ key: "a" }), row({ key: "b", closed_reason: "dismissed" }), row({ key: "c", urgency: 0 })]
  const l = B.look(rows, 0, false, true)
  assert.strictEqual(l.glyph, B.GLYPH.bell)
  assert.strictEqual(l.count, 1)
  assert.strictEqual(l.active, true)
  assert.strictEqual(l.urgent, false)
  assert.ok(l.tooltip.indexOf("1 new notification") === 0)
  assert.ok(l.tooltip.indexOf("Scan saved") > 0)
})

test("the bar is quiet once everything has been read", () => {
  const l = B.look([row()], NOW, false, true)
  assert.strictEqual(l.glyph, B.GLYPH.bellOutline)
  assert.strictEqual(l.count, 0)
  assert.strictEqual(l.active, false)
  assert.strictEqual(l.tooltip, "No new notifications")
  assert.strictEqual(B.look([], 0, false, true).tooltip, "No notifications")
})

test("the bar goes urgent for a critical one and can hide the number", () => {
  const l = B.look([row({ urgency: 2 }), row({ key: "b" })], 0, false, false)
  assert.strictEqual(l.urgent, true)
  assert.strictEqual(l.count, 0)
  assert.strictEqual(l.active, true)
  assert.ok(l.tooltip.indexOf("2 new notifications") === 0)
})

test("the bar shows Do Not Disturb, dim only while nothing is new", () => {
  const quiet = B.look([], 0, true, true)
  assert.strictEqual(quiet.glyph, B.GLYPH.bellOff)
  assert.strictEqual(quiet.dimmed, true)
  assert.ok(quiet.tooltip.endsWith("Do Not Disturb is on"))
  const held = B.look([row({ closed_reason: "silenced" })], 0, true, true)
  assert.strictEqual(held.glyph, B.GLYPH.bellOff)
  assert.strictEqual(held.dimmed, false)
  assert.strictEqual(held.count, 1)
})

test("the tooltip cannot be bent by what a notification says", () => {
  const l = B.look([row({ summary: "<img src=x>" + RLO + "evil\nsecond line" + "z".repeat(400) })], 0, false, true)
  assert.ok(l.tooltip.indexOf("<") < 0 && l.tooltip.indexOf(">") < 0 && l.tooltip.indexOf(RLO) < 0 && l.tooltip.indexOf("\n") < 0)
  assert.ok(l.tooltip.length < 120)
  const enc = B.look([row({ summary: "&lt;img src=\"https://example.invalid/t\"&gt; hi" })], 0, false, true)
  assert.ok(enc.tooltip.indexOf("<") < 0 && enc.tooltip.indexOf(">") < 0)
})

test("headline counts what was new and says how long things are kept", () => {
  assert.deepStrictEqual(B.headline([row()], 1, false, 7), { title: "1 new notification", meta: "1 notification from the last 7 days" })
  assert.strictEqual(B.headline([row(), row({ key: "b" })], 0, false, 1).title, "Nothing new")
  assert.strictEqual(B.headline([row(), row({ key: "b" })], 0, false, 1).meta, "2 notifications from the last day")
  assert.strictEqual(B.headline([], 0, true, 7).title, "No notifications")
  assert.ok(B.headline([], 0, true, 7).meta.endsWith("Do Not Disturb is on"))
})

test("status and recent answer scripts in plain JSON", () => {
  const rows = [row({ key: "a", ts: NOW - 5 }), row({ key: "b", closed_reason: "dismissed" })]
  const s = B.ipcStatus(rows, 0, true)
  assert.strictEqual(s.new, 1)
  assert.strictEqual(s.total, 2)
  assert.strictEqual(s.dnd, true)
  assert.deepStrictEqual(s.latest, { at: NOW - 5, from: "Scanner", title: "Scan saved", text: "scan.jpg in Pictures/Scanned", state: "expired" })
  assert.strictEqual(B.ipcStatus([], 0, false).latest, null)
  assert.strictEqual(B.ipcList(rows, 1).length, 1)
  assert.strictEqual(B.ipcList(rows, 0).length, 2)
  assert.strictEqual(B.ipcList(rows, "x").length, 2)
})

test("parseQuiet reads the daemon's switch", () => {
  assert.strictEqual(B.parseQuiet('{"dnd":true}\n'), true)
  assert.strictEqual(B.parseQuiet('{"dnd":false}'), false)
  for (const bad of ["", "true", '{"dnd":"yes"}', "[]", "nope", null])
    assert.strictEqual(B.parseQuiet(bad), false)
})

// ----------------------------------------------------------------- source

const FILES = ["Inbox.js", "Panel.qml", "Service.qml", "manifest.json", "README.md"]

test("no invisible characters hide in the source", () => {
  for (const name of FILES) {
    const text = fs.readFileSync(path.join(ROOT, name), "utf8")
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i)
      const bad = (c < 0x20 && c !== 0x0A) || (c >= 0x7F && c <= 0x9F) || (c >= 0x200B && c <= 0x200F)
        || (c >= 0x202A && c <= 0x202E) || (c >= 0x2060 && c <= 0x2069) || c === 0xFEFF
      assert.ok(!bad, name + " has U+" + c.toString(16) + " at " + i)
    }
  }
})

test("every Text in the panel is plain text and no bare Color.x or rich text appears", () => {
  for (const name of ["Panel.qml", "Service.qml"]) {
    const qml = fs.readFileSync(path.join(ROOT, name), "utf8")
    for (const bad of ["Text.RichText", "Text.StyledText", "Text.MarkdownText", "Text.AutoText"])
      assert.strictEqual(qml.indexOf(bad), -1, name + ": " + bad)
    assert.ok(!/(?<![\w.])Color\.[a-z]/.test(qml), name + ": bare Color.x is undefined on Qt 6.12")
  }
  const qml = fs.readFileSync(path.join(ROOT, "Panel.qml"), "utf8")
  const blocks = qml.split(/\n\s*Text \{/).slice(1)
  assert.ok(blocks.length >= 8)
  for (const block of blocks) {
    // Up to the Text's own closing brace: properties only, no nested items.
    const own = block.slice(0, block.search(/\n\s*\}/))
    assert.ok(/textFormat: Text\.PlainText/.test(own), "a Text without PlainText:\n" + own.slice(0, 160))
  }
})

test("every FileView in the service survives a reload", () => {
  const qml = fs.readFileSync(path.join(ROOT, "Service.qml"), "utf8")
  const views = qml.split(/\n\s*FileView \{/).slice(1)
  assert.strictEqual(views.length, 5)
  for (const block of views) {
    const own = block.slice(0, block.search(/\n\s*\}/))
    const id = own.match(/id:\s*(\w+)/)[1]
    assert.ok(own.includes("onLoaded: if (root && typeof " + id + ".text === \"function\")"), id + " unguarded onLoaded")
    assert.ok(own.includes("onLoadFailed: if (root)"), id + " unguarded onLoadFailed")
  }
})

test("nothing is run through a shell line built from notification text", () => {
  const qml = fs.readFileSync(path.join(ROOT, "Service.qml"), "utf8")
  const calls = qml.match(/execDetached\(\[[^\]]*\]/g) || []
  assert.strictEqual(calls.length, 3)
  for (const call of calls) assert.ok(/^execDetached\(\["\/usr\/bin\//.test(call), call)
  // The one bash call takes the command as separate arguments.
  assert.ok(qml.indexOf('["/usr/bin/bash", "-lc", "exec \\"$@\\"", "bash"].concat(row.argv)') > 0)
  assert.ok(qml.indexOf('["/usr/bin/wl-copy", "--", B.copyText(row)]') > 0)
})

test("the plugin only ever writes its own two files", () => {
  const qml = fs.readFileSync(path.join(ROOT, "Service.qml"), "utf8")
  const writers = [...qml.matchAll(/(\w+)\.setText\(/g)].map(m => m[1]).sort()
  assert.deepStrictEqual(writers, ["archiveFile", "stateFile"])
})

test("the manifest matches the code", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"))
  const qml = fs.readFileSync(path.join(ROOT, "Panel.qml"), "utf8")
  assert.ok(qml.indexOf('moduleName: "' + manifest.id + '"') > 0)
  assert.strictEqual(manifest.barWidget.defaults.keepDays, B.KEEP_DAYS)
  for (const field of manifest.barWidget.schema) assert.ok(qml.indexOf('setting("' + field.key + '"') > 0, field.key)
  for (const file of Object.values(manifest.entryPoints)) assert.ok(fs.existsSync(path.join(ROOT, file)), file)
})

console.log(passed + " passed")
