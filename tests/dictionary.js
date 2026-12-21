// Exercise the actual GIO buffer, including backward seeks and cache eviction.
import Gio from 'gi://Gio';
import {openDictionary} from '../extension/dictionary.js';

const {decoder, stream} = openDictionary(Gio.File.new_for_path(ARGV[0]));
const pages = decoder.data.roots.flatMap(root => decoder.data.directory(root));
const encoder = new TextEncoder();
try {
    for (let i = 0; i < pages.length; i++) {
        const n = i % 2 ? pages.length - 1 - (i >> 1) : i >> 1;
        const [key, , length] = pages[n];
        const text = decoder.data.block(key);
        if (encoder.encode(text).length !== length || !text.startsWith(key + '\t') || !decoder.lookup(key).length)
            throw new Error('Wrong block at page ' + n);
        const last = text.slice(0, -1).split('\n').at(-1).split('\t')[0];
        if (!decoder.lookup(last).length)
            throw new Error('Missing last entry on page ' + n);
    }
    if (decoder.data.blocks.size > 16 || decoder.cache.size > 128 || decoder.data.directories.size > 4)
        throw new Error('Exceeded cache limits');
    print('PASS', pages.length, 'GIO pages');
} finally {
    stream.close(null);
}
