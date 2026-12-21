from pathlib import Path

import gi
gi.require_version("Gtk", "4.0")
from gi.repository import Gtk, GLib, Gdk
window = Gtk.Window(title="PadKeys test")
window.set_default_size(650, 110)
entry = Gtk.Entry()
entry.set_placeholder_text("PadKeys 测试")
entry.connect("changed", lambda w: print("ENTRY", w.get_text(), flush=True))


# Observe only test Ctrl events delivered to this isolated window.
def control_event(_controller, keyval, keycode, state, action):
    if keyval in (Gdk.KEY_Control_L, Gdk.KEY_Control_R):
        print("CTRL", Gdk.keyval_name(keyval), action, keycode,
              GLib.get_monotonic_time(), flush=True)
    return False


controller = Gtk.EventControllerKey.new()
controller.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
controller.connect("key-pressed", control_event, "down")
controller.connect("key-released", control_event, "up")
window.add_controller(controller)
window.set_child(entry)
window.present()
entry.grab_focus()
# The isolated runner requests a real window switch during the last hold.
other = Gtk.Window(title="PadKeys focus test")
other.set_child(Gtk.Entry())
other_key = Gtk.EventControllerKey.new()
other_key.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
other_key.connect("key-released", control_event, "up")
other.add_controller(other_key)


def switch_window():
    if not (Path.home() / 'switch-window').exists():
        return True
    other.present()
    return False


GLib.timeout_add(80, switch_window)
GLib.MainLoop().run()
