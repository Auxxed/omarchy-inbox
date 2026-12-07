.pragma library

function cp(code) { return String.fromCodePoint(code) }

var GLYPH = {
  bell: cp(0xF009A), bellOff: cp(0xF009B), bellOutline: cp(0xF009C),
  close: cp(0xF0156), copy: cp(0xF018F), open: cp(0xF03CC), broom: cp(0xF00E2), key: cp(0xF0BC4)
}
var DOT = " " + cp(0x00B7) + " "
var ELLIPSIS = cp(0x2026)
var KEY = /^[A-Za-z0-9_-]{1,120}$/
var REASON_RE = /^[a-z]{1,32}$/
var ICON_RE = /^[a-zA-Z0-9_.-]{1,128}$/
var MAX_ROWS = 600
var MAX_FILE = 4 * 1024 * 1024
var MAX_SUMMARY = 200
var MAX_BODY = 2000
var KEEP_DAYS = 7
var MIN_DAYS = 1
var MAX_DAYS = 30
var MIN_TS = 1e9
var MAX_TS = 4e9
var REDACTED_SUMMARY = "Verification notification"
var REDACTED_BODY = "[redacted]"
var ENTITY = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " }
var WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

// Precompiled sanitization regexes (no raw invisible chars in source)
var ZW_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]+/g
var GAP_ALL_RE = /[\x00-\x20\x7F-\xA0]+/g
var GAP_LINE_RE = /[\x00-\x09\x0B-\x20\x7F-\xA0]+/g
var BR_RE = /<br\s*\/?>/gi
var TAG_RE = /<\/?[a-zA-Z][^<>]{0,400}>/g
var ENT_RE = /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,6});/g
var NON_WS_RE = /\S/

function hidden(code) {
  return code < 0x20 || (code >= 0x7F && code <= 0x9F) || (code >= 0x200B && code <= 0x200F)
    || (code >= 0x202A && code <= 0x202E) || (code >= 0x2060 && code <= 0x2069) || code === 0xFEFF
}

var DIRTY_SINGLE_RE = /[\x00-\x1F\x7F-\xA0\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]|  |^ | $/
var DIRTY_MULTI_RE = /[\x00-\x09\x0B-\x1F\x7F-\xA0\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]|  |\n\n\n| \n|\n |^\s|\s$/

function plain(value, max, lines) {
  if (typeof value !== "string" || value === "") return ""
  var limit = max > 0 ? max : MAX_SUMMARY
  var s = value.length > limit * 4 ? value.slice(0, limit * 4) : value
  if ((lines ? DIRTY_MULTI_RE : DIRTY_SINGLE_RE).test(s)) {
    s = s.replace(ZW_RE, "")
    if (lines) {
      s = s.replace(GAP_LINE_RE, " ").replace(/ *\n+ */g, function(m) {
        var nl = 0
        for (var i = 0; i < m.length; i++) if (m.charCodeAt(i) === 0x0A) nl++
        return nl >= 2 ? "\n\n" : "\n"
      }).replace(/^\s+|\s+$/g, "")
    } else {
      s = s.replace(GAP_ALL_RE, " ").trim()
    }
  }
  if (s.length > limit) {
    var cut = limit - 1
    if (cut > 0) {
      var last = s.charCodeAt(cut - 1)
      if (last >= 0xD800 && last <= 0xDBFF) cut -= 1
    }
    s = s.slice(0, cut).replace(/\s+$/, "") + ELLIPSIS
  }
  return s
}

function unmark(value) {
  if (typeof value !== "string" || value === "") return ""
  var s = value.length > MAX_BODY * 8 ? value.slice(0, MAX_BODY * 8) : value
  if (s.indexOf("<") >= 0) s = s.replace(BR_RE, "\n").replace(TAG_RE, "")
  if (s.indexOf("&") < 0) return s
  return s.replace(ENT_RE, function(whole, name) {
    if (name.charCodeAt(0) === 0x23) {
      var c1 = name.charCodeAt(1)
      var code = (c1 === 0x78 || c1 === 0x58) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      return code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : ""
    }
    var known = ENTITY[name.toLowerCase()]
    return known === undefined ? whole : known
  })
}

