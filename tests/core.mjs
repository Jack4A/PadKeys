import assert from 'node:assert/strict';
import fs from 'node:fs';
import {LearningPage, canLearn} from '../extension/learning.js';
import {open} from './open.mjs';
import {Decoder, encode, hasKeyboard} from '../extension/core.js';
import {layouts, nineGeometry, shifted, sidePages} from '../extension/layouts.js';

assert.equal(nineGeometry(940, 1310), null);
assert.equal(nineGeometry(1000, 1000), null);
assert.deepEqual(nineGeometry(1696, 1200), {main: 605, side: 490});
for (const w of [800, 940, 1024, 1280, 1440, 1696]) {
    const {main, side} = nineGeometry(w, 600);
    assert.ok(main + side + 24 <= w && main > side);
}
for (const keys of Object.values(sidePages)) {
    assert.equal(keys.length, 16);
    assert.equal(new Set(keys).size, 16);
}
assert.equal(sidePages.数字.filter(k => /[0-9]/.test(k)).length, 10);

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
for (const layout of [layouts.nine, layouts.abc, layouts.full]) {
    const row = layout.at(-1).map(k => Array.isArray(k) ? k[0] : k);
    assert.ok(row.includes('globe') && row.includes('lang'));
}
const bottom = layouts.full.at(-1).map(k => Array.isArray(k) ? k[0] : k);
assert.equal(bottom[0], 'Ctrl');
assert.equal(bottom[bottom.indexOf('space') + 1], 'Ctrl_R');
assert.equal(shifted['1'], '!');
assert.equal(shifted['/'], '?');

// Equal-cost phrase paths keep insertion order, even after the first
// head of a group has been consumed and when two paths spell the same word.
const tied = new Decoder({syllables: ['a'], block: () =>
    '2\t1:a:甲,1:a:乙\n22\t2:a a:甲乙,2:a a:丙丁\n'});
assert.deepEqual(tied.query('22').choices.map(c => c.word),
    ['甲乙', '丙丁', '甲甲', '乙甲', '乙乙']);

// A partial row must expand on demand, including a pinned reading well
// outside the first six. Check accounting across upgrades and evictions.
const many = Array.from({length: 96}, (_, i) =>
    i === 95 ? '96:ni a:你啊' : i + ':mi a:' + String.fromCodePoint(0x4e00 + i)).join(',');
const rows = new Decoder({syllables: ['ni', 'mi', 'a'], block: key => key + '\t' + many + '\n'});
assert.equal(rows.lookup('642', true).length, 6);
assert.equal(rows.query('642', ['ni']).choices[0].word, '你啊');
assert.equal(rows.lookup('642').length, 96);
for (let i = 0; i < 140; i++) {
    const key = String(i + 1000);
    rows.lookup(key, true);
    rows.lookup(key);
    assert.ok(rows.cache.size <= 128 && rows.cachedItems <= 1792);
    assert.equal(rows.cachedItems, [...rows.cache.values()].reduce((n, row) => n + row.items.length, 0));
}
const {decoder, close} = open(process.argv[2]);
const query = (py, pins, breaks) => decoder.query(encode(py), pins, breaks);
for (const [py, word] of [
    ['ni hao', '你好'], ['zhong guo', '中国'], ['shu ru fa', '输入法'],
    ['jin tian tian qi hen hao', '今天天气很好'], ['zai jian', '再见'],
    ['wo ai ni', '我爱你'], ['xie xie', '谢谢'], ['wo xiang qu bei jing', '我想去北京'],
    ['jiu jian', '九键'], ['shou', '手'], ['wo men ming tian jian', '我们明天见'],
]) {
    const first = query(py).choices[0];
    assert.equal(first.py, py);
    assert.equal(first.word, word);
}
assert.deepEqual(query('ni hao').sounds, ['ni', 'mi']);
assert.equal(query('ni hao', ['mi']).choices[0].word, '米糕');
assert.equal(query('ni hao', ['ni', 'hao']).choices[0].word, '你好');
assert.equal(query('wan an', ['zao']).choices[0].word, '早安');
assert.equal(query('xie xie', ['zhe']).choices[0].word, '这些');
assert.ok(query('xi an', [], [2]).choices.every(c => c.py.split(' ')[0].length === 2));
assert.ok(query('ni').choices.slice(0, 5).some(c => c.word === '你好'));
assert.equal(decoder.query('99').choices[0].word, '谢谢');
assert.ok(decoder.query('6442').choices.some(c => c.word === '你好'));
assert.equal(decoder.query('57').choices[0].word, '就是');
let freq = new LearningPage('9', {terms: [null, {word: 'bad'}], links: [null]});
assert.equal(freq.terms.length, 0);
const prefer = () => decoder.query('943943', [], [], freq);
const second = {...prefer().choices[1], code: '943943'};
const first = {...prefer().choices[0], code: '943943'};
assert.equal(second.word, '这些');
freq = freq.change(second, 'learn');
assert.equal(prefer().choices[0].word, '谢谢');
freq = freq.change(second, 'learn');
assert.equal(prefer().choices[0].word, '这些');
assert.equal(prefer().sounds[0], 'zhe');
assert.equal(decoder.query('943943', ['xie'], [], freq).choices[0].word, '谢谢');
assert.equal(decoder.query('943943').choices[0].word, '谢谢');
freq = freq.change(first, 'pin');
assert.equal(prefer().choices[0].word, '谢谢');
freq = freq.change(first, 'unpin');
assert.equal(prefer().choices[0].word, '这些');
freq = freq.change(first, 'learn').change(first, 'learn');
assert.equal(prefer().choices[0].word, '谢谢');
assert.ok(!canLearn('6442', decoder.query('6442').choices[0]));
assert.ok(!canLearn('946644866442674878326487248', decoder.query('946644866442674878326487248').choices[0]));
assert.ok(!canLearn('943943', {...first, word: '12345'}));
assert.ok(!canLearn('943943', {...first, word: '一二三四五六七八九'}));
freq = freq.change(second, 'pin');
for (let i = 0; i < 512; i++)
    freq = freq.change({...first, word: String.fromCodePoint(0x4e00 + i)}, 'learn');
