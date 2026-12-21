// Some GTK, Qt and XWayland clients bypass Wayland text-input. Subscribe to
// focus transitions only, with asynchronous role/state queries. Never query
// names, values, text or the surrounding document.
import Atspi from 'gi://Atspi';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const registry = 'org.a11y.atspi.Registry';
const eventName = 'Object:StateChanged:focused';

export class FocusListener {
    constructor(onFocus) {
        this.onFocus = onFocus;
        this.cancel = new Gio.Cancellable();
        this.serial = 0;
        this.start().catch(e => {
            if (!this.cancel.is_cancelled())
                console.warn('PadKeys: AT-SPI focus unavailable', e);
            this.destroy();
        });
    }

    call(bus, dest, path, iface, method, params = null, timeout = 1000) {
        return new Promise((resolve, reject) => {
            bus.call(dest, path, iface, method, params, null,
                Gio.DBusCallFlags.NONE, timeout, this.cancel, (obj, res) => {
                    try {
                        resolve(obj.call_finish(res).deepUnpack()[0]);
                    } catch (e) {
                        reject(e);
                    }
                });
        });
    }

    async start() {
        const address = await this.call(Gio.DBus.session, 'org.a11y.Bus',
            '/org/a11y/bus', 'org.a11y.Bus', 'GetAddress');
        const bus = await new Promise((resolve, reject) => {
            Gio.DBusConnection.new_for_address(address,
                Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT |
                Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
                null, this.cancel, (_obj, res) => {
                    try {
                        resolve(Gio.DBusConnection.new_for_address_finish(res));
                    } catch (e) {
                        reject(e);
                    }
                });
        });
        bus.set_exit_on_close(false);
        if (this.cancel.is_cancelled()) {
            bus.close(null, null);
            return;
        }
        this.bus = bus;
        this.subscription = bus.signal_subscribe(null, 'org.a11y.atspi.Event.Object',
            'StateChanged', null, 'focused', Gio.DBusSignalFlags.NONE,
            (_bus, sender, path, _iface, _name, args) => {
                const focused = args.get_child_value(1).get_int32() !== 0;
                this.changed(sender, path, focused);
            });
        // The private bus connection owns the registration. Closing it
        // unregisters this listener without disturbing other AT clients.
        await this.call(bus, registry, '/org/a11y/atspi/registry', registry,
            'RegisterEvent', new GLib.Variant('(sass)', [eventName, [], '']));
    }

    async changed(sender, path, focused) {
        const serial = ++this.serial;
        this.target = null;
        if (!focused) {
            this.onFocus('off');
            return;
        }
        const query = method => this.call(this.bus, sender, path,
            'org.a11y.atspi.Accessible', method, null, 350);
        try {
            const [role, states] = await Promise.all([query('GetRole'), query('GetState')]);
            if (serial !== this.serial)
                return;
            const editable = states[0] & (1 << Atspi.StateType.EDITABLE);
            if (role === Atspi.Role.PASSWORD_TEXT)
                this.onFocus('private');
            else if (editable || role === Atspi.Role.ENTRY || role === Atspi.Role.TERMINAL) {
                if (editable)
                    this.target = {sender, path};
                this.onFocus('on');
            } else
                this.onFocus('off');
        } catch {
            // Widgets can disappear before either asynchronous reply arrives.
        }
    }

    // For clients bypassing Wayland text-input, write only to the focused
    // editable object. Never read text or delete a selection to emulate IME.
    async insert(word, stillFocused) {
        const target = this.target;
        if (!target)
            return false;
        const call = (iface, method, params) => this.call(this.bus, target.sender,
            target.path, iface, method, params, 500);
        const text = 'org.a11y.atspi.Text';
        const [cursor, selected, states] = await Promise.all([
            call('org.freedesktop.DBus.Properties', 'Get', new GLib.Variant('(ss)', [text, 'CaretOffset'])),
            call(text, 'GetNSelections'),
            call('org.a11y.atspi.Accessible', 'GetState'),
        ]);
        const position = cursor.get_int32();
        if (target !== this.target || !stillFocused() || position < 0 || selected ||
            !(states[0] & (1 << Atspi.StateType.FOCUSED)))
            return false;
        const ok = await call('org.a11y.atspi.EditableText', 'InsertText',
            new GLib.Variant('(isi)', [position, word, new TextEncoder().encode(word).length]));
        // GTK may leave its caret before the inserted text. AT-SPI caret
        // offsets count characters, while InsertText takes a byte length.
        if (ok && this.target === target && stillFocused()) {
            await call(text, 'SetCaretOffset', new GLib.Variant('(i)', [position + [...word].length]))
                .catch(() => {}); // The text has already been committed.
        }
        return ok;
    }

    destroy() {
        this.target = null;
        this.serial++;
        this.cancel.cancel();
        if (this.bus) {
            this.bus.signal_unsubscribe(this.subscription);
            this.bus.close(null, null);
            this.bus = null;
        }
    }
}