function num(value) { return typeof value === "number" && isFinite(value) ? value : 0 }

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
    } else if (code >= 0xDC00 && code <= 0xDFFF) return ""
    if (hidden(code) || code === 0x20 || (code >= 0xE900 && code <= 0xE9FF)) return ""
    out += value.substr(i, size); i += size; count += 1
  }
  return out
}

function parseArgv(value) {
  var parsed = value
  if (typeof value === "string") {
    if (value === "" || value.length > 16384) return null
    try { parsed = JSON.parse(value) } catch (e) { return null }
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 32) return null
  var out = []
  for (var i = 0; i < parsed.length; i++) {
    var a = parsed[i]
    if (typeof a !== "string" || a.length > 2048 || a.indexOf("\x00") >= 0) return null
    out.push(a)
  }
  return out[0] === "" || out[0].charCodeAt(0) === 0x2D ? null : out
}

function cleanRow(entry, live) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null
  if (typeof entry.key !== "string" || !KEY.test(entry.key) || entry.key.indexOf("placeholder") === 0) return null
  var closed = live ? 0 : num(entry.closed_ts), ts = num(entry.ts)
  if (!live && (closed < MIN_TS || closed > MAX_TS)) return null
  if (ts < MIN_TS || ts > MAX_TS) ts = closed
  if (ts < MIN_TS || ts > MAX_TS) return null

  var secret = entry.summary === REDACTED_SUMMARY && entry.body === REDACTED_BODY
  var summary = secret ? "Sign-in code" : plain(unmark(entry.summary), MAX_SUMMARY)
  var body = secret ? "The code was not saved." : plain(unmark(entry.body), MAX_BODY, true)
  if (summary === "" && body === "") return null
  if (summary === "") {
    var nl = body.indexOf("\n")
    summary = plain(nl >= 0 ? body.slice(0, nl) : body, MAX_SUMMARY)
    body = nl >= 0 ? body.slice(nl + 1) : ""
  }
  var urgency = (typeof entry.urgency === "number" && isFinite(entry.urgency)) ? Math.round(entry.urgency) : 1
  if (urgency < 0 || urgency > 2) urgency = 1
  return {
    key: entry.key, ts: ts, closed: closed,
    reason: live ? "live" : (typeof entry.closed_reason === "string" && REASON_RE.test(entry.closed_reason) ? entry.closed_reason : ""),
    app: plain(entry.app, 60), source: plain(entry.source, 60), summary: summary, body: body,
    glyph: secret ? GLYPH.key : safeGlyph(entry.glyph),
    icon: typeof entry.appIcon === "string" && ICON_RE.test(entry.appIcon) ? entry.appIcon : "",
    urgency: urgency, argv: secret ? null : parseArgv(entry.execArgv), secret: secret
  }
}

function parseRows(text, live) {
  if (typeof text !== "string" || text.length > MAX_FILE || !NON_WS_RE.test(text)) return []
  var value
  try { value = JSON.parse(text) } catch (e) { return [] }
  if (!Array.isArray(value)) return []
  var out = [], isLive = live === true
  for (var i = 0; i < value.length && out.length < MAX_ROWS; i++) {
    var row = cleanRow(value[i], isLive)
    if (row) out.push(row)
  }
  return out
}

function stored(row) {
  return {
    key: row.key, ts: row.ts, closed_ts: row.closed, closed_reason: row.reason,
    app: row.app, source: row.source,
    summary: row.secret ? REDACTED_SUMMARY : row.summary,
    body: row.secret ? REDACTED_BODY : row.body,
    glyph: row.secret ? "" : row.glyph, appIcon: row.icon, urgency: row.urgency,
    execArgv: row.secret || !row.argv ? "" : JSON.stringify(row.argv)
  }
}

function serialise(rows) {
  var list = []
  for (var i = 0; i < rows.length; i++) if (rows[i].closed > 0) list.push(stored(rows[i]))
  return JSON.stringify(list) + "\n"
}

