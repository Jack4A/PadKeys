// Run under GJS, with the same reader and decoder as the extension.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';
import {openDictionary} from '../../extension/dictionary.js';
import {encode} from '../../extension/core.js';

function measure(stage) {
    System.gc();
    System.gc();
    const data = new TextDecoder().decode(GLib.file_get_contents('/proc/self/smaps_rollup')[1]);
    const field = k => Number(data.match(new RegExp('^' + k + ': +([0-9]+)', 'm'))[1]);
    printerr(stage, 'Pss', field('Pss'), 'Pss_Anon', field('Pss_Anon'), 'KiB');
}
const dir = Gio.File.new_for_path(ARGV[0]);
measure('gjs-start');
const {decoder, stream} = openDictionary(dir);
// Share the list of accepted partial syllables with the reference port.
for (const [key, values] of decoder.prefixes)
    print('#' + key + '\t' + values.join(','));
function check(code) {
    print(code + '\t' + decoder.decode(code).join(','));
}
for (const phrase of ['ni hao', 'zhong guo', 'wo xiang qu bei jing', 'jin tian tian qi hen hao',
    'jiu jian', 'shu ru fa', 'wo ai ni', 'xie xie', 'zai jian']) {
    const code = encode(phrase);
    for (let n = 1; n <= code.length; n++)
        check(code.slice(0, n));
    for (let n = code.length - 1; n >= 0; n--)
        check(code.slice(0, n));
}
measure('gjs-phrases');
print('@phrases\t');
for (let i = 0; i < 16; i++) {
    const code = '946644866442674878326487248' + (22 + i);
    for (let n = 1; n <= code.length; n++)
        check(code.slice(0, n));
}
measure('gjs-long');
stream.close(null);
