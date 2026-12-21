#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
fonts=$HOME/.local/share/fonts
export HOME=$(mktemp -d /tmp/pad-test.XXXXXX)
echo "$HOME"
export XDG_STATE_HOME=$HOME/.local/state
export XDG_CONFIG_HOME=$HOME/.config XDG_DATA_HOME=$HOME/.local/share XDG_CACHE_HOME=$HOME/.cache XDG_RUNTIME_DIR=$HOME/run GSETTINGS_BACKEND=keyfile
unset WAYLAND_DISPLAY DISPLAY DBUS_SESSION_BUS_ADDRESS XDG_SESSION_ID IBUS_ADDRESS
export XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=GNOME GIO_USE_VFS=local
dest=$XDG_DATA_HOME/gnome-shell/extensions/padkeys@local.jack
mkdir -p "$dest" "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME/fcitx5"
chmod 700 "$XDG_RUNTIME_DIR"
mkdir -p "$XDG_DATA_HOME/fonts"
for face in PingFang-SC SF-Pro; do
    if test -d "$fonts/$face"; then ln -s "$fonts/$face" "$XDG_DATA_HOME/fonts/$face"; fi
done
cat > "$XDG_CONFIG_HOME/fcitx5/profile" <<'PROFILE'
[Groups/0]
Name=Default
Default Layout=default
DefaultIM=wowtype
[Groups/0/Items/0]
Name=wowtype
Layout=
[GroupOrder]
0=Default
PROFILE
cp extension/* "$dest/"
if [[ -n "${1:-}" ]]; then
    cp "$1" "$dest/wx.idx"
    cp "${1%.*}.pages" "$dest/wx.pages"
else
    python3 build.py "$dest/wx.idx"
fi
if [[ ${SEED_HISTORY:-0} == 1 ]]; then
    node tests/seed.mjs "$XDG_STATE_HOME"
fi
if [[ ${MEMORY:-0} == 1 ]]; then
    export IDLE=1
    sed -i '/^    enable() {/a\        if (!this.testing) { this.testing = true; memoryTest(this).catch(console.error); return; }' "$dest/extension.js"
    cat tests/memory.js >> "$dest/extension.js"
    if [[ -n ${RUST_PROBE:-} ]]; then
        test -x "$RUST_PROBE"
        cat tests/rust/worker.js >> "$dest/extension.js"
    fi
else
    sed -i '/this.watchFocus();/a\        runTest(this).catch(console.error);' "$dest/extension.js"
    if [[ ${IDLE:-0} == 1 ]]; then
        if [[ ${PERF:-0} == 1 ]]; then
            cat tests/perf.js >> "$dest/extension.js"
        else
            cat tests/idle.js >> "$dest/extension.js"
        fi
    else
        mkdir "$HOME/input"
        sed -i "s|'/dev/input'|GLib.get_home_dir() + '/input'|" "$dest/extension.js"
        cat tests/runner.js >> "$dest/extension.js"
    fi
fi
gsettings set org.gnome.shell enabled-extensions "['kimpanel@kde.org','padkeys@local.jack']"
gsettings set org.gnome.desktop.input-sources sources "[('xkb', 'us')]"
gsettings set org.gnome.desktop.a11y.applications screen-keyboard-enabled "${NATIVE:-false}"
gsettings set org.gnome.desktop.interface enable-animations "${ANIMATIONS:-false}"
gsettings set org.gnome.desktop.interface color-scheme "${SCHEME:-default}"
gsettings set org.gnome.desktop.background picture-uri "file:///usr/share/backgrounds/warty-final-ubuntu.png"
gsettings set org.gnome.desktop.session idle-delay 0
dbus-run-session -- bash -c '
fcitx5 -D -k >"$HOME/fcitx.log" 2>&1 &
sleep 0.6
export IBUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS"
gnome-shell --wayland --no-x11 --headless --virtual-monitor "${SIZE:-1280x850}" --wayland-display wayland-0 > "$HOME/shell.log" 2>&1 &
shell=$!
if [[ ${IDLE:-0} != 1 ]]; then
    sleep 2
    WAYLAND_DISPLAY=wayland-0 GDK_BACKEND=wayland GTK_IM_MODULE=${MODULE:-wayland} python3 tests/entry.py > "$HOME/client.log" 2>&1 &
    client=$!
fi
# Natural memory runs also wait for ordinary typing and post-hide samples.
timeout=64
if [[ ${MEMORY_NATURAL:-0} == 1 || ${T9_CHECK:-0} == 1 ]]; then timeout=132; fi
for ((i=0; i<timeout; i++)); do
  if test -f "$HOME/done"; then break; fi
  sleep 0.5
done
kill ${client:+"$client"} "$shell" 2>/dev/null || true
' > "$HOME/bus.log" 2>&1
grep -E 'PKTEST|JS ERROR|padkeys@local.jack' "$HOME/shell.log" | head -35
if [[ ${MEMORY:-0} == 1 ]]; then
    test -f "$HOME/done"
    exit $?
fi
if [[ ${IDLE:-0} == 1 ]]; then
    marker=idle
    if [[ ${PERF:-0} == 1 ]]; then marker=perf; fi
    grep -q "PKTEST $marker" "$HOME/shell.log" && test -f "$HOME/done"
    exit $?
fi
grep -E '^(ENTRY|CTRL)' "$HOME/client.log"
test -f "$HOME/done"
grep -q 'PKTEST language-roundtrip true' "$HOME/shell.log"
if grep -q 'PKTEST orientation dual true' "$HOME/shell.log"; then
    grep -q '^ENTRY 你好6$' "$HOME/client.log"
    if [[ ${MODULE:-wayland} == ibus ]]; then
        grep -q '^ENTRY 你好678$' "$HOME/client.log"
    fi
    if [[ ${T9_CHECK:-0} == 1 ]]; then
        grep -q '^ENTRY 你好中国谢谢这些这些。$' "$HOME/client.log"
    fi
else
    grep -q 'PKTEST orientation portrait true' "$HOME/shell.log"
fi
if [[ ${T9_CHECK:-0} == 1 ]]; then
    grep -q 'PKTEST t9-pins true' "$HOME/shell.log"
    if [[ ${MODULE:-wayland} == ibus ]]; then
        grep -q 'PKTEST type-ahead true' "$HOME/shell.log"
    fi
    grep -q 'PKTEST swipe true' "$HOME/shell.log"
    grep -q 'PKTEST rotation true' "$HOME/shell.log"
    grep -q 'PKTEST mobile true' "$HOME/shell.log"
    grep -q '^ENTRY 你好中国谢谢这些这些米好$' "$HOME/client.log"
    grep -q 'PKTEST learned true' "$HOME/shell.log"
    grep -q '^ENTRY 你好中国谢谢这些这些Ab$' "$HOME/client.log"
    test "$(stat -c %a "$XDG_STATE_HOME/padkeys/nine-9.json")" = 600
else
    grep -q '^ENTRY 你好中国Ab$' "$HOME/client.log"
fi
grep -q '^ENTRY x$' "$HOME/client.log"
grep -q '^ENTRY xb$' "$HOME/client.log"
grep -q '^ENTRY y$' "$HOME/client.log"
awk '
    /^CTRL Control_R/ && ++r <= 2 {
        if ($4 != 105) exit 1
        if (r == 1 && $3 == "down") start = $5
        if (r == 2 && $3 == "up" && start && $5 - start >= 1200000) held = 1
    }
    /^CTRL Control_L down 37 / { left = 1 }
    END { if (!held || !left) exit 1 }
' "$HOME/client.log"
for status in 'native-restored true' 'glass true' 'lazy true' 'paged true' 'unloaded true' 'hidden-free true' 'focus-release true' 'right-held true' 'right-released true' 'left-held true' 'cleared true' 'plugged false' 'removed true' 'manual-hide false' 'manual-show true'; do
    grep -q "PKTEST $status" "$HOME/shell.log"
done
echo "PASS · 触摸、上屏、热插拔、显示与隐藏"
