import QtQuick
import Quickshell
import Quickshell.Io
import "Inbox.js" as B

// One per shell, shared by the bar widget on every monitor.
//
// It reads what the notification daemon already keeps in
// ~/.local/state/omarchy/notifications/ (history.json: the last day;
// live.json: what is on screen; quiet.json: Do Not Disturb) and keeps a
// longer archive of its own in ~/.local/state/auxxed.inbox/, together with
// when the list was last read and what was removed from it. It never writes
// the daemon's files.
Item {
  id: root

  property var shell: null
  property var manifest: null

  // The bar widget that answers IPC and hands over the settings below.
  property var owner: null
  property int keepDays: B.KEEP_DAYS
  onKeepDaysChanged: rebuild()

  readonly property string home: String(Quickshell.env("HOME") || "")
  readonly property string daemonDir: home + "/.local/state/omarchy/notifications"
  readonly property string stateDir: home + "/.local/state/auxxed.inbox"

  // ---------------------------------------------------------------- state

  property var history: []
  property var live: []
  property var archive: []
  property var st: B.emptyState()
  property bool dnd: false

  property bool historyLoaded: false
  property bool archiveLoaded: false
  property bool stateLoaded: false
  readonly property bool ready: historyLoaded && archiveLoaded && stateLoaded

  // Everything the panel lists, newest first.
  property var rows: []
  // Seconds since 1970, moved on once a minute for the "5 min ago" labels.
  property double now: Date.now() / 1000

  function touch() { now = Date.now() / 1000 }

  function rebuild() {
    var t = Date.now() / 1000
    now = t
    rows = B.merge(history, live, archive, st, t, keepDays)
    // Nothing is written until every file has been read, so a slow start
    // never replaces a week of archive with a day of history.
    if (!ready) return
    archive = rows.filter(function(row) { return row.closed > 0 })
    var text = B.serialise(archive)
    if (text !== archiveText) {
      archiveText = text
      saveSoon("archive")
    }
    var pruned = B.pruneRemoved(st, history)
    if (pruned !== st) {
      st = pruned
      saveSoon("state")
    }
  }

  function find(key) {
    for (var i = 0; i < rows.length; i++) if (rows[i].key === key) return rows[i]
    return null
  }

  // ------------------------------------------------------- the daemon's files

  property string historyText: ""
  property string liveText: ""

  function loadHistory(text) {
    var first = !historyLoaded
    if (!first && text === historyText) return
    historyText = text
    history = B.parseRows(text, false)
    historyLoaded = true
    rebuild()
  }

  function loadLive(text) {
    if (text === liveText) return
    liveText = text
    live = B.parseRows(text, true)
    rebuild()
  }

  FileView {
    id: historyFile
    path: root.home !== "" ? root.daemonDir + "/history.json" : ""
    watchChanges: true
    printErrors: false
    onFileChanged: if (root) historyFile.reload()
    onLoaded: if (root && typeof historyFile.text === "function") root.loadHistory(historyFile.text())
    onLoadFailed: if (root) root.loadHistory("")
  }

  FileView {
    id: liveFile
    path: root.home !== "" ? root.daemonDir + "/live.json" : ""
    watchChanges: true
    printErrors: false
    onFileChanged: if (root) liveFile.reload()
    onLoaded: if (root && typeof liveFile.text === "function") root.loadLive(liveFile.text())
    onLoadFailed: if (root) root.loadLive("")
  }

  FileView {
    id: quietFile
    path: root.home !== "" ? root.daemonDir + "/quiet.json" : ""
    watchChanges: true
    printErrors: false
    onFileChanged: if (root) quietFile.reload()
    onLoaded: if (root && typeof quietFile.text === "function") root.dnd = B.parseQuiet(quietFile.text())
    onLoadFailed: if (root) root.dnd = false
  }

  // The daemon replaces its files rather than writing into them, and a watch
  // can miss that. Once a minute the three small files are read again; this
  // also moves the clock on and, every quarter hour, lets old rows expire.
  property int ticks: 0
  Timer {
    interval: 60000
    running: root.home !== ""
    repeat: true
    onTriggered: {
      if (!root) return
      root.ticks += 1
      historyFile.reload()
      liveFile.reload()
      quietFile.reload()
      if (root.ticks % 15 === 0) root.rebuild()
      else root.touch()
    }
  }

  // ------------------------------------------------------------- own files

  property bool storeReady: false
  property string archiveText: ""
  property var unsaved: ({})

  function saveSoon(file) {
    unsaved[file] = true
    if (!saveTimer.running) saveTimer.start()
  }

  Timer {
    id: saveTimer
    interval: 300
    onTriggered: if (root) root.flush()
  }

  function flush() {
    if (!ready || !storeReady) return
    if (unsaved.archive) {
      delete unsaved.archive
      if (archiveFile && typeof archiveFile.setText === "function") archiveFile.setText(archiveText)
    }
    if (unsaved.state) {
      delete unsaved.state
      if (stateFile && typeof stateFile.setText === "function") stateFile.setText(B.serialiseState(st))
    }
  }

  function loadArchive(text) {
    if (archiveLoaded) return
    archive = B.parseRows(text, false)
    archiveText = text
    archiveLoaded = true
    rebuild()
  }

  function loadState(text) {
    if (stateLoaded) return
    st = B.parseState(text)
    stateLoaded = true
    // The first run starts read: what popped up before the bell was on the
    // bar is listed, not counted.
    if (st.seenAt === 0) {
      st = B.withSeen(st, Date.now() / 1000)
      saveSoon("state")
    }
    rebuild()
  }

  FileView {
    id: archiveFile
    path: root.storeReady ? root.stateDir + "/archive.json" : ""
    atomicWrites: true
    printErrors: false
    // A plugin reload can deliver these after the service is half torn down.
    onLoaded: if (root && typeof archiveFile.text === "function") root.loadArchive(archiveFile.text())
    onLoadFailed: if (root) root.loadArchive("")
  }

  FileView {
    id: stateFile
    path: root.storeReady ? root.stateDir + "/state.json" : ""
    atomicWrites: true
    printErrors: false
    onLoaded: if (root && typeof stateFile.text === "function") root.loadState(stateFile.text())
    onLoadFailed: if (root) root.loadState("")
  }

  // Once at startup: a private directory, and the two files at 0600 before
  // anything is written to them (an atomic write keeps the mode).
  Process {
    id: prepare
    command: ["/usr/bin/bash", "-c",
      "umask 077\n" +
      "dir=$1\n" +
      "mkdir -p -- \"$dir\" && chmod 700 -- \"$dir\" || exit 1\n" +
      "for name in archive.json state.json; do\n" +
      "  file=$dir/$name\n" +
      "  if [[ -L $file ]]; then rm -f -- \"$file\"; fi\n" +
      "  if [[ -f $file ]]; then chmod 600 -- \"$file\"; elif [[ ! -e $file ]]; then : >\"$file\"; fi\n" +
      "done\n",
      "auxxed-inbox-state", root.stateDir]
    onExited: function(code) { if (root) root.storeReady = code === 0 }
  }

  // --------------------------------------------------------------- actions

  // The list has been looked at: nothing in it is new any more.
  function markRead() {
    if (!stateLoaded) return
    if (B.newRows(rows, st.seenAt).length === 0) return
    st = B.withSeen(st, Date.now() / 1000)
    saveSoon("state")
  }

  // Empty the list and the archive. What is on screen stays on screen.
  function clearAll() {
    if (!ready) return false
    st = B.withCleared(st, Date.now() / 1000)
    saveSoon("state")
    rebuild()
    return true
  }

  function remove(key) {
    if (!ready) return false
    var next = B.withRemoved(st, String(key || ""))
    if (next === st) return false
    st = next
    saveSoon("state")
    rebuild()
    return true
  }

  // Do Not Disturb belongs to the daemon; this asks it, then reads back what
  // it wrote.
  function setDnd(on) {
    var value = on === true
    Quickshell.execDetached(["/usr/bin/omarchy-shell", "notifications", "setDnd", value ? "on" : "off"])
    dnd = value
    quietCheck.restart()
  }

  Timer {
    id: quietCheck
    interval: 900
    onTriggered: if (root) quietFile.reload()
  }

  // Do what a click on the notification did: run the command it came with,
  // argument by argument, the way the daemon runs it.
  function run(key) {
    var row = find(String(key || ""))
    if (!row || !row.argv) return false
    Quickshell.execDetached(["/usr/bin/bash", "-lc", "exec \"$@\"", "bash"].concat(row.argv))
    return true
  }

  function copy(key) {
    var row = find(String(key || ""))
    if (!row) return false
    Quickshell.execDetached(["/usr/bin/wl-copy", "--", B.copyText(row)])
    return true
  }

  Component.onCompleted: if (home !== "") prepare.running = true
  // A reload or a clean exit inside the save delay still writes.
  Component.onDestruction: flush()
}
