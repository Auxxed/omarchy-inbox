import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import qs.Ui
import qs.Commons
import qs.Commons as Commons
import "Inbox.js" as B

// A bell in the bar that remembers what popped up. It counts the
// notifications that went by without you touching them; the panel lists the
// last days of them, newest first, so one that vanished before you read it
// can be read, copied or acted on later.
//
// The reading and the archive live in Service.qml, once for every monitor.
Panel {
  id: root
  moduleName: "auxxed.inbox"
  // One IPC handler for all bars, registered by the leader below.
  ipcTarget: ""
  manageIpc: false

  readonly property var service: (bar && bar.shell && typeof bar.shell.serviceFor === "function")
    ? bar.shell.serviceFor(moduleName) : null
  readonly property bool leader: service ? service.owner === root : false

  function claim() {
    if (service && !service.owner) service.owner = root
  }

  readonly property color fg: bar ? bar.foreground : Commons.Color.foreground
  readonly property color urgent: bar ? bar.urgent : Commons.Color.urgent
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family
  readonly property string version: service && service.manifest && service.manifest.version
    ? String(service.manifest.version) : "1.0.0"

  // -------------------------------------------------------------- settings

  readonly property int keepDays: B.keepDays(setting("keepDays", B.KEEP_DAYS))
  readonly property bool showCount: setting("count", true) !== false

  // The service runs on the leader's copy of the settings.
  function pushSettings() {
    if (!leader || !service) return
    service.keepDays = keepDays
  }

  onLeaderChanged: pushSettings()
  onKeepDaysChanged: pushSettings()

  // ----------------------------------------------------------------- state

  readonly property var rows: service ? service.rows : []
  readonly property double seenAt: service ? service.st.seenAt : 0
  readonly property bool dnd: service ? service.dnd : false
  readonly property double now: service ? service.now : Date.now() / 1000
  readonly property var look: B.look(rows, seenAt, dnd, showCount)

  // What was new when this panel opened stays marked while it is open, even
  // though opening it is what reads it.
  property double seenAtOpen: 0
  readonly property int freshCount: B.newRows(rows, seenAtOpen).length
  readonly property var head: B.headline(rows, opened ? freshCount : look.count, dnd, keepDays)

  // The list is only laid out while the panel is open (and for a moment
  // after, so it does not collapse under the closing animation).
  readonly property int pageSize: 40
  property bool listActive: false
  property int limit: pageSize
  readonly property var list: listActive ? B.listing(rows, now, limit) : ({ items: [], shown: 0, more: 0 })

  // The row the keyboard or the pointer is on, as an index into rows.
  property int cursor: -1
  property string expandedKey: ""
  property string copiedKey: ""
  property bool confirmClear: false

  readonly property var cursorRow: cursor >= 0 && cursor < list.shown ? rows[cursor] : null

  function clock(ts) {
    var locale = Commons.I18n && Commons.I18n.formatLocale ? Qt.locale(Commons.I18n.formatLocale) : Qt.locale()
    return new Date(ts * 1000).toLocaleTimeString(locale, Locale.ShortFormat)
  }

  function when(row) {
    var recent = B.ago(row.ts, now)
    return recent !== "" ? recent : clock(row.ts)
  }

  function moveCursor(dy) {
    if (list.shown === 0) return
    var next = cursor < 0 ? (dy > 0 ? 0 : list.shown - 1) : cursor + dy
    if (next >= list.shown && list.more > 0) limit += pageSize
    cursor = Math.max(0, Math.min(rows.length - 1, next))
    Qt.callLater(showCursor)
  }

  // Keep the cursor's row inside the scrolled view.
  function showCursor() {
    if (!root || !listRepeater || !panelFlick || !column) return
    for (var i = 0; i < listRepeater.count; i++) {
      var item = listRepeater.itemAt(i)
      if (!item || item.modelData.header || item.modelData.index !== cursor) continue
      var top = item.mapToItem(column, 0, 0).y
      var bottom = top + item.height
      if (top < panelFlick.contentY) panelFlick.contentY = Math.max(0, top - Style.space(8))
      else if (bottom > panelFlick.contentY + panelFlick.height)
        panelFlick.contentY = Math.min(Math.max(0, panelFlick.contentHeight - panelFlick.height), bottom - panelFlick.height + Style.space(8))
      return
    }
  }

  function toggleExpanded(row) {
    if (!row) return
    expandedKey = expandedKey === row.key ? "" : row.key
    Qt.callLater(showCursor)
  }

  function runRow(row) {
    if (!row || !row.argv || !service) return false
    if (!service.run(row.key)) return false
    close()
    return true
  }

  function copyRow(row) {
    if (!row || !service || !service.copy(row.key)) return
    copiedKey = row.key
    copiedTimer.restart()
  }

  function removeRow(row) {
    if (!row || !service) return
    if (expandedKey === row.key) expandedKey = ""
    service.remove(row.key)
    cursor = Math.min(cursor, rows.length - 1)
  }

  function toggleDnd() {
    if (service) service.setDnd(!dnd)
  }

  // Clearing empties a week of history, so it asks once.
  function clearAll() {
    if (!service || rows.length === 0) return
    if (!confirmClear) {
      confirmClear = true
      confirmTimer.restart()
      return
    }
    confirmClear = false
    cursor = -1
    expandedKey = ""
    service.clearAll()
  }

  Timer { id: confirmTimer; interval: 4000; onTriggered: if (root) root.confirmClear = false }
  Timer { id: copiedTimer; interval: 1600; onTriggered: if (root) root.copiedKey = "" }
  Timer { id: listRelease; interval: 500; onTriggered: if (root && !root.opened) root.listActive = false }

  // ------------------------------------------------------ shell plumbing

  // The shell's own summon/hide/toggle pick the focused monitor's copy.
  function viaShell(action) {
    var sh = bar ? bar.shell : null
    if (!sh || typeof sh[action] !== "function") return false
    if (action === "hide") sh.hide(moduleName)
    else sh[action](moduleName, "{}")
    return true
  }

  onServiceChanged: {
    claim()
    pushSettings()
  }
  onOpenedChanged: {
    if (opened) {
      listRelease.stop()
      if (service) service.touch()
      seenAtOpen = seenAt
      limit = pageSize
      cursor = -1
      expandedKey = ""
      confirmClear = false
      listActive = true
      if (panelFlick) panelFlick.contentY = 0
      Qt.callLater(function() { if (root && root.opened && keyCatcher) keyCatcher.forceActiveFocus() })
    } else {
      listRelease.restart()
    }
    // Opening reads the list; closing reads what arrived while it was open.
    if (service) service.markRead()
  }
  Component.onCompleted: {
    claim()
    pushSettings()
  }
  Component.onDestruction: {
    if (service && service.owner === root) service.owner = null
  }

  Connections {
    target: root.service
    ignoreUnknownSignals: true
    // Deferred so a leader leaving during shell teardown never builds a new
    // IpcHandler mid-destruction.
    function onOwnerChanged() { Qt.callLater(function() { if (root) root.claim() }) }
  }

  Loader {
    active: root.leader
    sourceComponent: IpcHandler {
      target: "inbox"

      function open(): void { if (!root.viaShell("summon")) root.open() }
      function close(): void { if (!root.viaShell("hide")) root.close() }
      function toggle(): void { if (!root.viaShell("toggle")) root.toggle() }
      // How many are new, how many are kept, and the newest one, as JSON.
      function status(): string {
        return JSON.stringify(B.ipcStatus(root.rows, root.seenAt, root.dnd))
      }
      // The newest notifications as JSON, ten unless a count is given.
      function recent(count: int): string {
        return JSON.stringify(B.ipcList(root.rows, count))
      }
      function markRead(): string {
        if (!root.service) return "not ready"
        root.service.markRead()
        return "ok"
      }
      function clearAll(): string {
        return root.service && root.service.clearAll() ? "ok" : "not ready"
      }
      // on, off or toggle; anything else just answers on or off.
      function dnd(value: string): string {
        var v = String(value || "").toLowerCase()
        if (!root.service) return "not ready"
        if (v === "on" || v === "off") root.service.setDnd(v === "on")
        else if (v === "toggle") root.service.setDnd(!root.dnd)
        return root.service.dnd ? "on" : "off"
      }
    }
  }

  // ------------------------------------------------------------- bar button

  implicitWidth: button.implicitWidth
  implicitHeight: bar ? bar.barSize : 26

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    // The number rides next to the bell only while something is new.
    text: root.look.count > 0 && !(root.bar && root.bar.vertical) ? root.look.glyph + " " + root.look.count : root.look.glyph
    tooltipText: root.look.tooltip
    useActiveColor: true
    activeColor: root.look.urgent ? root.urgent : Commons.Color.accent
    active: root.look.active
    dimmed: root.look.dimmed
    onPressed: function(b) {
      // Middle click is Do Not Disturb; right click reads everything.
      if (b === Qt.MiddleButton) root.toggleDnd()
      else if (b === Qt.RightButton) { if (root.service) root.service.markRead() }
      else root.toggle()
    }
  }

  // ------------------------------------------------------------------ panel

  KeyboardPanel {
    id: panel
    anchorItem: button
    owner: root
    bar: root.bar
    open: root.opened
    focusTarget: keyCatcher
    contentWidth: panel.fittedContentWidth(Style.space(400))
    contentHeight: panel.fittedContentHeight(column.implicitHeight, Style.space(720))

    PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      onMoveRequested: function(dx, dy) { if (dy !== 0) root.moveCursor(dy) }
      onActivateRequested: root.toggleExpanded(root.cursorRow)
      onDeleteRequested: root.removeRow(root.cursorRow)
      onCloseRequested: root.close()
      onTabRequested: function(direction) { root.switchPanel(direction) }
      onTextKey: function(t) {
        var k = t.toLowerCase()
        if (k === "o") root.runRow(root.cursorRow)
        else if (k === "y") root.copyRow(root.cursorRow)
        else if (k === "d") root.toggleDnd()
        else if (k === "c") root.clearAll()
      }

      Flickable {
        id: panelFlick
        anchors.fill: parent
        contentWidth: width
        contentHeight: column.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        flickableDirection: Flickable.VerticalFlick
        interactive: contentHeight > height
        ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

        Column {
          id: column
          width: panelFlick.width
          spacing: Style.space(10)

          PanelHero {
            width: parent.width
            foreground: root.fg
            fontFamily: root.fontFamily
            title: root.head.title
            meta: root.head.meta
            iconComponent: Component {
              Text {
                text: root.dnd ? B.GLYPH.bellOff : (root.freshCount > 0 ? B.GLYPH.bell : B.GLYPH.bellOutline)
                textFormat: Text.PlainText
                color: root.freshCount > 0 && !root.dnd ? Commons.Color.accent : root.fg
                opacity: root.dnd ? 0.5 : 1
                font.family: root.fontFamily
                font.pixelSize: Style.font.display
              }
            }
          }

          Item {
            width: parent.width
            implicitHeight: Math.max(dndButton.implicitHeight, clearButton.implicitHeight)

            Button {
              id: dndButton
              anchors.left: parent.left
              anchors.verticalCenter: parent.verticalCenter
              text: "Do Not Disturb"
              iconText: B.GLYPH.bellOff
              tooltipText: root.dnd
                ? "On: notifications are kept here without popping up (D)"
                : "Keep notifications here without popping them up (D)"
              bordered: true
              active: root.dnd
              foreground: root.fg
              accent: Commons.Color.accent
              fontFamily: root.fontFamily
              fontSize: Style.font.bodySmall
              onClicked: root.toggleDnd()
            }

            Button {
              id: clearButton
              anchors.right: parent.right
              anchors.verticalCenter: parent.verticalCenter
              visible: root.rows.length > 0
              text: root.confirmClear ? "Clear everything?" : "Clear all"
              iconText: B.GLYPH.broom
              tooltipText: root.confirmClear ? "Click again to empty the list" : "Empty the list (C)"
              bordered: true
              active: root.confirmClear
              foreground: root.confirmClear ? root.urgent : root.fg
              accent: root.confirmClear ? root.urgent : Commons.Color.accent
              fontFamily: root.fontFamily
              fontSize: Style.font.bodySmall
              onClicked: root.clearAll()
            }
          }

          PanelSeparator { width: parent.width }

          Text {
            visible: root.rows.length === 0
            width: parent.width
            text: "Nothing has popped up lately."
            textFormat: Text.PlainText
            wrapMode: Text.WordWrap
            color: root.fg
            opacity: 0.6
            font.family: root.fontFamily
            font.pixelSize: Style.font.body
          }

          Column {
            visible: root.rows.length > 0
            width: parent.width
            spacing: Style.space(2)

            Repeater {
              id: listRepeater
              model: root.list.items
              delegate: Entry {
                required property var modelData
                width: parent ? parent.width : 0
                entry: modelData
              }
            }
          }

          Button {
            visible: root.list.more > 0
            text: "Show " + Math.min(root.list.more, root.pageSize) + " older"
            bordered: true
            foreground: root.fg
            accent: Commons.Color.accent
            fontFamily: root.fontFamily
            fontSize: Style.font.bodySmall
            onClicked: root.limit += root.pageSize
          }

          PanelSeparator { width: parent.width }

          Text {
            width: parent.width
            text: "Inbox " + root.version + B.DOT + "Enter read" + B.DOT + "O open" + B.DOT + "Y copy" + B.DOT + "X remove" + B.DOT + "D do not disturb" + B.DOT + "C clear all"
            textFormat: Text.PlainText
            wrapMode: Text.WordWrap
            maximumLineCount: 2
            elide: Text.ElideRight
            opacity: 0.45
            color: root.fg
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
          }
        }
      }
    }
  }

  // ------------------------------------------------------------- components

  // One line of the list: a day heading, or a notification.
  component Entry: Item {
    id: entryItem
    property var entry: ({ header: true, label: "", row: null, index: -1 })
    readonly property var row: entry.row
    readonly property bool isRow: !entry.header && !!row
    readonly property bool hasCursor: isRow && root.cursor === entry.index
    readonly property bool expanded: isRow && root.expandedKey === row.key
    readonly property bool fresh: isRow && B.isNew(row, root.seenAtOpen)
    readonly property string iconPath: isRow && row.glyph === "" && row.icon !== "" && root.listActive
      ? String(Quickshell.iconPath(row.icon, true) || "") : ""

    implicitHeight: isRow ? surface.implicitHeight : heading.implicitHeight + Style.space(10)

    Text {
      id: heading
      visible: !entryItem.isRow
      anchors.left: parent.left
      anchors.leftMargin: Style.space(8)
      anchors.bottom: parent.bottom
      anchors.bottomMargin: Style.space(2)
      text: entryItem.entry.label
      textFormat: Text.PlainText
      color: root.fg
      opacity: 0.55
      font.family: root.fontFamily
      font.pixelSize: Style.font.caption
      font.capitalization: Font.AllUppercase
      font.letterSpacing: 0.6
    }

    CursorSurface {
      id: surface
      visible: entryItem.isRow
      width: parent.width
      hasCursor: entryItem.hasCursor
      foreground: root.fg
      implicitHeight: rowColumn.implicitHeight + Style.space(12)

      MouseArea {
        anchors.fill: parent
        hoverEnabled: true
        acceptedButtons: Qt.LeftButton | Qt.MiddleButton
        cursorShape: Qt.PointingHandCursor
        onEntered: root.cursor = entryItem.entry.index
        onClicked: function(mouse) {
          if (mouse.button === Qt.MiddleButton) root.removeRow(entryItem.row)
          else root.toggleExpanded(entryItem.row)
        }
      }

      Item {
        id: iconSlot
        anchors.left: parent.left
        anchors.leftMargin: Style.space(8)
        anchors.top: rowColumn.top
        width: Style.space(20)
        height: titleLine.height

        Text {
          anchors.centerIn: parent
          visible: entryItem.iconPath === ""
          text: entryItem.isRow && entryItem.row.glyph !== "" ? entryItem.row.glyph : B.GLYPH.bellOutline
          textFormat: Text.PlainText
          color: entryItem.isRow && entryItem.row.urgency === 2 ? root.urgent : (entryItem.fresh ? Commons.Color.accent : root.fg)
          opacity: entryItem.fresh || (entryItem.isRow && entryItem.row.urgency === 2) ? 1 : 0.75
          font.family: root.fontFamily
          font.pixelSize: Style.font.icon
        }

        Image {
          anchors.centerIn: parent
          visible: entryItem.iconPath !== ""
          width: Style.space(18)
          height: Style.space(18)
          source: entryItem.iconPath
          sourceSize.width: Style.space(36)
          sourceSize.height: Style.space(36)
          fillMode: Image.PreserveAspectFit
          asynchronous: true
        }
      }

      Column {
        id: rowColumn
        anchors.left: iconSlot.right
        anchors.leftMargin: Style.space(8)
        anchors.right: parent.right
        anchors.rightMargin: Style.space(6)
        anchors.verticalCenter: parent.verticalCenter
        spacing: Style.space(1)

        Item {
          id: titleLine
          width: parent.width
          height: Math.max(titleText.implicitHeight, Style.space(24))

          Text {
            id: titleText
            anchors.left: parent.left
            anchors.right: rightSlot.left
            anchors.rightMargin: Style.space(8)
            anchors.verticalCenter: parent.verticalCenter
            text: entryItem.isRow ? entryItem.row.summary : ""
            textFormat: Text.PlainText
            elide: Text.ElideRight
            wrapMode: entryItem.expanded ? Text.WordWrap : Text.NoWrap
            maximumLineCount: entryItem.expanded ? 4 : 1
            color: root.fg
            font.family: root.fontFamily
            font.pixelSize: Style.font.body
            font.bold: entryItem.fresh
          }

          Item {
            id: rightSlot
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            width: entryItem.hasCursor ? actions.implicitWidth : timeText.implicitWidth
            height: parent.height

            Text {
              id: timeText
              visible: !entryItem.hasCursor
              anchors.right: parent.right
              anchors.verticalCenter: parent.verticalCenter
              text: entryItem.isRow ? root.when(entryItem.row) : ""
              textFormat: Text.PlainText
              color: root.fg
              opacity: 0.55
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
            }
          }
        }

        Text {
          visible: text !== ""
          width: parent.width
          text: entryItem.isRow ? entryItem.row.body : ""
          textFormat: Text.PlainText
          wrapMode: Text.Wrap
          maximumLineCount: entryItem.expanded ? 60 : 2
          elide: Text.ElideRight
          color: root.fg
          opacity: 0.8
          font.family: root.fontFamily
          font.pixelSize: Style.font.bodySmall
        }

        Text {
          textFormat: Text.PlainText
          visible: text !== ""
          width: parent.width
          text: {
            if (!entryItem.isRow) return ""
            if (root.copiedKey === entryItem.row.key) return "Copied"
            var line = B.caption(entryItem.row)
            // Opened up, an old row also says when it arrived in full.
            if (entryItem.expanded && B.ago(entryItem.row.ts, root.now) !== "")
              line = (line !== "" ? line + B.DOT : "") + root.clock(entryItem.row.ts)
            return line
          }
          elide: Text.ElideRight
          color: root.copiedKey !== "" && entryItem.isRow && root.copiedKey === entryItem.row.key ? Commons.Color.accent : root.fg
          opacity: 0.55
          font.family: root.fontFamily
          font.pixelSize: Style.font.caption
        }
      }

      // Over the row's own click area, on the line the time was on.
      Row {
        id: actions
        visible: entryItem.hasCursor
        anchors.right: parent.right
        anchors.rightMargin: Style.space(6)
        y: rowColumn.y + (titleLine.height - height) / 2
        spacing: Style.space(2)

        PanelActionButton {
          visible: entryItem.isRow && !!entryItem.row.argv
          iconText: B.GLYPH.open
          tooltipText: "Do what clicking it did (O)"
          foreground: root.fg
          fontFamily: root.fontFamily
          onClicked: root.runRow(entryItem.row)
        }
        PanelActionButton {
          iconText: B.GLYPH.copy
          tooltipText: "Copy the text (Y)"
          foreground: root.fg
          fontFamily: root.fontFamily
          onClicked: root.copyRow(entryItem.row)
        }
        PanelActionButton {
          iconText: B.GLYPH.close
          tooltipText: "Remove from the list (X)"
          foreground: root.fg
          hoverColor: root.urgent
          fontFamily: root.fontFamily
          onClicked: root.removeRow(entryItem.row)
        }
      }
    }
  }
}
