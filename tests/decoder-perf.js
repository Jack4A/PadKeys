// Replay dictionary lookups in GJS without the compositor or personal history.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {encode} from '../extension/core.js';
import {openDictionary} from '../extension/dictionary.js';

const file = Gio.File.new_for_uri(import.meta.url).get_parent().get_child('t9-samples.txt');
const phrases = new TextDecoder().decode(file.load_contents(null)[1]).trim().split(/\r?\n/).map(encode);
const batches = [];
for (const phrase of phrases) {
    if (!batches.length || batches.at(-1).length + phrase.length > 32)
        batches.push(phrase);
    else
        batches[batches.length - 1] += phrase;
}

function measure(codes) {
    const {decoder, stream} = openDictionary(Gio.File.new_for_path(ARGV[0]));
    const read = decoder.data.readBlock;
    let reads = 0, peak = 0;
    decoder.data.readBlock = (offset, length) => {
        reads++;
        return read(offset, length);
    };
    const times = [];
    try {
        for (const code of codes) {
            for (let i = 1; i <= code.length; i++) {
                const digits = code.slice(0, i);
                const start = GLib.get_monotonic_time();
                decoder.query(digits);
                times.push(GLib.get_monotonic_time() - start);
                // The earlier decoder stored arrays directly.
                let count = 0;
                for (const row of decoder.cache.values())
                    count += (row.items ?? row).length;
                peak = Math.max(peak, count);
                if (decoder.cachedItems !== undefined && (count !== decoder.cachedItems || count > 1792))
                    throw new Error('Incorrect cache accounting');
            }
        }
    } finally {
        stream.close(null);
    }
    times.sort((a, b) => a - b);
    const p = fraction => times[Math.ceil(fraction * times.length) - 1];
    return {keys: times.length, reads, peak, medianUs: p(.5), p95Us: p(.95),
        totalMs: times.reduce((sum, t) => sum + t, 0) / 1000};
}

for (const [name, codes] of Object.entries({phrases, batches}))
    print(name, JSON.stringify(measure(codes)));
