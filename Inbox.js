.pragma library

// Everything the Inbox decides, as plain functions: what a stored
// notification is allowed to carry, which ones are kept and for how long,
// which count as new, and the words on the bar and in the panel.
//
// Rows come from files (the notification daemon's history and this plugin's
// own archive), so every field is read defensively: bounded, typed, and
// stripped of markup and invisible characters before it is shown.

function cp(code) { return String.fromCodePoint(code) }

var GLYPH = {
  bell: cp(0xF009A),
  bellOff: cp(0xF009B),
  bellOutline: cp(0xF009C),
  close: cp(0xF0156),
  copy: cp(0xF018F),
  open: cp(0xF03CC),
  broom: cp(0xF00E2),
  key: cp(0xF0BC4)
}

var DOT = " " + cp(0x00B7) + " "
var ELLIPSIS = cp(0x2026)

var KEY = /^[A-Za-z0-9_-]{1,120}$/
var MAX_ROWS = 600
var MAX_FILE = 4 * 1024 * 1024
var MAX_SUMMARY = 200
var MAX_BODY = 2000
var KEEP_DAYS = 7
var MIN_DAYS = 1
var MAX_DAYS = 30
// Seconds since 1970: nothing before 2001 or after 2096 is a real arrival.
var MIN_TS = 1e9
var MAX_TS = 4e9

// What the daemon writes for a notification that carried a sign-in code: the
// code itself is never stored.
var REDACTED_SUMMARY = "Verification notification"
var REDACTED_BODY = "[redacted]"

// ------------------------------------------------------------------ text

// Control characters, and the invisible ones that reorder or hide text
// (zero-width, bidi overrides and isolates, the byte-order mark).
function hidden(code) {
  return code < 0x20 || (code >= 0x7F && code <= 0x9F)
    || (code >= 0x200B && code <= 0x200F) || (code >= 0x202A && code <= 0x202E)
    || (code >= 0x2060 && code <= 0x2069) || code === 0xFEFF
}

// One clean line (or, with lines, a few clean lines) of at most max
// characters. Anything that is not a string is nothing.
function plain(value, max, lines) {
  if (typeof value !== "string") return ""
  var limit = max > 0 ? max : MAX_SUMMARY
  var raw = value.slice(0, limit * 4)
  var out = "", gap = false, breaks = 0
  for (var i = 0; i < raw.length; i++) {
    var code = raw.charCodeAt(i)
    if (lines && code === 0x0A) {
      // A blank line at most between paragraphs.
      if (breaks < 2 && out !== "") { out += "\n"; breaks += 1 }
      gap = false
      continue
    }
    if (code === 0x20 || code === 0xA0 || hidden(code)) {
      // Zero-width characters vanish; the rest become one space.
      if (code >= 0x200B && code !== 0xA0) continue
      gap = true
      continue
    }
    if (gap && out !== "" && out.charAt(out.length - 1) !== "\n") out += " "
    gap = false
    breaks = 0
    out += raw.charAt(i)
  }
  out = out.replace(/\n+$/, "")
  // Never cut a surrogate pair in half.
  if (out.length > limit) {
    var cut = limit - 1
    var last = out.charCodeAt(cut - 1)
    if (last >= 0xD800 && last <= 0xDBFF) cut -= 1
    out = out.slice(0, cut).replace(/\s+$/, "") + ELLIPSIS
  }
  return out
}

var ENTITY = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " }

// A notification body may carry the small markup the notification spec
// allows. The panel shows plain text, so tags go and entities are spelled out.
function unmark(value) {
  if (typeof value !== "string") return ""
  var s = value.slice(0, MAX_BODY * 8)
  s = s.replace(/<br\s*\/?>/gi, "\n").replace(/<\/?[a-zA-Z][^<>]{0,400}>/g, "")
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,6});/g, function(whole, name) {
    if (name.charAt(0) === "#") {
      var code = name.charAt(1) === "x" || name.charAt(1) === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      return code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : ""
    }
    var known = ENTITY[name.toLowerCase()]
    return known === undefined ? whole : known
  })
}

function num(value) {
  return typeof value === "number" && isFinite(value) ? value : 0
}

