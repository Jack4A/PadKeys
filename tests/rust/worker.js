// Synchronous round trips are only for replaying synthetic digits in an
// isolated headless test. No worker or blocking IPC on the user's desktop.
import {Decoder as TestDecoder} from './core.js';

function startProbe(ext, path) {
    const child = Gio.Subprocess.new([path, ext.dir.get_path(), '--worker'],
        Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
    const output = new Gio.DataOutputStream({base_stream: child.get_stdin_pipe()});
    const input = new Gio.DataInputStream({base_stream: child.get_stdout_pipe()});
    for (const [key, values] of new TestDecoder('').prefixes)
        output.put_string('#' + key + '\t' + values.join(',') + '\n', null);

    ext.decoder = {
        decode(code) {
            output.put_string(code + '\t\n', null);
            const [line] = input.read_line_utf8(null);
            if (line === null)
                throw new Error('Worker exited while decoding ' + code);
            return line ? line.split(',') : [];
        },
    };
    ext.indexStream = {
        close() {
            output.close(null);
            child.wait_check(null);
            input.close(null);
            ext.probePid = null;
        },
    };
    ext.probePid = child.get_identifier();
}
