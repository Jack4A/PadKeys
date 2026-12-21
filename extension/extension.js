import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {Keyboard} from 'resource:///org/gnome/shell/ui/keyboard.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {FocusListener} from './focus.js';
import {canLearn} from './learning.js';
import {encode, hasKeyboard} from './core.js';
import {openDictionary, WordHistory} from './dictionary.js';
import {groups, layouts, names, nineGeometry, shifted, sidePages} from './layouts.js';

const mods = {Ctrl: Clutter.KEY_Control_L, Ctrl_R: Clutter.KEY_Control_R, Alt: Clutter.KEY_Alt_L,
    Shift: Clutter.KEY_Shift_L, Super: Clutter.KEY_Super_L};
const tabs = {abc: '26 键拼音', nine: '九键拼音', full: '全键盘'};
// Match the grid column count so Clutter distributes spare pixels to the
// same columns on both layouts. The language key stays under the finger.
const columns = (layout, units) => Math.round(units * (layout === 'nine' ? 20 : 10));
const P = Clutter.InputContentPurpose;
const editKeys = {'行首': 'Home', '←': 'Left', '→': 'Right', '行尾': 'End', '退格': 'BackSpace', '删除': 'Delete'};
const soundKeys = [',', '.', '?'];
const repeatable = ['BackSpace', 'Left', 'Right', 'Up', 'Down', 'Delete'];
const later = (ms, fn) => GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, ms, fn);
const cancel = id => { if (id) GLib.Source.remove(id); return 0; };
const read = file => new TextDecoder().decode(GLib.file_get_contents(file)[1]);
const panel = () => Main.panel.statusArea.kimpanel?.kimpanel;
function toggle(actor, name, enabled) {
    if (enabled)
        actor.add_style_class_name(name);
    else
        actor.remove_style_class_name(name);
}