// The daemon's glyph hint: a few visible code points for the icon slot.
//
// Walked by hand, two UTF-16 units at a time where needed: the shell's
// JavaScript engine splits a string into units, not code points, and the
// icon font lives above U+FFFF.
function safeGlyph(value) {
  if (typeof value !== "string" || value === "") return ""
  var out = "", count = 0, i = 0
  while (i < value.length && i < 16 && count < 4) {
    var code = value.charCodeAt(i), size = 1
    if (code >= 0xD800 && code <= 0xDBFF) {
      var low = i + 1 < value.length ? value.charCodeAt(i + 1) : 0
      if (low < 0xDC00 || low > 0xDFFF) return ""
      code = (code - 0xD800) * 0x400 + (low - 0xDC00) + 0x10000
      size = 2
    } else if (code >= 0xDC00 && code <= 0xDFFF) {
      return ""
    }
    if (hidden(code) || code === 0x20) return ""
    // Omarchy's own marks sit where the icon font has other pictures; drawn
    // in the wrong font they would be the wrong picture, so the bell stands in.
    if (code >= 0xE900 && code <= 0xE9FF) return ""
    out += value.substr(i, size)
    i += size
    count += 1
  }
  return out
}

// The command a click on the notification runs, as the daemon stored it: a
// JSON list of strings. Checked for shape only, like the daemon does; it is
// never read as a shell line.
function parseArgv(value) {
  var parsed = value
  if (typeof value === "string") {
    if (value === "" || value.length > 16384) return null
    try { parsed = JSON.parse(value) } catch (e) { return null }
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 32) return null
  var out = []
  for (var i = 0; i < parsed.length; i++) {
    if (typeof parsed[i] !== "string" || parsed[i].length > 2048 || parsed[i].indexOf(cp(0)) >= 0) return null
    out.push(parsed[i])
  }
  if (out[0] === "" || out[0].charAt(0) === "-") return null
  return out
}

// ------------------------------------------------------------------ rows

// One stored notification, or null when it is not one. `live` rows are still
// on screen and have no closing time yet.
function cleanRow(entry, live) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null
  if (typeof entry.key !== "string" || !KEY.test(entry.key)) return null
  if (entry.key.indexOf("placeholder") === 0) return null
  var closed = live ? 0 : num(entry.closed_ts)
  var ts = num(entry.ts)
  if (!live && (closed < MIN_TS || closed > MAX_TS)) return null
  if (ts < MIN_TS || ts > MAX_TS) ts = closed
  if (ts < MIN_TS || ts > MAX_TS) return null

  var summary = plain(unmark(entry.summary), MAX_SUMMARY)
  var body = plain(unmark(entry.body), MAX_BODY, true)
  var secret = entry.summary === REDACTED_SUMMARY && entry.body === REDACTED_BODY
  if (secret) {
    summary = "Sign-in code"
    body = "The code was not saved."
  }
  if (summary === "" && body === "") return null
  if (summary === "") {
    summary = plain(body.split("\n")[0], MAX_SUMMARY)
    body = body.indexOf("\n") >= 0 ? body.slice(body.indexOf("\n") + 1) : ""
  }

  var urgency = Math.round(num(entry.urgency))
  if (typeof entry.urgency !== "number" || urgency < 0 || urgency > 2) urgency = 1
  var reason = live ? "live" : (typeof entry.closed_reason === "string" && /^[a-z]{1,32}$/.test(entry.closed_reason) ? entry.closed_reason : "")
  var argv = secret ? null : parseArgv(entry.execArgv)
  var app = plain(entry.app, 60)
  var source = plain(entry.source, 60)

  return {
    key: entry.key,
    ts: ts,
    closed: closed,
    reason: reason,
    app: app,
    source: source,
    summary: summary,
    body: body,
    glyph: secret ? GLYPH.key : safeGlyph(entry.glyph),
    icon: typeof entry.appIcon === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(entry.appIcon) ? entry.appIcon : "",
    urgency: urgency,
    argv: argv,
    secret: secret
  }
}

// A stored file: a JSON list of rows. Anything else is nothing.
function parseRows(text, live) {
  var raw = typeof text === "string" ? text : ""
  if (raw.length > MAX_FILE || raw.replace(/\s+/g, "") === "") return []
  var value
  try { value = JSON.parse(raw) } catch (e) { return [] }
  if (!Array.isArray(value)) return []
  var out = []
  for (var i = 0; i < value.length && out.length < MAX_ROWS; i++) {
    var row = cleanRow(value[i], live === true)
    if (row) out.push(row)
  }
  return out
}

// A row as the archive stores it: the daemon's field names, so one reader
// (cleanRow) serves both files.
function stored(row) {
  var out = {
    key: row.key, ts: row.ts, closed_ts: row.closed, closed_reason: row.reason,
    app: row.app, source: row.source, summary: row.summary, body: row.body,
    glyph: row.glyph, appIcon: row.icon, urgency: row.urgency,
    execArgv: row.argv ? JSON.stringify(row.argv) : ""
  }
  if (row.secret) {
    out.summary = REDACTED_SUMMARY
    out.body = REDACTED_BODY
    out.glyph = ""
    out.execArgv = ""
  }
  return out
}

