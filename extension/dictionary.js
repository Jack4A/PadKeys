import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {Decoder, PageIndex} from './core.js';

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