assert.equal(freq.terms.length, 64);
assert.ok(freq.pinned(second));
for (let i = 0; i < 100; i++)
    freq = freq.change(first, 'learn');
assert.ok(freq.terms.every(row => row.n <= 64));
assert.equal(prefer().choices[0].word, '这些');
freq = freq.change(second, 'forget');
assert.equal(prefer().choices[0].word, '谢谢');

const mi = {code: '64', py: 'mi', word: '米'};
const hao = {code: '426', py: 'hao', word: '好'};
let page = new LearningPage('6').change(mi, 'learn', true);
page = page.change({...mi, word: '密'}, 'learn', true);
assert.equal(decoder.query('64', [], [], page).sounds[0], 'mi');
assert.equal(decoder.query('64426', [], [], page).choices[0].word, '你好');
page = page.link(mi, hao);
assert.deepEqual(page.suggest(mi), []);
page = page.link(mi, hao);
assert.equal(page.suggest(mi)[0].word, '好');
const custom = decoder.query('64426', [], [], page).choices[0];
assert.equal(custom.word, '米好');
assert.equal(decoder.query('64426', ['ni'], [], page).choices[0].word, '你好');
assert.notEqual(decoder.query('64426', [], [3], page).choices[0]?.word, '米好');
assert.equal(page.change({...custom, code: '64426'}, 'forget').suggest(mi).length, 0);
const samples = fs.readFileSync(new URL('./t9-samples.txt', import.meta.url), 'utf8').trim().split(/\r?\n/);
let pairs = 0, steps = 0;
for (const py of samples) {
    const code = encode(py), pins = [];
    for (const p of py.split(' ')) {
        assert.ok(decoder.query(code, pins).sounds.includes(p), py);
        pins.push(p);
        steps++;
    }
    assert.equal(decoder.query(code, pins).choices[0]?.py, py);
}
for (const code of new Set(samples.map(encode))) {
    const x = decoder.query(code).choices[0];
    if (!x.learnable || encode(x.py) !== code || !x.py.includes(' ')) continue;
    const short = encode(x.py.split(' ').map(s => s[0]).join(''));
    const old = decoder.query(short).choices[0]?.word;
    if (!old) continue;
    const item = {...x, code};
    const memory = new LearningPage(code[0]).change(item, 'learn', true).change(item, 'learn', true);
    assert.equal(decoder.query(short, [], [], memory).choices[0]?.word, old);
    pairs++;
}
console.log('PASS', steps, 'syllable selections,', pairs, 'isolated short codes');
for (const [code, sounds] of decoder.sounds) {
    for (const py of sounds) {
        const {choices} = decoder.query(code, [py]);
        assert.ok(choices.length && choices.every(c => c.py === py));
    }
}
for (const sample of ['64426', '94664486', '22222222', '99999999', '24824724788426424646']) {
    const saved = [];
    for (let i = 1; i <= sample.length; i++) {
        const code = sample.slice(0, i);
        const {choices} = decoder.query(code);
        assert.ok(choices.length, code);
        assert.equal(new Set(choices.map(c => c.word)).size, choices.length);
        saved.push(choices);
    }
    for (let i = sample.length; i > 0; i--)
        assert.deepEqual(decoder.query(sample.slice(0, i)).choices, saved.pop());
}
for (const invalid of ['', '01', '64x', '6'.repeat(33)])
    assert.deepEqual(decoder.decode(invalid), []);
assert.ok(decoder.data.blocks.size <= 16 && decoder.data.directories.size <= 4);
assert.ok(decoder.cache.size <= 128);
const absent = '9'.repeat(31);
const savedLookup = decoder.data.block.bind(decoder.data);
let reads = 0;
decoder.data.block = code => { reads++; return savedLookup(code); };
decoder.misses.clear();
assert.equal(decoder.lookup(absent).length, 0);
assert.equal(decoder.lookup(absent).length, 0);
assert.equal(reads, 1);
const cached = decoder.lookup('64');
for (let i = 0; i < 512; i++)
    decoder.lookup('8'.repeat(25) + i.toString(8).split('').map(n => Number(n) + 2).join(''));
assert.strictEqual(decoder.lookup('64'), cached);
assert.equal(decoder.misses.size, 384);
close();
console.log('PASS · 键盘识别、按键、万象九键、锁音、分词、简码、退格和缓存上限');