function keepDays(value) {
  var n = Math.round(Number(value))
  return isFinite(n) ? Math.max(MIN_DAYS, Math.min(MAX_DAYS, n)) : KEEP_DAYS
}

function emptyState() { return { seenAt: 0, clearedAt: 0, removed: [] } }

function parseState(text) {
  var out = emptyState()
  if (typeof text !== "string" || text.length > 262144 || !NON_WS_RE.test(text)) return out
  var read
  try { read = JSON.parse(text) } catch (e) { return out }
  if (!read || typeof read !== "object" || Array.isArray(read)) return out
  var seen = num(read.seenAt), cleared = num(read.clearedAt)
  out.seenAt = seen >= MIN_TS && seen <= MAX_TS ? seen : 0
  out.clearedAt = cleared >= MIN_TS && cleared <= MAX_TS ? cleared : 0
  if (Array.isArray(read.removed)) {
    var seenKey = Object.create(null)
    for (var i = 0; i < read.removed.length && out.removed.length < MAX_ROWS; i++) {
      var key = read.removed[i]
      if (typeof key === "string" && KEY.test(key) && !seenKey[key]) { seenKey[key] = true; out.removed.push(key) }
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
  return { seenAt: Math.max(state.seenAt, now), clearedAt: Math.max(state.clearedAt, now), removed: [] }
}
function withRemoved(state, key) {
  if (typeof key !== "string" || !KEY.test(key) || state.removed.indexOf(key) >= 0) return state
  return { seenAt: state.seenAt, clearedAt: state.clearedAt, removed: state.removed.concat([key]).slice(-MAX_ROWS) }
}
function pruneRemoved(state, history) {
  if (state.removed.length === 0) return state
  var listed = Object.create(null)
  for (var i = 0; i < history.length; i++) listed[history[i].key] = true
  var kept = state.removed.filter(function(k) { return listed[k] === true })
  return kept.length === state.removed.length ? state : { seenAt: state.seenAt, clearedAt: state.clearedAt, removed: kept }
}

function merge(history, live, archive, state, now, days) {
  var cutoff = now - keepDays(days) * 86400, removed = Object.create(null)
  for (var r = 0; r < state.removed.length; r++) removed[state.removed[r]] = true
  var byKey = Object.create(null), out = []
  function take(rows, isLive) {
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i]
      if (removed[row.key] || (!isLive && (row.closed <= state.clearedAt || row.closed < cutoff))) continue
      var have = byKey[row.key]
      if (!have) { byKey[row.key] = row; out.push(row) }
      else if (!isLive && (have.closed === 0 || row.closed < have.closed)) byKey[row.key] = row
    }
  }
  take(history, false); take(archive, false); take(live, true)
  for (var j = 0; j < out.length; j++) out[j] = byKey[out[j].key]
  out.sort(function(a, b) { return b.ts - a.ts || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) })
  return out.length > MAX_ROWS ? out.slice(0, MAX_ROWS) : out
}

