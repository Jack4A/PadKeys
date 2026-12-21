import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {Decoder, Frequencies, PageIndex} from './core.js';

// This file is private to the user and separate from both the installation
// and the distributable dictionary. Serialize writes across hide/reopen.
export class WordHistory {
    constructor() {
        this.dir = GLib.build_filenamev([GLib.get_user_state_dir(), 'padkeys']);
        this.file = Gio.File.new_for_path(this.dir + '/frequent.json');
        this.timer = 0;
    }

    open() {
        this.closed = false;
        if (!this.frequencies) {
            let records = [];
            try {
                const info = this.file.query_info('standard::size,standard::type',
                    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
                if (info.get_file_type() === Gio.FileType.REGULAR && info.get_size() <= 65536)
                    records = JSON.parse(new TextDecoder().decode(this.file.load_contents(null)[1]));
            } catch { /* Missing or damaged history must not block typing. */ }
            this.frequencies = new Frequencies(records);
        }
        return this.frequencies;
    }

    record(choice) {
        if (!this.frequencies?.record(choice))
            return;
        this.dirty = true;
        if (!this.timer)
            this.timer = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT_IDLE, 1200, () => {
                this.timer = 0;
                this.flush();
            });
    }

    close() {
        this.closed = true;
        if (this.timer)
            GLib.Source.remove(this.timer);
        this.timer = 0;
        this.flush();
    }

    flush() {
        if (this.writing)
            return;
        if (!this.dirty) {
            if (this.closed)
                this.frequencies = null;
            return;
        }
        this.dirty = false;
        this.writing = true;
        const data = JSON.stringify([...this.frequencies.counts]);
        GLib.mkdir_with_parents(this.dir, 0o700);
        this.file.replace_contents_bytes_async(new GLib.Bytes(new TextEncoder().encode(data)),
            null, false, Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
            null, (file, result) => {
                try {
                    file.replace_contents_finish(result);
                } catch {
                    console.warn('PadKeys: 无法保存本地九键词频');
                }
                this.writing = false;
                if (!this.timer)
                    this.flush();
            });
    }
}

export function openDictionary(dir) {
    const pages = JSON.parse(new TextDecoder().decode(dir.get_child('wx.pages').load_contents(null)[1]));
    const file = dir.get_child('wx.idx').read(null);
    const stream = Gio.BufferedInputStream.new_sized(file, 8192);
    const text = new TextDecoder();
    const decoder = new Decoder(new PageIndex(pages, (offset, length) => {
        if (!(length > 0 && length <= 8192))
            throw new Error('Invalid PadKeys block size');
        stream.seek(offset, GLib.SeekType.SET, null);
        // Reuse one native read buffer across misses. A GLib.Bytes
        // per miss can otherwise live until the next wrapper GC.
        while (stream.get_available() < length) {
            if (!stream.fill(length - stream.get_available(), null))
                throw new Error('Truncated PadKeys index');
        }
        return text.decode(stream.peek_buffer().subarray(0, length));
    }));
    return {decoder, stream};
}