function serialise(rows) {
  var list = []
  for (var i = 0; i < rows.length; i++) if (rows[i].closed > 0) list.push(stored(rows[i]))
  return JSON.stringify(list) + "\n"
}

function keepDays(value) {
  var n = Math.round(Number(value))
  if (!isFinite(n)) return KEEP_DAYS
  return Math.max(MIN_DAYS, Math.min(MAX_DAYS, n))
}

// ----------------------------------------------------------------- state
//
// state.json: when the list was last read, when it was last cleared, and the
// rows taken out one by one since.

function emptyState() { return { seenAt: 0, clearedAt: 0, removed: [] } }

function parseState(text) {
  var out = emptyState()
  var raw = typeof text === "string" ? text : ""
  if (raw.length > 262144 || raw.replace(/\s+/g, "") === "") return out
  var read
  try { read = JSON.parse(raw) } catch (e) { return out }
  if (!read || typeof read !== "object" || Array.isArray(read)) return out
  var seen = num(read.seenAt), cleared = num(read.clearedAt)
  out.seenAt = seen >= MIN_TS && seen <= MAX_TS ? seen : 0
  out.clearedAt = cleared >= MIN_TS && cleared <= MAX_TS ? cleared : 0
  if (Array.isArray(read.removed)) {
    for (var i = 0; i < read.removed.length && out.removed.length < MAX_ROWS; i++) {
      var key = read.removed[i]
      if (typeof key === "string" && KEY.test(key) && out.removed.indexOf(key) < 0) out.removed.push(key)
    }
  }
  return out
}

function serialiseState(state) {
  return JSON.stringify({ seenAt: state.seenAt, clearedAt: state.clearedAt, removed: state.removed }) + "\n"
}

function withSeen(state, now) {
  return { seenAt: Math.max(state.seenAt, now), clearedAt: state.clearedAt, removed: state.removed }
}

function withCleared(state, now) {
  return { seenAt: Math.max(state.seenAt, now), clearedAt: now, removed: [] }
}

function withRemoved(state, key) {
  if (typeof key !== "string" || !KEY.test(key) || state.removed.indexOf(key) >= 0) return state
  return { seenAt: state.seenAt, clearedAt: state.clearedAt, removed: state.removed.concat([key]).slice(-MAX_ROWS) }
}

// A removed row only has to be remembered while the daemon still lists it:
// once it is gone from there it cannot come back.
function pruneRemoved(state, history) {
  if (state.removed.length === 0) return state
  var listed = Object.create(null)
  for (var i = 0; i < history.length; i++) listed[history[i].key] = true
  var kept = state.removed.filter(function(key) { return listed[key] === true })
  if (kept.length === state.removed.length) return state
  return { seenAt: state.seenAt, clearedAt: state.clearedAt, removed: kept }
}

// ----------------------------------------------------------------- merge

// The list the panel shows, newest first: what is on screen now, what the
// daemon remembers (a day) and what this plugin has archived (keepDays).
//
// A notification shown again from history closes a second time under the
// same key; the first closing is the real one.
function merge(history, live, archive, state, now, days) {
  var cutoff = now - keepDays(days) * 86400
  var removed = Object.create(null)
  for (var r = 0; r < state.removed.length; r++) removed[state.removed[r]] = true

  var byKey = Object.create(null), order = []
  function take(rows, isLive) {
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i]
      if (removed[row.key]) continue
      if (!isLive && (row.closed <= state.clearedAt || row.closed < cutoff)) continue
      var have = byKey[row.key]
      if (!have) {
        byKey[row.key] = row
        order.push(row.key)
      } else if (!isLive && (have.closed === 0 || row.closed < have.closed)) {
        byKey[row.key] = row
      }
    }
  }
  take(history, false)
  take(archive, false)
  take(live, true)

  var out = order.map(function(key) { return byKey[key] })
  out.sort(function(a, b) { return b.ts - a.ts || (a.key < b.key ? -1 : 1) })
  return out.slice(0, MAX_ROWS)
}

// New: it went by without you touching it (it timed out, or Do Not Disturb
// kept it off the screen) since you last looked at the list. Low-urgency
// chatter is listed but never counted.
function isNew(row, seenAt) {
  return !!row && row.closed > seenAt && row.urgency > 0 && (row.reason === "expired" || row.reason === "silenced")
}

function newRows(rows, seenAt) {
  return rows.filter(function(row) { return isNew(row, seenAt) })
}

// ------------------------------------------------------------------ words

function plural(n, one, many) { return n + " " + (n === 1 ? one : many) }