export default class PadKeys extends Extension {
    enable() {
        this.active = true;
        this.settings = Main.keyboard._a11yApplicationsSettings;
        this.saved = this.settings.get_boolean;
        // Keep the native controller alive across touch/mouse changes. This
        // overrides only the manager's local read, without writing to dconf.
        this.settings.get_boolean = key => key === 'screen-keyboard-enabled' ||
            this.saved.call(this.settings, key);
        // GNOME 50 builds all native key layers synchronously in the
        // constructor. Keep the controller, but skip those invisible layers.
        // Leave any keyboard that was already in use intact.
        const create = !Main.keyboard.keyboardActor;
        const updateKeys = Keyboard.prototype._updateKeys;
        try {
            if (create)
                Keyboard.prototype._updateKeys = () => {};
            Main.keyboard._syncEnabled();
            this.kb = Main.keyboard.keyboardActor;
        } catch (error) {
            delete this.settings.get_boolean;
            throw error;
        } finally {
            if (create)
                Keyboard.prototype._updateKeys = updateKeys;
        }
        this.device = this.kb._keyboardController;
        this.store = GLib.build_filenamev([GLib.get_user_config_dir(), 'padkeys-layout']);
        this.layout = 'abc';
        try {
            const layout = read(this.store).trim();
            if (Object.hasOwn(tabs, layout))
                this.layout = layout;
        } catch { /* first use */ }
        this.nineLeft = false;
        try { this.nineLeft = read(this.store + '-side').trim() === 'left'; } catch { /* default right */ }
        this.sidePage = '符号';
        this.mode = 'zh';
        this.keys = new Set();
        this.held = new Map();
        this.keyCounts = new Map();
        this.switching = false;
        this.lastPanel = null;
        this.reset();
        this.external = this.secret = false;
        this.hardware = this.detect();
        this.forced = false;
        this.nativeFocus = Main.inputMethod.currentFocus;
        this.kb._aspectContainer.hide();
        this.kb._suggestions.hide();
        this.kb.add_style_class_name('padkeys');
        this.appearance = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const theme = () => {
            toggle(this.kb, 'pk-dark', this.appearance.get_string('color-scheme') === 'prefer-dark');
        };
        this.appearance.connectObject('changed::color-scheme', theme, this);
        theme();
        this.body = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL,
            x_expand: true, y_expand: true, style_class: 'pk-body'});
        this.kb.add_child(this.body);

        const kb = this.kb;
        this.original = {};
        const patch = (key, fn) => {
            this.original[key] = kb[key];
            kb[key] = fn;
        };
        // Group and purpose changes can otherwise recreate the hidden
        // layers. Hints assume a native page exists.
        if (create) {
            patch('_updateKeys', () => {});
            patch('_updateLevelFromHints', () => {});
        }
        patch('open', immediate => {
            if (this.hardware && !this.forced)
                return;
            this.original.open.call(kb, immediate);
        });
        patch('gestureProgress', delta => {
            if (!this.hardware)
                this.original.gestureProgress.call(kb, delta);
        });
        patch('gestureActivate', () => {
            if (!this.hardware)
                this.original.gestureActivate.call(kb);
        });
        // Shell normally closes the keyboard on window movement. Changing
        // the reserved height also moves windows. Ignore only the resulting
        // position notifications, never an actual window-grabbed event.
        const tracker = kb._focusTracker;
        const emit = tracker.emit;
        this.resizingUntil = 0;
        tracker.emit = (signal, ...args) => {
            if (signal === 'window-moved' && kb.visible &&
                GLib.get_monotonic_time() < this.resizingUntil)
                return;
            return emit.call(tracker, signal, ...args);
        };
        patch('_relayout', () => this.size());
        patch('addSuggestion', () => {});
        patch('setSuggestionsVisible', () => {});
        patch('_animateShowComplete', () => {
            this.original._animateShowComplete.call(kb);
            if (kb.visible)
                this.reserve(true);
        });
        patch('_animateHideComplete', () => {
            this.original._animateHideComplete.call(kb);
            // With reduced motion the completion runs before visibility-changed.
            if (!kb._keyboardRequested)
                this.clearLayout();
        });
        patch('_animateHide', () => {
            this.reserve(false);
            this.original._animateHide.call(kb);
        });
        this.indicator = new PanelMenu.Button(0, '平板键盘', true);
        this.indicator.add_child(new St.Icon({icon_name: 'input-keyboard-symbolic',
            style_class: 'system-status-icon'}));
        Main.panel.addToStatusArea(this.uuid, this.indicator);
        this.bind(this.indicator, () => {
            if (kb.visible)
                this.dismiss();
            else {
                this.forced = true;
                this.show();
            }
        });
        kb.connectObject('visibility-changed', () => {
            this.glass(kb.visible);
            if (kb.visible) {
                this.draw();
                this.mirror(true);
                this.modeUpdate();
            } else {
                this.mirror(false);
                this.dropData();
                this.forced = false;
                this.reset();
            }
        }, this);
        kb._focusTracker.connectObject('focus-changed', (_tracker, focused) => {
            if (Main.inputMethod.currentFocus || global.stage.key_focus instanceof Clutter.Text)
                return;
            this.external = focused;
            if (focused && !this.hardware)
                this.show();
            else if (!focused)
                kb.close();
        }, this);
        this.device.connectObject('purpose-changed', () => {
            this.reset();
        }, this);
        global.display.connectObject('notify::focus-window', () => {
            this.reset();
            this.forced = false;
            this.external = this.secret = false;
            if (kb.visible && !Main.inputMethod.currentFocus)
                kb.close();
        }, this);
        Main.layoutManager.connectObject('monitors-changed', () => {
            this.size();
            if (kb.visible)
                this.toolbar();
        }, this);
        this.size();
        if (this.hardware)
            kb.close(true);
        else if (this.nativeFocus || global.stage.key_focus instanceof Clutter.Text)
            this.show();
        if (kb.visible) {
            if (!this.bar) this.draw();
            this.reserve(true);
            this.glass(true);
            this.mirror(true);
        }
        this.watchDevices();
        this.watchPanel();
        this.watchFocus();
    }

    glass(visible) {
        const kb = this.kb;
        // Avoid a second blur pass on systems already running Blur My Shell.
        const need = visible && !kb.has_style_class_name('bms-keyboard-surface');
        if (need && !this.blur) {
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
            this.blur = new Shell.BlurEffect({mode: Shell.BlurMode.BACKGROUND,
                radius: 32 * scale, brightness: 1});
            kb.add_effect_with_name('padkeys-glass', this.blur);
        } else if (!need && this.blur) {
            kb.remove_effect(this.blur);
            this.blur = null;
        }
    }

    watchFocus() {
        const native = () => {
            const focus = Main.inputMethod.currentFocus;
            if (focus === this.nativeFocus)
                return;
            this.nativeFocus = focus;
            this.reset();
            if (focus && !this.hardware)
                this.show();
        };
        Main.inputMethod.connectObject('surrounding-text-set', native,
            'cursor-location-changed', native, 'input-panel-state', native, this);
        this.listener = new FocusListener(state => {
            if (!this.active || Main.inputMethod.currentFocus ||
                global.stage.key_focus instanceof Clutter.Text)
                return;
            this.external = state !== 'off';
            this.secret = state === 'private';
            if (!this.external) {
                this.reset();
                if (!this.forced)
                    this.kb.close();
            } else if (global.display.focus_window && !this.hardware) {
                this.reset();
                this.show();
            }
        });
    }

    watchDevices() {
        // A keyd grab may hide physical devices from Clutter. Listen for
        // Linux event nodes themselves, then coalesce a dock's device burst.
        const changed = () => this.scheduleScan();
        try {
            this.monitor = Gio.File.new_for_path('/dev/input')
                .monitor_directory(Gio.FileMonitorFlags.NONE, null);
            this.monitor.connectObject('changed', (_monitor, file, _other, event) => {
                if (/^event[0-9]+$/.test(file.get_basename()) &&
                    [Gio.FileMonitorEvent.CREATED, Gio.FileMonitorEvent.DELETED].includes(event))
                    changed();
            }, this);
        } catch {
            this.seat = global.stage.context.get_backend().get_default_seat();
            this.seat.connectObject('device-added', changed, 'device-removed', changed, this);
        }
        this.scheduleScan();
    }

    scheduleScan() {
        this.scanTimer = cancel(this.scanTimer);
        this.scanTimer = later(160, () => {
            this.scanTimer = 0;
            const hw = this.detect();
            if (hw === this.hardware)
                return;
            this.hardware = hw;
            this.forced = false;
            if (hw)
                this.dismiss();
            else if (this.external || Main.inputMethod.currentFocus ||
                global.stage.key_focus instanceof Clutter.Text)
                this.show();
        });
    }

    watchPanel() {
        // Recheck the mode on actual input-method changes, not on a clock.
        this.panelSignal = Gio.DBus.session.signal_subscribe('org.kde.kimpanel.inputmethod',
            'org.kde.kimpanel.inputmethod', null, '/kimpanel', null, Gio.DBusSignalFlags.NONE,
            (_bus, _sender, _path, _iface, name) => {
                if (!this.kb.visible || this.panelIdle ||
                    !['Enable', 'UpdateProperty', 'RegisterProperties'].includes(name))
                    return;
                this.panelIdle = GLib.idle_add_once(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    this.panelIdle = 0;
                    if (this.kb.visible) {
                        this.mirror(true);
                        this.modeUpdate();
                    }
                });
            });
    }

    refreshToolbar() {
        if (this.toolbarIdle || !this.kb.visible)
            return;
        this.toolbarIdle = GLib.idle_add_once(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.toolbarIdle = 0;
            if (this.kb.visible && this.bar)
                this.toolbar();
        });
    }

    // Mirror Kimpanel candidates in the keyboard. Restore the system popup
    // whenever the virtual keyboard goes away or Kimpanel is reloaded.
    mirror(on) {
        const next = on ? panel()?.inputpanel : null;
        if (this.lastPanel === next)
            return;
        const old = this.lastPanel;
        this.lastPanel = next;
        if (old) {
            delete old.show;
            delete old.hide;
            if (old.panel && old.visible)
                old.show();
        }
        if (next) {
            const show = next.show;
            const hide = next.hide;
            next.hide = () => {
                hide.call(next);
                this.refreshToolbar();
            };
            next.show = () => {
                const im = next.kimpanel;
                if (im?.showLookupTable && !im.showAux && !im.showPreedit && !this.privateField)
                    next.hide();
                else
                    show.call(next);
                this.refreshToolbar();
            };
            if (next.visible)
                next.show();
        }
    }

    loadData() {
        if (this.decoder)
            return;
        const {decoder, stream} = openDictionary(this.dir);
        this.indexStream = stream;
        this.decoder = decoder;
    }

    dropData() {
        this.pendingDigits = '';
        this.pendingLiteral = null;
        this.history?.close();
        this.decoder = null;
        this.indexStream?.close(null);
        this.indexStream = null;
    }

    detect() {
        try {
            return hasKeyboard(read('/proc/bus/input/devices'));
        } catch {
            return this.hardware ?? false;
        }
    }

    show() {
        Main.layoutManager.keyboardIndex = Main.layoutManager.focusIndex;
        this.kb.open(true);
    }

    dismiss() {
        this.forced = false;
        this.kb.close(true);
    }

    reserve(on) {
        if (Boolean(this.reserved) === on)
            return;
        Main.layoutManager.untrackChrome(this.kb);
        Main.layoutManager.trackChrome(this.kb, {affectsStruts: on});
        this.reserved = on;
        if (on)
            this.resizingUntil = GLib.get_monotonic_time() + 450000;
    }

    size() {
        const m = Main.layoutManager.keyboardMonitor;
        if (!m)
            return;
        const full = this.layout === 'full';
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const w = m.width / scale;
        const h = m.height / scale;
        const ratio = (w > h ? .385 : .295) + (full ? .075 : 0);
        const height = Math.round(Math.min(h * .51,
            Math.max(full ? 342 : 280, Math.min(h * ratio, full ? 540 : 456))) * scale);
        if (this.kb.visible && this.kb.height !== height)
            this.resizingUntil = GLib.get_monotonic_time() + 450000;
        this.kb.set_size(m.width, height);
        if (this.kb.visible && this.kb._keyboardHeightNotifyId)
            this.kb.translation_y = -height;
        toggle(this.body, 'pk-compact', w < 970 || h < 720);
        this.width = w;
        if (this.bar)
            this.bar.height = Math.round(Math.min(48, height / scale / 7) * scale);
        if (this.spell) {
            this.spell.height = Math.round(Math.min(41, height / scale / 8) * scale);
            this.arrangeNine(w, h, scale);
        }
    }

    get numeric() {
        return [P.PHONE, P.NUMBER, P.DIGITS, P.PIN].includes(Main.inputMethod.content_purpose);
    }

    get privateField() {
        const hints = Clutter.InputContentHintFlags;
        return (this.secret && !Main.inputMethod.currentFocus) || [P.PASSWORD, P.PIN].includes(Main.inputMethod.content_purpose) ||
            Boolean(Main.inputMethod.content_hints & (hints.HIDDEN_TEXT | hints.SENSITIVE_DATA));
    }

    modeUpdate(set = null) {
        if (this.switching && !set)
            return;
        const ticket = this.ticket = (this.ticket ?? 0) + 1;
        this.switching = Boolean(set);
        Gio.DBus.session.call('org.wowtype.Input', '/org/wowtype/Input', 'org.wowtype.Input1',
            set ? 'SetMode' : 'Mode', set ? new GLib.Variant('(s)', [set]) : null,
            null, Gio.DBusCallFlags.NO_AUTO_START, 1000, null, (bus, res) => {
                let mode = 'en';
                try {
                    [mode] = bus.call_finish(res).deepUnpack();
                } catch {
                    if (this.active && set)
                        Main.notify('平板键盘', '未连接到 WowType，请检查 Fcitx 5。');
                }
                if (!this.active || ticket !== this.ticket)
                    return;
                this.switching = false;
                if (this.mode !== mode) {
                    this.mode = mode;
                    this.reset();
                }
            });
    }

    reset() {
        this.history?.reset();
        this.releaseAll();
        this.stopRepeat();
        this.clearCode();
        this.keys.clear();
        this.caps = false;
        this.page = null;
        this.barState = null;
        if (this.body && this.kb.visible)
            this.draw();
    }

    cancelMenu() {
        this.menuTimer = cancel(this.menuTimer);
        this.menuActor = this.menuChoice = null;
    }

    clearCode() {
        this.cancelMenu();
        this.segments = [];
        this.single = false;
        this.code = '';
        this.pins = [];
        this.pinLengths = [];
        this.breaks = [];
        this.choices = [];
        this.sounds = [];
        this.committing = false;
        this.pendingDigits = '';
        this.pendingLiteral = null;
        this.spellPage = 0;
    }

    stopRepeat() {
        this.repeat = cancel(this.repeat);
    }

    // A shortcut and a finger may both own the same modifier. Only the
    // final release should lift it on the Mutter virtual keyboard.
    keyDown(value) {
        const count = this.keyCounts.get(value) ?? 0;
        if (!count)
            this.device.keyvalPress(value);
        this.keyCounts.set(value, count + 1);
    }

    keyUp(value) {
        const count = this.keyCounts.get(value);
        if (count > 1) {
            this.keyCounts.set(value, count - 1);
        } else if (count === 1) {
            this.keyCounts.delete(value);
            this.device.keyvalRelease(value);
        }
    }

    hold(id) {
        if (this.held.has(id) || this.switching)
            return;
        this.closePicker();
        const control = id === 'Ctrl' || id === 'Ctrl_R';
        const left = this.held.get('Ctrl');
        if (left)
            left.used = true;
        const values = control ? [mods[id]] : this.chord(id, this.consumeModifiers(id));
        this.held.set(id, {values, start: GLib.get_monotonic_time(), used: this.held.size > 0});
        for (const value of values)
            this.keyDown(value);
        this.labels();
    }

    lift(id, completed) {
        const held = this.held.get(id);
        if (!held)
            return;
        this.held.delete(id);
        for (const value of held.values.reverse())
            this.keyUp(value);
        // Only the left key offers one-shot shortcuts. Control_R is a
        // dedicated physical-style key, including short taps for WowType.
        if (completed && id === 'Ctrl' && !held.used &&
            GLib.get_monotonic_time() - held.start < 350000)
            this.press('Ctrl');
        else if (completed)
            this.labels();
    }

    releaseAll() {
        for (const id of [...this.held.keys()].reverse())
            this.lift(id, false);
    }

    // Accept touch events directly, so a tap never takes keyboard focus.
    bind(actor, fn, repeat = false, holdId = null) {
        let down = false;
        let target;
        let slot = null;
        let held = false;
        let anchor = null;
        let swiping = false;
        const press = (finger = null) => {
            if (down)
                return Clutter.EVENT_STOP;
            target = actor._pkChoice ?? actor._pkAction;
            slot = finger;
            down = true;
            actor.add_style_pseudo_class('active');
            held = false;
            swiping = false;
            if (actor._pkChoice && !this.single && !this.segments.length &&
                canLearn(this.code || target.code, target)) {
                this.menuTimer = cancel(this.menuTimer);
                this.menuActor = actor;
                this.menuTimer = later(480, () => {
                    this.menuTimer = 0;
                    this.menuActor = null;
                    if (actor._pkChoice !== target || !actor.visible || !this.chinese || this.committing)
                        return;
                    held = true;
                    this.menuChoice = {...target, code: this.code || target.code};
                    this.toolbar();
                });
            }
            if (holdId) {
                this.hold(holdId);
            } else if (repeat) {
                this.stopRepeat();
                fn();
                this.repeat = later(420, () => {
                    this.repeat = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 72, () => {
                        fn();
                        return GLib.SOURCE_CONTINUE;
                    });
                });
            }
            return Clutter.EVENT_STOP;
        };
        const release = (ok, finger = null) => {
            if (!down || slot !== finger)
                return Clutter.EVENT_STOP;
            if (repeat)
                this.stopRepeat();
            anchor = null;
            if (this.menuActor === actor)
                this.cancelMenu();
            actor.remove_style_pseudo_class('active');
            actor.set_hover(false);
            down = false;
            const unchanged = target === (actor._pkChoice ?? actor._pkAction);
            target = null;
            if (holdId) {
                this.lift(holdId, ok);
                if (!ok)
                    toggle(actor, 'pk-on', this.keys.has(holdId));
            } else if (ok && !held && !swiping && !repeat && unchanged && actor.visible) {
                fn();
            }
            return Clutter.EVENT_STOP;
        };
        actor.connect('button-press-event', () => press());
        actor.connect('button-release-event', () => release(true));
        actor.connect('leave-event', (_a, event) => {
            // Touch can stray just beyond a candidate before lift-off.
            // Track its original sequence and cancel only a deliberate slide.
            if (slot === null || !actor._pkChoice)
                release(false, event.get_event_sequence()?.get_slot() ?? null);
            return Clutter.EVENT_PROPAGATE;
        });
        actor.connect('touch-event', (_a, event) => {
            const finger = event.get_event_sequence().get_slot();
            switch (event.type()) {
            case Clutter.EventType.TOUCH_BEGIN:
                if (!down && actor._pkChoice)
                    anchor = event.get_coords();
                return press(finger);
            case Clutter.EventType.TOUCH_CANCEL: return release(false, finger);
            case Clutter.EventType.TOUCH_UPDATE:
                if (down && finger === slot && anchor && !held) {
                    if (actor._pkChoice !== target)
                        return release(false, finger);
                    const [x, y] = event.get_coords();
                    const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
                    const dx = (x - anchor[0]) / scale;
                    const dy = (y - anchor[1]) / scale;
                    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 2) {
                        release(false, finger);
                        this.turnPage(dx < 0 ? 1 : -1);
                        return Clutter.EVENT_STOP;
                    }
                    const top = actor.get_transformed_position()[1];
                    if (y < top - 10 * scale || y > top + actor.height + 10 * scale)
                        return release(false, finger);
                    if (Math.abs(dx) > 22) {
                        // Continue tracking a possible swipe but suppress
                        // the tap and the long-press menu.
                        if (this.menuActor === actor)
                            this.cancelMenu();
                        actor.remove_style_pseudo_class('active');
                        swiping = true;
                    }
                }
                return Clutter.EVENT_STOP;
            case Clutter.EventType.TOUCH_END: return release(true, finger);
            }
            return Clutter.EVENT_STOP;
        });
    }

    button(label, style, fn, expand = true, repeat = false, holdId = null) {
        const button = new St.Button({label, style_class: style, can_focus: false,
            reactive: true, x_expand: expand, y_expand: true,
            x_align: Clutter.ActorAlign.FILL, y_align: Clutter.ActorAlign.FILL});
        this.bind(button, fn, repeat, holdId);
        return button;
    }

    clearLayout() {
        this.cancelMenu();
        this.body.destroy_all_children();
        this.panes = this.keypad = this.side = this.spellRow = null;
        this.wordSlots = this.spellSlots = this.editTools = this.pageButtons = null;
        this.drawnLayout = this.words = this.barState = null;
        this.bar = this.spell = this.buttons = this.picker = null;
    }

    draw() {
        this.releaseAll();
        this.stopRepeat();
        this.closePicker();
        // Keep the saved Chinese layout separate from the visible English keys.
        const layout = this.page ?? (this.numeric ? 'symbols' :
            !this.chinese && this.layout === 'nine' ? 'abc' : this.layout);
        if (layout !== 'nine' || !this.chinese)
            this.dropData();
        if (layout === this.drawnLayout) {
            this.labels();
            this.toolbar();
            return;
        }
        this.clearLayout();
        this.drawnLayout = layout;
        this.bar = new St.BoxLayout({style_class: 'pk-bar', y_expand: false});
        this.body.add_child(this.bar);
        if (layout === 'nine') {
            this.spell = new St.BoxLayout({style_class: 'pk-bar pk-spell', y_expand: false});
            this.body.add_child(this.spell);
        }
        const grid = new Clutter.GridLayout({column_homogeneous: true, row_homogeneous: true});
        const holder = new St.Widget({layout_manager: grid, x_expand: true, y_expand: true});
        if (layout === 'nine') {
            this.panes = new St.BoxLayout({x_expand: true, y_expand: true});
            this.body.add_child(this.panes);
            this.keypad = holder;
            this.panes.add_child(holder);
            this.spellRow = this.spell;
        } else {
            this.body.add_child(holder);
        }
        this.buttons = new Map();
        layouts[layout].forEach((row, y) => {
            let x = 0;
            for (const item of row) {
                const [id, units] = Array.isArray(item) ? item : [item, 1];
                const span = columns(layout, units);
                if (id) {
                    const t9 = /^t[2-9]$/.test(id);
                    let style = 'pk-key';
                    if (layout === 'full') style += ' pk-full';
                    if (t9) style += ' pk-nine';
                    else if (id === 'Return') style += ' pk-enter';
                    else if (id === 'space') style += ' pk-wide';
                    else if (id.length > 1) style += ' pk-fn';
                    if (['Shift', 'BackSpace'].includes(id)) style += ' pk-glyph';
                    const physical = layout === 'full' &&
                        !['Shift', 'Super', 'Alt', 'Caps', 'lang', 'globe'].includes(id);
                    const button = this.button('', style, () => this.press(id), true,
                        !physical && repeatable.includes(id), physical ? id : null);
                    this.buttons.set(id, button);
                    grid.attach(button, x, y, span, 1);
                }
                x += span;
            }
        });
        this.size();
        this.labels();
        this.toolbar();
    }

    // Resize only the two containers. Rotation and swapping hands leave
    // the main actors, ongoing composition, decoder and history intact.
    arrangeNine(width, height, scale) {
        const geometry = nineGeometry(width, height);
        const changed = Boolean(geometry) !== Boolean(this.side);
        if (changed) {
            this.stopRepeat();
            this.closePicker();
            this.cancelMenu();
            this.spell.destroy_all_children();
            this.spellSlots = [];
            this.spellPage = 0;
            this.barState = null;
            if (geometry) {
                this.buildSide();
            } else {
                this.side.grid.destroy();
                this.side.gap.destroy();
                this.side = null;
                this.spellRow = this.spell;
                this.keypad.x_expand = true;
                this.keypad.width = -1;
            }
        }
        if (geometry) {
            this.keypad.width = geometry.main * scale;
            this.side.grid.width = geometry.side * scale;
            toggle(this.panes, 'pk-narrow', width < 1050);
        } else if (changed) {
            toggle(this.panes, 'pk-narrow', false);
        }
        if (changed && this.editTools)
            this.refreshToolbar();
    }

    buildSide() {
        const layout = new Clutter.GridLayout({column_homogeneous: true, row_homogeneous: true});
        const grid = new St.Widget({layout_manager: layout, y_expand: true});
        const gap = new St.Widget({x_expand: true});
        this.keypad.x_expand = false;
        this.panes.add_child(gap);
        this.panes.add_child(grid);
        const tabs = new St.BoxLayout({style_class: 'pk-group'});
        const flip = this.button('换边', 'pk-tool', () => {
            this.nineLeft = !this.nineLeft;
            this.placeSide();
            try {
                GLib.file_set_contents(this.store + '-side', this.nineLeft ? 'left' : 'right');
            } catch { console.warn('PadKeys: 无法保存九键位置'); }
        }, false);
        this.spellRow = new St.BoxLayout({x_expand: true, style_class: 'pk-bar pk-side-spell'});
        this.spell.add_child(tabs);
        this.spell.add_child(this.spellRow);
        this.spell.add_child(flip);
        const keys = [];
        for (let i = 0; i < 16; i++) {
            const button = this.button('', 'pk-key', () => button._pkAction());
            keys.push(button);
            layout.attach(button, i % 4, Math.floor(i / 4), 1, 1);
        }
        for (const title of Object.keys(sidePages)) {
            tabs.add_child(this.button(title, 'pk-tool pk-tab', () => this.selectSidePage(title), false));
        }
        // Child buttons expand within their cells, not into the gap.
        grid.x_expand = false;
        this.side = {grid, gap, tabs, flip, keys};
        this.placeSide();
        this.selectSidePage(this.sidePage);
    }

    placeSide() {
        this.stopRepeat();
        const {grid, gap, tabs} = this.side;
        this.panes.set_child_at_index(grid, this.nineLeft ? 2 : 0);
        this.panes.set_child_at_index(gap, 1);
        this.spell.set_child_at_index(tabs, this.nineLeft ? 2 : 0);
    }

    selectSidePage(title) {
        this.closePicker();
        this.sidePage = title;
        for (const button of this.side.tabs.get_children())
            toggle(button, 'pk-on', button.label === title);
        this.side.keys.forEach((button, i) => {
            const label = sidePages[title][i];
            button.label = label;
            toggle(button, 'pk-fn', title === '编辑' && i < 8);
            button._pkAction = () => this.pressSide(label);
        });
    }

    pressSide(label) {
        if (!this.side || !this.chinese || this.switching)
            return;
        const editing = label in editKeys || label === '撤销' || label === '全选';
        if (this.committing) {
            // Only coalesce literal keys from the same pad while its
            // previous AT-SPI insert is finishing. Never replay edits.
            const queue = this.pendingLiteral;
            if (!editing && queue?.page === this.sidePage && queue.text.length < 32)
                queue.text += label;
            return;
        }
        this.closePicker();
        if (editing) {
            this.history?.reset();
            if (label in editKeys)
                this.send(editKeys[label]);
            else
                this.combo(label === '撤销' ? 'z' : 'a');
            if (!this.code && this.choices.length) {
                this.clearCode();
                this.toolbar();
            }
            return;
        }
        // Punctuation completes a word. The numeric page is independent:
        // literal digits must never select a reading or replace pinyin.
        if (this.code && this.sidePage !== '数字' && !this.single)
            this.commitChoice(0, label);
        else
            this.insertLiteral(label);
    }

    labels() {
        const shift = this.keys.has('Shift');
        for (const [id, button] of this.buttons) {
            let label = names[id] ?? id;
            if (id === 'globe') {
                if (!(button.get_child() instanceof St.Icon)) {
                    const gicon = new Gio.FileIcon({file: this.dir.get_child('globe-symbolic.svg')});
                    button.set_child(new St.Icon({gicon, icon_size: this.layout === 'full' ? 18 : 23}));
                    button.accessible_name = label;
                }
                continue;
            }
            if (/^[a-z]$/.test(id))
                label = shift !== this.caps ? id.toUpperCase() : id;
            else if (shift && shifted[id])
                label = shifted[id];
            else if (/^t[2-9]$/.test(id))
                label = id[1] + '   ' + groups[Number(id[1])].toUpperCase();
            else if (id === 'lang')
                label = this.chinese ? 'ABC' : '中文';
            else if (id === 'space')
                label = this.layout === 'full' ? '空格' : this.chinese ? '拼音' : '空格';
            else if (this.chinese && !this.page && this.layout !== 'full')
                label = button._pkSound ?? ({',': '，', '.': '。', '?': '？'})[id] ?? label;
            const icon = {Shift: 'shift', BackSpace: 'delete'}[id];
            if (icon) {
                if (!(button.get_child() instanceof St.Icon)) {
                    button.set_child(new St.Icon({icon_name: 'osk-' + icon + '-symbolic',
                        icon_size: this.layout === 'full' ? 18 : 23}));
                    button.accessible_name = id;
                }
            } else if (button.label !== label) {
                button.label = label;
            }
            toggle(button, 'pk-on', this.keys.has(id) || this.held.has(id) || (id === 'Caps' && this.caps));
        }
    }

    get chinese() {
        return this.mode !== 'en' && !this.privateField && !this.numeric;
    }

    // Keep edit controls and the hide key across candidate updates.
    buildBar() {
        const spacer = new St.Widget({x_expand: true});
        const edits = new St.BoxLayout({style_class: 'pk-group'});
        // Keep navigation controls out of the word pool. Their size,
        // style and actions stay constant as the candidate count changes.
        this.pageButtons = [-1, 1].map(step => {
            const button = this.button(step < 0 ? '‹' : '›', 'pk-tool pk-word pk-page',
                () => this.turnPage(step), false);
            button.accessible_name = step < 0 ? '上一页候选' : '下一页候选';
            this.bar.add_child(button);
            return button;
        });
        this.bar.add_child(spacer);
        this.bar.add_child(edits);
        this.editTools = [spacer, edits];
        for (const [title, id] of [['全选', 'a'], ['复制', 'c'], ['粘贴', 'v'], ['撤销', 'z']]) {
            if (this.width < 700 && (id === 'a' || id === 'z'))
                continue;
            edits.add_child(this.button(title, 'pk-tool', () => this.combo(id), false));
        }
        if (this.width >= 760) {
            const arrows = new St.BoxLayout({style_class: 'pk-group'});
            this.bar.add_child(arrows);
            this.editTools.push(arrows);
            for (const id of ['Left', 'Right'])
                arrows.add_child(this.button(names[id], 'pk-tool pk-word', () => this.press(id), false));
        }
        const hide = this.button('', 'pk-tool pk-hide', () => this.dismiss(), false);
        hide.set_child(new St.Icon({icon_name: 'go-down-symbolic', icon_size: 18}));
        hide.accessible_name = '收起键盘';
        this.bar.add_child(hide);
    }

    // Reuse only the visible page's slots. A slot never owns a stale
    // selection callback or label once it is hidden.
    syncTools(row, slots, items) {
        for (let i = 0; i < items.length; i++) {
            const [label, style, action, expand, choice] = items[i];
            let button = slots[i];
            if (!button) {
                button = this.button(label, 'pk-tool ' + style, () => button._pkAction?.(), expand);
                slots.push(button);
                row.insert_child_at_index(button, i);
            } else {
                if (button._pkLabel !== label)
                    button.label = label;
                if (button._pkStyle !== style)
                    button.style_class = 'pk-tool ' + style;
                if (button._pkExpand !== expand)
                    button.x_expand = expand;
                if (!button._pkAction)
                    button.show();
            }
            button._pkLabel = label;
            button._pkStyle = style;
            button._pkExpand = expand;
            button._pkAction = action;
            button._pkChoice = choice;
        }
        for (let i = items.length; i < slots.length && slots[i]._pkAction; i++) {
            slots[i].hide();
            slots[i]._pkAction = slots[i]._pkChoice = null;
            slots[i]._pkLabel = slots[i].label = '';
        }
    }

    turnPage(step) {
        if (this.committing || this.privateField)
            return;
        const target = this.wordPage + step;
        if (target < 0 || target * this.pageSize >= this.words?.length) {
            if (this.words !== this.choices) {
                this.wordPage = 0;
                panel()?.emit('LookupTablePage' + (step < 0 ? 'Up' : 'Down'));
            }
            return;
        }
        this.cancelMenu();
        this.wordPage = target;
        this.barState = null;
        this.toolbar();
    }

    toolbar() {
        const im = panel();
        const local = (this.code || this.choices.length) && this.chinese && this.drawnLayout === 'nine';
        const table = local ? this.choices : im?.table;
        if (this.words !== table) {
            this.words = table;
            this.wordPage = 0;
            this.barState = null;
        }
        // Local results are replaced atomically. No need to serialize
        // up to 192 homophones or touch off-page buttons on each digit.
        const words = local ? table : !this.privateField && im?.showLookupTable ? table : [];
        const state = local ? [this.width, this.code, this.spellPage, this.wordPage, this.menuChoice?.word].join('/')
            : JSON.stringify([this.width, this.mode, words, im?.cursor]);
        if (state === this.barState)
            return;
        this.barState = state;
        toggle(this.bar, 'pk-candidates', Boolean(local && words.length));
        if (!this.editTools || this.barWidth !== this.width) {
            this.barWidth = this.width;
            this.cancelMenu();
            this.bar.destroy_all_children();
            this.spellRow?.destroy_all_children();
            this.wordSlots = [];
            this.spellSlots = [];
            this.buildBar();
        }
        const editing = words.length === 0;
        for (const control of this.editTools) {
            if (control.visible !== editing)
                control.visible = editing;
        }
        const items = [];
        if (words.length) {
            let unit = 86;
            if (local) {
                for (const item of table)
                    unit = Math.max(unit, 24 + item.word.length * 20);
            }
            const limit = Math.max(1, Math.floor((this.width - 190) / unit));
            this.pageSize = limit;
            const page = this.wordPage ?? 0;
            const start = page * limit < words.length ? page * limit : 0;
            this.wordPage = start / limit;
            for (let i = start; i < Math.min(start + limit, words.length); i++) {
                const word = local ? table[i].word : words[i];
                items.push([word, 'pk-word' + (i === (local ? 0 : Math.max(0, im.cursor)) ? ' pk-first' : ''), () => {
                    if (local)
                        this.commitChoice(i);
                    else
                        im.selectCandidate(i);
                }, true, local ? table[i] : null]);
            }
        }
        const paging = !editing && (!local || words.length > this.pageSize);
        for (const button of this.pageButtons) {
            if (button.visible !== paging)
                button.visible = paging;
        }
        this.syncTools(this.bar, this.wordSlots, items);
        if (this.spell) {
            this.updateSoundKeys();
            const spellings = [];
            this.spellingTools((label, style, action, expand = true) =>
                spellings.push([label, style, action, expand]));
            this.syncTools(this.spellRow, this.spellSlots, spellings);
        }
    }

    // Reuse the three left-hand keys. The touch binding checks the
    // action identity on release so a replaced reading cannot be selected.
    updateSoundKeys() {
        soundKeys.forEach((id, i) => {
            const button = this.buttons.get(id);
            const py = this.sounds[i];
            const label = py ?? '，。？'[i];
            if (button.label !== label)
                button.label = label;
            if (button._pkSound !== py) {
                button._pkSound = py;
                button._pkAction = py ? () => this.pinSound(py) : null;
            }
        });
    }

    pinSound(py) {
        if (!this.sounds.includes(py) || this.committing)
            return;
        const fixed = this.pins.join('').length;
        const end = fixed + py.length;
        const code = end > this.code.length ? this.code.slice(0, fixed) + encode(py) : this.code;
        if (code.length + this.segments.reduce((sum, s) => sum + s.py.length, 0) > 32)
            return;
        this.pinLengths.push(Math.min(this.code.length, end) - fixed);
        this.pins.push(py);
        this.digits(code);
    }

    unpinSound() {
        const atEnd = this.pins.join('').length === this.code.length;
        const extra = this.pins.pop().length - this.pinLengths.pop();
        this.single = false;
        this.digits(atEnd && extra ? this.code.slice(0, -extra) : this.code);
    }

    spellingTools(slot) {
        if (this.menuChoice) {
            const item = this.menuChoice;
            const pinned = this.history.open(item.code).pinned(item);
            const finish = action => {
                this.cancelMenu();
                if (action) {
                    const next = this.history.manage(item, action, !this.code);
                    if (this.code)
                        return this.digits(this.code);
                    this.choices = next;
                }
                this.toolbar();
            };
            slot(item.word, 'pk-first', () => finish(null), false);
            slot(pinned ? '取消置顶' : '置顶', '', () => finish(pinned ? 'unpin' : 'pin'));
            slot('删除记忆', '', () => finish('forget'));
            slot('取消', '', () => finish(null));
            return;
        }
        if (!this.code) {
            if (this.side)
                return;
            for (const id of ['!', ':', ';', '@', '-', '/', '(', ')'])
                slot(id, '', () => this.press(id));
            return;
        }
        if (this.segments.length)
            slot(this.segments.map(s => s.word).join('').slice(-6) + ' ↶', 'pk-first', () => this.unstage(), false);
        const digits = [...this.code].map((d, i) => d + (this.breaks.includes(i + 1) ? "'" : '')).join('');
        slot(digits.slice(-12), 'pk-code', () => {}, false);
        const reading = this.choices[0]?.py ?? '';
        if (this.pins.length)
            slot(this.pins.join('’').slice(-14) + ' ↶', 'pk-on', () => this.unpinSound(), false);
        const rest = reading.split(' ').slice(this.pins.length).join(' ');
        if (rest)
            slot(rest.length > 16 ? rest.slice(0, 15) + '…' : rest, 'pk-first',
                () => this.pinSound(rest.split(' ')[0]), false);
        if (this.single || this.pins[0]?.length < this.code.length)
            slot(this.single ? '整词' : '逐字', 'pk-on', () => {
                this.single = !this.single;
                this.digits(this.code);
            }, false);
        const reserved = this.side ? 810 : 540;
        const n = Math.max(1, Math.min(6, Math.floor((this.width - reserved) / 85)));
        const start = 3 + n * this.spellPage;
        this.sounds.slice(start, start + n).forEach(py => slot(py, '', () => this.pinSound(py)));
        if (this.sounds.length > 3 + n)
            slot('换一组', '', () => {
                this.spellPage = (this.spellPage + 1) % Math.ceil((this.sounds.length - 3) / n);
                this.toolbar();
            }, false);
    }

    unstage() {
        const segment = this.segments.pop();
        this.pins = segment.pins;
        this.pinLengths = segment.pinLengths;
        this.breaks = segment.breaks;
        this.single = true;
        this.digits(segment.code);
    }

    combo(id) {
        this.history?.reset();
        const terminal = /term|ptyxis|console|kgx|kitty|alacritty|foot|konsole/i
            .test(global.display.focus_window?.get_wm_class());
        this.send(id, terminal && ['a', 'c', 'v'].includes(id) ? ['Ctrl', 'Shift'] : ['Ctrl']);
    }

    // Physical-style keys go through Mutter. No /dev/uinput access
    // or clipboard replacement is necessary, even for XWayland clients.
    chord(id, modifiers) {
        const base = Object.keys(shifted).find(k => shifted[k] === id);
        if (base && !modifiers.includes('Shift'))
            modifiers = [...modifiers, 'Shift'];
        const sym = base ?? id;
        const value = sym.length === 1 ? sym.codePointAt(0) : Clutter['KEY_' + sym];
        return value ? [...modifiers.map(mod => mods[mod]), value] : [];
    }

    send(id, modifiers = []) {
        const values = this.chord(id, modifiers);
        for (const value of values)
            this.keyDown(value);
        for (const value of values.reverse())
            this.keyUp(value);
    }

    openPicker() {
        this.releaseAll();
        this.stopRepeat();
        const rows = layouts[this.drawnLayout];
        const grid = this.buttons.get('globe').get_parent().layout_manager;
        let width = 0;
        for (const item of rows.at(-1)) {
            const [id, units] = Array.isArray(item) ? item : [item, 1];
            this.buttons.get(id).hide();
            width += columns(this.drawnLayout, units);
        }
        // Share the last row with the normal keys. No extra height, popup
        // window or focus grab, even while a candidate is being composed.
        this.picker = new St.BoxLayout({style_class: 'pk-group pk-picker', x_expand: true, y_expand: true});
        for (const [id, title] of Object.entries(tabs)) {
            const button = this.button(title, 'pk-tool pk-tab', () => this.selectLayout(id));
            toggle(button, 'pk-on', id === this.layout);
            this.picker.add_child(button);
        }
        const close = this.button('', 'pk-tool pk-close', () => this.closePicker(), false);
        close.set_child(new St.Icon({icon_name: 'window-close-symbolic', icon_size: 18}));
        close.accessible_name = '取消切换';
        this.picker.add_child(close);
        grid.attach(this.picker, 0, rows.length - 1, width, 1);
    }

    closePicker() {
        if (!this.picker)
            return;
        this.picker.destroy();
        this.picker = null;
        for (const button of this.buttons.values())
            button.show();
    }

    selectLayout(id) {
        this.closePicker();
        if (this.switching || this.committing)
            return;
        const toChinese = id !== 'full' && this.mode === 'en' && !this.privateField;
        if (id === this.layout && !toChinese)
            return;
        if (id === 'nine' && panel()?.showLookupTable)
            this.send('Escape');
        this.layout = id;
        try { GLib.file_set_contents(this.store, id); } catch (e) { console.warn(e); }
        this.reset();
        if (toChinese)
            this.modeUpdate('zh');
    }

    async insertText(word, choices) {
        const target = global.display.focus_window;
        const current = () => this.active && this.kb.visible && this.chinese &&
            target === global.display.focus_window && choices === this.choices;
        if (Main.inputMethod.currentFocus) {
            Main.inputMethod.commit(word);
            return current();
        }
        this.committing = true;
        let ok = false;
        try {
            ok = await this.listener.insert(word, () => current() && !Main.inputMethod.currentFocus);
        } catch { /* Client disappeared or lacks EditableText. */ }
        if (this.choices === choices) {
            this.committing = false;
            if (!ok || !current())
                this.pendingDigits = '';
        }
        if (!current())
            return false;
        if (!ok)
            Main.notify('平板键盘', '无法插入九键文字。请取消文本选区，或切换到 26 键输入。');
        return ok;
    }

    async insertLiteral(text) {
        const choices = this.choices;
        const queue = {page: this.sidePage, text: ''};
        this.pendingLiteral = queue;
        try {
            do {
                if (!await this.insertText(text, choices) || choices !== this.choices ||
                    this.pendingLiteral !== queue)
                    return;
                text = queue.text;
                queue.text = '';
            } while (text);
        } finally {
            if (this.pendingLiteral === queue)
                this.pendingLiteral = null;
        }
        this.history?.reset();
        const pending = this.pendingDigits;
        this.pendingDigits = '';
        if (pending) {
            this.single = false;
            this.digits((this.code + pending).slice(0, 32));
        } else if (!this.code && this.choices.length) {
            this.clearCode();
            this.toolbar();
        }
    }

    async commitChoice(index, suffix = '') {
        const choice = this.choices[index];
        if (!choice || this.committing || !this.chinese)
            return;
        if (this.single) {
            const end = this.pins[0].length;
            this.segments.push({word: choice.word, py: choice.py, pins: this.pins,
                pinLengths: this.pinLengths, breaks: this.breaks, code: this.code});
            this.pins = this.pins.slice(1);
            this.pinLengths = this.pinLengths.slice(1);
            this.breaks = this.breaks.filter(b => b > end).map(b => b - end);
            this.single = false;
            this.digits(this.code.slice(end));
            return;
        }
        const choices = this.choices;
        const code = this.segments.map(s => encode(s.py)).join('') + (this.code || choice.code);
        let selected = choice;
        if (this.segments.length) {
            const py = [...this.segments.map(s => s.py), choice.py].join(' ');
            selected = {py, word: this.segments.map(s => s.word).join('') + choice.word,
                learnable: encode(py) === code};
        }
        if (this.pins.length && !selected.learnable && selected.word.length <= 4 && encode(selected.py) === code)
            selected = {...selected, learnable: true};
        if (!await this.insertText(selected.word + suffix, choices) || choices !== this.choices)
            return;
        const next = this.history.record(code, selected, suffix, this.pins.length > 0 || this.segments.length > 0);
        const pending = this.pendingDigits;
        this.clearCode();
        if (pending)
            return this.digits(pending);
        this.choices = next;
        this.toolbar();
    }

    digits(code) {
        this.cancelMenu();
        if (this.history)
            this.history.undo = null;
        if (code.length + this.segments.reduce((sum, s) => sum + s.py.length, 0) > 32)
            return;
        if (!code) {
            this.clearCode();
            this.toolbar();
            return;
        }
        try {
            this.loadData();
            this.history ??= new WordHistory();
            const page = this.history.open(code);
            const query = this.single ? this.decoder.query(code.slice(0, this.pins[0].length),
                [this.pins[0]], [], page) : this.decoder.query(code, this.pins, this.breaks, page);
            this.choices = query.choices;
            this.sounds = query.sounds;
        } catch (err) {
            this.clearCode();
            this.dropData();
            this.toolbar();
            console.warn('PadKeys: 无法读取九键索引', err);
            Main.notify('平板键盘', '九键索引不可用，请重新运行安装程序。');
            return;
        }
        this.code = code;
        this.spellPage = 0;
        this.toolbar();
    }

    press(id) {
        if (this.switching)
            return;
        // AT-SPI may take several round trips. Keep only the next
        // composition, never replay actions against a different focus.
        if (this.committing) {
            if (this.chinese && this.drawnLayout === 'nine') {
                if (/^t[2-9]$/.test(id) && this.pendingDigits.length < 32)
                    this.pendingDigits += id[1];
                else if (id === 'BackSpace')
                    this.pendingDigits = this.pendingDigits.slice(0, -1);
                else if (id === 'clear')
                    this.pendingDigits = '';
            }
            return;
        }
        if (id === 'globe') {
            this.openPicker();
            return;
        }
        this.closePicker();
        if (this.drawnLayout === 'nine' && soundKeys.includes(id) && this.buttons.get(id)._pkAction) {
            this.buttons.get(id)._pkAction();
            return;
        }
        if (id === 'BackSpace' && this.code && (this.single || this.segments.length)) {
            if (this.single) {
                this.single = false;
                this.digits(this.code);
            } else {
                this.unstage();
            }
            return;
        }
        if (/^t[2-9]$/.test(id)) {
            this.single = false;
            if (this.chinese)
                this.digits(this.code + id[1]);
            return;
        }
        if (id === 'BackSpace' && this.code) {
            if (this.breaks.at(-1) === this.code.length) {
                this.breaks.pop();
                this.digits(this.code);
            } else if (this.pins.join('').length === this.code.length) {
                this.unpinSound();
            } else {
                this.digits(this.code.slice(0, -1));
            }
            return;
        }
        if (id === 'BackSpace' && this.chinese && this.drawnLayout === 'nine')
            this.history?.backspace();
        else if (!this.code || ['clear', '123', 'more', 'back', 'lang'].includes(id))
            this.history?.reset();
        if (id === 'Caps') {
            this.caps = !this.caps;
            this.labels();
            return;
        }
        if (id in mods) {
            if (this.keys.has(id))
                this.keys.delete(id);
            else
                this.keys.add(id);
            this.labels();
            return;
        }
        if (id === '123' && this.side) {
            this.selectSidePage(this.sidePage === '数字' ? '符号' : '数字');
            return;
        }
        if (['123', 'more', 'back'].includes(id)) {
            this.clearCode();
            this.page = id === '123' ? 'symbols' : id === 'more' ? 'more' : null;
            this.draw();
            return;
        }
        if (id === 'lang') {
            this.clearCode();
            this.toolbar();
            this.modeUpdate(this.mode === 'en' ? 'zh' : 'en');
            return;
        }
        if (id === 'clear') {
            if (!this.code && panel()?.showLookupTable)
                this.send('Escape');
            this.clearCode();
            this.toolbar();
            return;
        }
        if (id === 'sep' && this.chinese) {
            if (this.code && !this.breaks.includes(this.code.length) &&
                this.decoder.lattice(this.code, this.pins, this.breaks).complete) {
                this.breaks.push(this.code.length);
                this.digits(this.code);
            }
            return;
        }
        if (this.code) {
            const suffix = ({space: '', Return: '', ',': '，', '.': '。', '?': '？'})[id] ?? id;
            this.commitChoice(0, suffix);
            return;
        }
        this.clearCode();
        this.send(id, this.consumeModifiers(id));
        this.labels();
        this.toolbar();
    }

    consumeModifiers(id) {
        if (this.caps && /^[a-z]$/.test(id)) {
            if (this.keys.has('Shift'))
                this.keys.delete('Shift');
            else
                this.keys.add('Shift');
        }
        const modifiers = [...this.keys];
        this.keys.clear();
        return modifiers;
    }

    disable() {
        this.active = false;
        this.releaseAll();
        this.listener?.destroy();
        this.listener = null;
        this.monitor?.disconnectObject(this);
        this.monitor?.cancel();
        this.seat?.disconnectObject(this);
        this.monitor = this.seat = null;
        Main.inputMethod.disconnectObject(this);
        if (this.panelSignal)
            Gio.DBus.session.signal_unsubscribe(this.panelSignal);
        this.panelSignal = 0;
        this.scanTimer = cancel(this.scanTimer);
        this.panelIdle = cancel(this.panelIdle);
        this.toolbarIdle = cancel(this.toolbarIdle);
        this.dropData();
        this.ticket = (this.ticket ?? 0) + 1;
        this.stopRepeat();
        this.mirror(false);
        this.indicator?.destroy();
        this.clearLayout();
        this.indicator = this.words = this.nativeFocus = null;
        global.display.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        this.device?.disconnectObject(this);
        this.appearance?.disconnectObject(this);
        const kb = this.kb;
        if (kb) {
            if (kb._focusTracker) {
                delete kb._focusTracker.emit;
                kb._focusTracker.disconnectObject(this);
            }
            kb.disconnectObject(this);
            this.reserve(false);
            for (const key of Object.keys(this.original ?? {}))
                delete kb[key];
            this.glass(false);
            this.body?.destroy();
            kb.remove_style_class_name('pk-dark');
            kb.remove_style_class_name('padkeys');
            kb._aspectContainer.show();
            kb._suggestions.show();
            kb._relayout();
        }
        delete this.settings.get_boolean;
        if (kb && !this.settings.get_boolean('screen-keyboard-enabled'))
            kb.close(true);
        Main.keyboard._syncEnabled();
        if (kb && Main.keyboard.keyboardActor === kb && this.original?._updateKeys) {
            // Touch mode or accessibility still needs a working native OSK.
            kb._updateKeys();
            kb._updateLevelFromHints(false);
            kb._relayout();
        }
        this.body = this.device = this.kb = this.decoder = null;
    }
}
