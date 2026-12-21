import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {Decoder, PageIndex} from './core.js';
import {canLearn, LearningPage} from './learning.js';

// One bucket per leading digit. Hold two decoded pages for adjacent words.
// Evicted dirty pages wait as bytes, also used by a fast hide/reopen.
export class WordHistory {
    constructor() {
        this.dir = GLib.build_filenamev([GLib.get_user_state_dir(), 'padkeys']);
        this.pages = new Map();
        this.pending = new Map();
        this.dirty = new Set();
        this.timer = 0;
    }

    file(key) {
        return Gio.File.new_for_path(this.dir + '/nine-' + key + '.json');
    }

    open(code) {
        const key = code[0];
        let page = this.pages.get(key);
        if (!page) {
            let data;
            try {
                let bytes = this.pending.get(key);
                if (!bytes) {
                    const file = this.file(key);
                    const info = file.query_info('standard::size,standard::type',
                        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
                    if (info.get_file_type() === Gio.FileType.REGULAR && info.get_size() <= 32768)
                        bytes = file.load_contents(null)[1];
                }
                if (bytes)
                    data = JSON.parse(new TextDecoder().decode(bytes));
            } catch { /* An absent or damaged page must not interrupt input. */ }
            page = new LearningPage(key, data);
        }
        this.pages.delete(key);
        this.pages.set(key, page);
        if (this.pages.size > 2) {
            const first = this.pages.keys().next().value;
            this.pack(first);
            this.pages.delete(first);
        }
        return page;
    }

    save(page) {
        this.pages.set(page.prefix, page);
        this.dirty.add(page.prefix);
        if (!this.timer)
            this.timer = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT_IDLE, 1200, () => {
                this.timer = 0;
                this.flush();
            });
    }

    reset() {
        this.previous = this.undo = null;
    }

    record(code, choice, suffix = '', picked = false) {
        const now = GLib.get_monotonic_time();
        const left = this.previous;
        this.reset();
        if (!canLearn(code, choice))
            return [];
        const item = {code, word: choice.word, py: choice.py};
        const page = this.open(code);
        const before = [page];
        this.save(page.change(item, 'learn', picked));
        if (left && now - left.time < 15000000) {
            const other = this.open(left.code);
            const linked = other.link(left, item);
            if (linked !== other) {
                if (other.prefix !== page.prefix)
                    before.push(other);
                this.save(linked);
            }
        }
        if (suffix)
            return [];
        this.undo = {before, time: now};
        this.previous = {...item, time: now};
        return this.open(code).suggest(item);
    }

    backspace() {
        if (this.undo && GLib.get_monotonic_time() - this.undo.time < 3000000) {
            for (const page of this.undo.before)
                this.save(page);
        }
        this.reset();
    }

    manage(item, action, suggestion) {
        this.undo = null;
        this.save(this.open(item.code).change(item, action));
        if (action === 'forget') {
            // A word may also occur as the second half of links in
            // other buckets. Only an explicit delete scans all eight.
            for (const key of '23456789') {
                if (key === item.code[0])
                    continue;
                const page = this.open(key);
                const next = page.change(item, action);
                if (page.links.length !== next.links.length)
                    this.save(next);
            }
        }
        return suggestion && this.previous ? this.open(this.previous.code).suggest(this.previous) : [];
    }

    pack(key) {
        if (this.dirty.delete(key))
            this.pending.set(key, new TextEncoder().encode(JSON.stringify(this.pages.get(key))));
    }

    close() {
        this.reset();
        if (this.timer)
            GLib.Source.remove(this.timer);
        this.timer = 0;
        this.flush();
        this.pages.clear();
    }

    flush() {
        for (const key of this.dirty)
            this.pack(key);
        if (this.writing || !this.pending.size)
            return;
        const [key, bytes] = this.pending.entries().next().value;
        this.writing = true;
        GLib.mkdir_with_parents(this.dir, 0o700);
        this.file(key).replace_contents_bytes_async(new GLib.Bytes(bytes),
            null, false, Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
            null, (file, result) => {
                try {
                    file.replace_contents_finish(result);
                } catch {
                    console.warn('PadKeys: 无法保存本地九键词频');
                }
                this.writing = false;
                if (this.pending.get(key) === bytes)
                    this.pending.delete(key);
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
