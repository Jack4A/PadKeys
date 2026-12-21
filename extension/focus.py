"""Report only focus state for clients that bypass Wayland text-input."""
import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib

Atspi.init()
Atspi.set_timeout(220, 450)


def changed(event, _):
    try:
        state = "off"
        if event.detail1:
            role = event.source.get_role()
            if role == Atspi.Role.PASSWORD_TEXT:
                state = "private"
            elif (role in (Atspi.Role.ENTRY, Atspi.Role.TERMINAL)
                  or event.source.get_state_set().contains(Atspi.StateType.EDITABLE)):
                state = "on"
        print(state, flush=True)
    except (RuntimeError, GLib.Error):
        pass


listener = Atspi.EventListener.new(changed, None)
listener.register("object:state-changed:focused")
Atspi.event_main()
