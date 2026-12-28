#!/bin/sh
# Types in a report brought from another Space by a press on its line (docs/design/reports.md "Typing in a report (#69)").
# On the check machine only: it moves windows and types. See tools/README.md "report-keys-check.sh".
#
#   sh tools/report-keys-check.sh start [app binary]     # the shot build (or another build of it) with one new report
#   sh tools/report-keys-check.sh find                   # where the report's line is: prints "<x> <y>"
#   sh tools/report-keys-check.sh type <x> <y> <letters|kana|paste>
#   sh tools/report-keys-check.sh quit
set -u
root=$(cd "$(dirname "$0")/.." && pwd)
work=/tmp/tomarigi-desktop/report-keys-check
places=$(sh "$root/tools/report-app-shot.sh" places)
app=$(echo "$places" | sed -n 1p)
data=$(echo "$places" | sed -n 2p)
log=$HOME/Library/Logs/tomarigi-desktop/app-log.txt
mkdir -p "$work"

pid() { pgrep -f "$app/Contents/MacOS" | tail -1; }
drive() { sh "$root/tools/ui-drive-build.sh" run "$@" >/dev/null; }
# A press or a key for the app alone. One refused ends the check, as the next would go to a window not as expected
to_app() { drive --on "$(pid)" "$@" || exit 1; }
# x y w h of the app's window whose layer is $1 (25 the floating window, 0 or -1 a report)
place() {
  swift "$root/tools/window-spaces.swift" "$(pid)" |
    sed -n "s/^window [0-9]* layer=$1 onscreen=true x=\([-0-9]*\) y=\([-0-9]*\) w=\([0-9]*\) h=\([0-9]*\).*/\1 \2 \3 \4/p" | head -1
}
typed() {
  newest=$(ls -td "$data"/reports/*/ | head -1)
  sed 's/.*"comment":"\([^"]*\)".*/\1/' "${newest}draft.json" 2>/dev/null
}

case "${1:-}" in
  start)
    sh "$root/tools/report-app-shot.sh" wrap ${2:+"$2"} || exit 1
    # The Concierge tab: the floating window is then only the concierge and the lines
    open -n --env TOMARIGI_QUERY=tab=concierge "$app"
    sleep 7
    printf '# Key check\n\n:input[Type here]\n\nA line.\n' >"$work/report.md"
    nohup sh "$root/tools/report-app-shot.sh" send keys "$work/report.md" >"$work/send.out" 2>&1 </dev/null &
    sleep 4
    echo "started $(pid)"
    ;;
  find)
    drive front com.apple.finder
    set -- $(place 25)
    [ $# = 4 ] || { echo "report-keys-check: no floating window on screen" >&2; exit 1; }
    x=$(($1 + $3 / 2))
    # Below the tabs, which show at the top when the pointer is over the window
    y=$(($2 + 130))
    end=$(($2 + $4))
    while [ "$y" -lt "$end" ]; do
      from=$(wc -l <"$log")
      to_app click "$x" "$y"
      sleep 0.4
      if tail -n +$((from + 1)) "$log" | grep -a -q "front app before opening"; then
        echo "$x $y"
        exit 0
      fi
      y=$((y + 12))
    done
    echo "report-keys-check: the line wasn't found" >&2
    exit 1
    ;;
  type)
    x=$2
    y=$3
    what=$4
    from=$(wc -l <"$log")
    [ "$what" = paste ] && printf 'PASTED' | pbcopy
    # The press on the line, a click on the report's field (300 and 180 px in from the corner of a 1200 x 720 window), the keys
    bring_and_type() {
      was=$(typed)
      to_app click "$x" "$y"
      sleep 1.6
      set -- $(place 0)
      to_app click $(($1 + 300)) $(($2 + 180))
      sleep 0.5
      case "$what" in
        letters) to_app key 0; to_app key 0 ;;
        # The kana key, a, Return, a, Return, the eisu key
        kana) to_app key 104; to_app key 0; to_app key 36; to_app key 0; to_app key 36; to_app key 102 ;;
        paste) to_app key 9 cmd ;;
      esac
      sleep 0.9
      echo "$what: [$was] -> [$(typed)]"
    }
    drive front com.apple.TextEdit
    sleep 1.8
    bring_and_type
    drive front com.apple.TextEdit
    sleep 0.5
    # A Finder window is on the desktop's Space, so this goes there
    open "$work"
    sleep 2.3
    bring_and_type
    tail -n +$((from + 1)) "$log" | grep -a "\[window\]" | cut -d' ' -f2-
    ;;
  quit)
    kill "$(pid)"
    ;;
  *)
    echo "usage: sh tools/report-keys-check.sh start [app binary] | find | type <x> <y> <letters|kana|paste> | quit" >&2
    exit 2
    ;;
esac