function isNew(row, seenAt) {
  return !!row && row.closed > seenAt && row.urgency > 0 && (row.reason === "expired" || row.reason === "silenced")
}
function newRows(rows, seenAt) { return rows.filter(function(row) { return isNew(row, seenAt) }) }
function plural(n, one, many) { return n + " " + (n === 1 ? one : many) }
function sender(row) {
  var name = row.source !== "" ? row.source : row.app
  return name === "omarchy-action" || name === "notify-send" ? "" : name
}
function ago(ts, now) {
  var d = now - ts
  return d < 60 ? "now" : d < 3600 ? Math.floor(d / 60) + " min ago" : ""
}
function dayStart(ts) {
  var d = new Date(ts * 1000)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000
}
function _dayLabelWith(ts, today, yesterday) {
  if (ts >= today) return "Today"
  if (ts >= yesterday) return "Yesterday"
  var d = new Date(ts * 1000)
  return WEEKDAYS[d.getDay()] + " " + d.getDate() + " " + MONTHS[d.getMonth()]
}
function dayLabel(ts, now) {
  var today = dayStart(now)
  return _dayLabelWith(ts, today, dayStart(today - 43200))
}
function listing(rows, now, limit) {
  var items = [], shown = Math.min(rows.length, limit > 0 ? limit : rows.length)
  if (shown === 0) return { items: items, shown: 0, more: rows.length }
  var today = dayStart(now), yesterday = dayStart(today - 43200)
  var label = "", curStart = Infinity, curEnd = -Infinity
  for (var i = 0; i < shown; i++) {
    var ts = rows[i].ts, next
    if (ts >= curStart && ts < curEnd) {
      next = label
    } else if (ts >= today) {
      next = "Today"; curStart = today; curEnd = Infinity
    } else if (ts >= yesterday) {
      next = "Yesterday"; curStart = yesterday; curEnd = today
    } else {
      var d = new Date(ts * 1000)
      curStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000
      curEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() / 1000
      next = WEEKDAYS[d.getDay()] + " " + d.getDate() + " " + MONTHS[d.getMonth()]
    }
    if (next !== label) { label = next; items.push({ header: true, label: label, row: null, index: -1 }) }
    items.push({ header: false, label: "", row: rows[i], index: i })
  }
  return { items: items, shown: shown, more: rows.length - shown }
}
function caption(row) {
  var bits = [], who = sender(row)
  if (who !== "") bits.push(who)
  if (row.reason === "live") bits.push("on screen now")
  else if (row.reason === "silenced") bits.push("held back by Do Not Disturb")
  return bits.join(DOT)
}
function copyText(row) { return row.body !== "" ? row.summary + "\n" + row.body : row.summary }

function look(rows, seenAt, dnd, showCount) {
  var count = 0, urgent = false, first = null
  for (var i = 0; i < rows.length; i++) {
    if (isNew(rows[i], seenAt)) {
      if (!first) first = rows[i]
      if (rows[i].urgency === 2) urgent = true
      count++
    }
  }
  var tip
  if (count > 0) {
    var snippet = plain(first.summary, 60).replace(/[<>]/g, "")
    tip = plural(count, "new notification", "new notifications") + (snippet !== "" ? DOT + snippet : "")
  } else tip = rows.length > 0 ? "No new notifications" : "No notifications"
  if (dnd) tip += DOT + "Do Not Disturb is on"
  return {
    glyph: dnd ? GLYPH.bellOff : (count > 0 ? GLYPH.bell : GLYPH.bellOutline),
    count: showCount !== false ? count : 0, active: count > 0, urgent: urgent,
    dimmed: dnd && count === 0, tooltip: tip
  }
}
function headline(rows, fresh, dnd, days) {
  var d = keepDays(days)
  var title = fresh > 0 ? plural(fresh, "new notification", "new notifications") : (rows.length > 0 ? "Nothing new" : "No notifications")
  var meta = rows.length > 0
    ? plural(rows.length, "notification", "notifications") + " from the last " + (d === 1 ? "day" : d + " days")
    : "What pops up is kept here for " + (d === 1 ? "a day" : d + " days")
  if (dnd) meta += DOT + "Do Not Disturb is on"
  return { title: title, meta: meta }
}
function ipcRow(row) { return { at: Math.round(row.ts), from: sender(row), title: row.summary, text: row.body, state: row.reason } }
function ipcStatus(rows, seenAt, dnd) {
  var count = 0
  for (var i = 0; i < rows.length; i++) if (isNew(rows[i], seenAt)) count++
  return { new: count, total: rows.length, dnd: dnd === true, latest: rows.length > 0 ? ipcRow(rows[0]) : null }
}
function ipcList(rows, count) {
  var n = Math.round(Number(count))
  if (!isFinite(n) || n < 1) n = 10
  return rows.slice(0, Math.min(n, 100)).map(ipcRow)
}
function parseQuiet(text) {
  if (typeof text !== "string" || text.length > 262144 || !NON_WS_RE.test(text)) return false
  try { var read = JSON.parse(text); return !!read && typeof read === "object" && read.dnd === true }
  catch (e) { return false }
}
