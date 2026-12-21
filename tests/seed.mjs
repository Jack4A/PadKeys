// Synthetic, full buckets for the isolated Shell memory and latency runs.
import fs from 'node:fs';
import {LearningPage} from '../extension/learning.js';
import {encode} from '../extension/core.js';

const dest = process.argv[2];
if (!/^\/tmp\/pad-test\.[a-zA-Z0-9]+\/\.local\/state$/.test(dest))
    throw new Error('Expected an isolated tests/desktop.sh state directory');
fs.mkdirSync(dest + '/padkeys', {recursive: true, mode: 0o700});
for (const py of ['ba', 'da', 'ga', 'ka', 'ma', 'pa', 'ta', 'wa']) {
    const code = encode(py);
    let page = new LearningPage(code[0]);
    for (let i = 0; i < 64; i++) {
        const word = String.fromCodePoint(0x4e00 + i);
        const item = {word, py, code};
        page = page.change(item, 'learn');
        if (i < 16)
            page = page.link(item, {word: '见', py: 'jian', code: '5426'});
    }
    fs.writeFileSync(dest + '/padkeys/nine-' + code[0] + '.json', JSON.stringify(page),
        {mode: 0o600, flag: 'wx'});
}