// Who sent it, when that says more than the title does.
function sender(row) {
  var name = row.source !== "" ? row.source : row.app
  return name === "omarchy-action" || name === "notify-send" ? "" : name
}

// "now", "5 min ago", or "" once it is over an hour old (the panel then
// shows the clock time).
function ago(ts, now) {
  var d = now - ts
  if (d < 60) return "now"
  if (d < 3600) return Math.floor(d / 60) + " min ago"
  return ""
}

var WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function dayStart(ts) {
  var d = new Date(ts * 1000)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000
}

function dayLabel(ts, now) {
  var day = dayStart(ts), today = dayStart(now)
  if (day >= today) return "Today"
  // Noon the day before, so a 23- or 25-hour day still lands on yesterday.
  if (day >= dayStart(today - 43200)) return "Yesterday"
  var d = new Date(ts * 1000)
  return WEEKDAYS[d.getDay()] + " " + d.getDate() + " " + MONTHS[d.getMonth()]
}

// The panel's list: a heading for each day, then that day's rows. Only the
// first `limit` rows are laid out; `more` says how many are left.
function listing(rows, now, limit) {
  var items = [], shown = Math.min(rows.length, limit > 0 ? limit : rows.length), label = ""
  for (var i = 0; i < shown; i++) {
    var next = dayLabel(rows[i].ts, now)
    if (next !== label) {
      label = next
      items.push({ header: true, label: label, row: null, index: -1 })
    }
    items.push({ header: false, label: "", row: rows[i], index: i })
  }
  return { items: items, shown: shown, more: rows.length - shown }
}

// The small line under a row: who sent it and what became of it.
function caption(row) {
  var bits = []
  var who = sender(row)
  if (who !== "") bits.push(who)
  if (row.reason === "live") bits.push("on screen now")
  else if (row.reason === "silenced") bits.push("held back by Do Not Disturb")
  return bits.join(DOT)
}

function copyText(row) {
  return row.body !== "" ? row.summary + "\n" + row.body : row.summary
}

// The bar icon.
function look(rows, seenAt, dnd, showCount) {
  var fresh = newRows(rows, seenAt)
  var urgent = fresh.some(function(row) { return row.urgency === 2 })
  var tip
  if (fresh.length > 0) {
    var snippet = plain(fresh[0].summary, 60).replace(/[<>]/g, "")
    tip = plural(fresh.length, "new notification", "new notifications") + (snippet !== "" ? DOT + snippet : "")
  } else tip = rows.length > 0 ? "No new notifications" : "No notifications"
  if (dnd) tip += DOT + "Do Not Disturb is on"
  return {
    glyph: dnd ? GLYPH.bellOff : (fresh.length > 0 ? GLYPH.bell : GLYPH.bellOutline),
    count: showCount !== false ? fresh.length : 0,
    active: fresh.length > 0,
    urgent: urgent,
    dimmed: dnd && fresh.length === 0,
    tooltip: tip
  }
}

// The panel's first lines. `fresh` is how many were new when it opened.
function headline(rows, fresh, dnd, days) {
  var title = fresh > 0 ? plural(fresh, "new notification", "new notifications")
    : (rows.length > 0 ? "Nothing new" : "No notifications")
  var meta = rows.length > 0
    ? plural(rows.length, "notification", "notifications") + " from the last " + (keepDays(days) === 1 ? "day" : keepDays(days) + " days")
    : "What pops up is kept here for " + (keepDays(days) === 1 ? "a day" : keepDays(days) + " days")
  if (dnd) meta += DOT + "Do Not Disturb is on"
  return { title: title, meta: meta }
}

// For scripts: omarchy-shell inbox status
function ipcStatus(rows, seenAt, dnd) {
  var fresh = newRows(rows, seenAt)
  return {
    new: fresh.length,
    total: rows.length,
    dnd: dnd === true,
    latest: rows.length > 0 ? ipcRow(rows[0]) : null
  }
}

function ipcRow(row) {
  return { at: Math.round(row.ts), from: sender(row), title: row.summary, text: row.body, state: row.reason }
}

function ipcList(rows, count) {
  var n = Math.round(Number(count))
  if (!isFinite(n) || n < 1) n = 10
  return rows.slice(0, Math.min(n, 100)).map(ipcRow)
}

// quiet.json, the daemon's Do Not Disturb switch.
function parseQuiet(text) {
  var raw = typeof text === "string" ? text : ""
  if (raw.length > 262144 || raw.replace(/\s+/g, "") === "") return false
  try {
    var read = JSON.parse(raw)
    return !!read && typeof read === "object" && read.dnd === true
  } catch (e) {
    return false
  }
}
