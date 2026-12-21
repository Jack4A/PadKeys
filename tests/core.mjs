import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Decoder, encode, hasKeyboard} from '../extension/core.js';
import {layouts, shifted} from '../extension/layouts.js';

const pad = `N: Name="OnePlus Pad 2 Pro Keyboard"
H: Handlers=sysrq kbd leds event9
B: KEY=90 40000 10000 0 11000000000000 0 100000302000005 ff9f207ac17057ff febeffdfffefffff fffffffffffffffe`;
const keyd = `N: Name="keyd virtual keyboard"
H: Handlers=sysrq rfkill kbd leds event7
B: KEY=10000000000000 0 ffffffffffffff0f ffffffffffffffff ffffffffffffffff fffffffffffffffe`;
const other = `N: Name="gpio-keys"
H: Handlers=kbd event4
B: KEY=100000 0 0 0`;
assert.equal(hasKeyboard(keyd + '\n\n' + other), false);
assert.equal(hasKeyboard(keyd + '\n\n' + pad), true);
assert.equal(hasKeyboard(pad.replace(/OnePlus.*/, 'USB Keyboard"')), true);
assert.equal(hasKeyboard(pad.replace('sysrq kbd leds', 'mouse')), false);
for (const rows of Object.values(layouts)) {
    const widths = rows.map(row => row.reduce((s,k) => s + (Array.isArray(k) ? k[1] : 1), 0));
    assert.equal(new Set(widths).size, 1);
    const keys = rows.flat().map(k => Array.isArray(k) ? k[0] : k).filter(Boolean);
    assert.equal(new Set(keys).size, keys.length);
}
const bottom = layouts.full.at(-1).map(k => Array.isArray(k) ? k[0] : k);
assert.equal(bottom[0], 'Ctrl');
assert.equal(bottom[bottom.indexOf('space') + 1], 'Ctrl_R');
assert.equal(shifted['1'], '!');
assert.equal(shifted['/'], '?');
const data = fs.readFileSync(process.argv[2], 'ascii');
const decoder = new Decoder(data);
for (const py of ['ni hao', 'zhong guo', 'shu ru fa', 'jin tian tian qi hen hao', 'zai jian']) {
    const code = encode(py);
    assert.equal(decoder.decode(code)[0], py);
}
for (const py of ['wo ai ni', 'xie xie', 'wo xiang qu bei jing', 'jiu jian']) {
    assert.ok(decoder.decode(encode(py)).includes(py));
}
for (const sample of ['64426', '94664486', '22222222', '99999999', '24824724788426424646']) {
    for (let i = 1; i <= sample.length; i++) {
        const code = sample.slice(0, i);
        const words = decoder.decode(code);
        assert.ok(words.length);
        assert.ok(words.every(w => encode(w) === code));
    }
}
assert.deepEqual(decoder.decode(''), []);
console.log('PASS · 键盘识别、键位、拼音解码及重码选择');
