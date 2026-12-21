// Replay the same digit strings against one or more local index builds.
// This measures the spelling row only. WowType chooses the actual Hanzi.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Decoder, encode} from '../extension/core.js';

const samples = fs.readFileSync(new URL('./t9-samples.txt', import.meta.url), 'utf8')
    .trim().split(/\r?\n/);
assert.equal(new Set(samples).size, samples.length);
assert.ok(process.argv.length > 2, 'Pass one or more t9.idx paths');
for (const path of process.argv.slice(2)) {
    const decoder = new Decoder(fs.readFileSync(path, 'ascii'));
    let first = 0;
    let top3 = 0;
    for (const py of samples) {
        const code = encode(py);
        let choices;
        for (let end = 1; end <= code.length; end++)
            choices = decoder.decode(code.slice(0, end));
        assert.ok(choices.length && choices.every(p => encode(p) === code));
        if (choices[0] === py) first++;
        if (choices.slice(0, 3).includes(py)) top3++;
        decoder.decode('');
    }
    console.log(path, 'samples', samples.length, 'first', first, 'top3', top3);
}
