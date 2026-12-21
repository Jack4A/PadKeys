// Linux prints key capabilities as machine words, most significant first.
// Look for a typing keyboard, not just a device with the "kbd" handler.
export function hasKeyboard(devices) {
    return devices.split(/\n\n+/).some(block => {
        const name = block.match(/^N: Name="(.*)"/m)?.[1] ?? '';
        if (/virtual|uinput|keyd|ydotool|xtest|input-remapper/i.test(name))
            return false;
        const keys = block.match(/^B: KEY=([0-9a-f ]+)$/im)?.[1];
        if (!keys || !/^H: .*\bkbd\b/m.test(block))
            return false;
        const bits = BigInt('0x' + keys.trim().split(/ +/).slice(-2)
            .map(word => word.padStart(16, '0')).join(''));
        return [16, 28, 30, 44, 57].every(code => (bits & (1n << BigInt(code))) !== 0n);
    });
}

const digits = '22233344455566677778889999';
export function encode(word) {
    return Array.from(word.replaceAll(' ', ''), c => digits[c.charCodeAt(0) - 97]).join('');
}

// Two levels of sorted block offsets. Only the small root is resident.
function floorEntry(rows, code) {
    let lo = 0;
    let hi = rows.length;
    while (lo + 1 < hi) {
        const mid = (lo + hi) >>> 1;
        if (rows[mid][0] <= code)
            lo = mid;
        else
            hi = mid;
    }
    return rows[lo];
}

function remember(cache, key, value, limit) {
    if (cache.size >= limit)
        cache.delete(cache.keys().next().value);
    cache.set(key, value);
    return value;
}

export class PageIndex {
    constructor({roots, syllables}, readBlock) {
        this.roots = roots;
        this.syllables = syllables;
        this.readBlock = readBlock;
        this.directories = new Map();
        this.blocks = new Map();
    }

    directory([, offset, length]) {
        return this.directories.get(offset) ?? remember(this.directories, offset,
            JSON.parse(this.readBlock(offset, length)), 4);
    }

    block(code) {
        const pages = this.directory(floorEntry(this.roots, code));
        const [first, offset, length] = floorEntry(pages, code);
        let text = this.blocks.get(offset);
        if (text === undefined) {
            text = this.readBlock(offset, length);
            if (!text.startsWith(first + '\t') || !text.endsWith('\n'))
                throw new Error('Incomplete PadKeys index block');
            remember(this.blocks, offset, text, 16);
        }
        return text;
    }
}

const byCost = (a, b) => a.cost - b.cost;

// Keep aggregate counts for short dictionary terms only. Never learn
// generated sentences, unfinished completions or raw key sequences.
const isTerm = word => typeof word === 'string' && /^\p{Script=Han}{1,8}$/u.test(word);

export class Frequencies {
    constructor(records = []) {
        this.counts = new Map();
        if (!Array.isArray(records))
            return;
        for (const row of records.slice(-512)) {
            if (Array.isArray(row) && isTerm(row[0]) &&
                Number.isInteger(row[1]) && row[1] > 0 && row[1] <= 64)
                this.counts.set(row[0], row[1]);
        }
    }

    record({word, learnable}) {
        if (!learnable || !isTerm(word))
            return false;
        const count = this.counts.get(word) ?? 0;
        // Age older preferences so a new favourite can overtake them.
        if (count === 64) {
            for (const [key, n] of this.counts) {
                if (n === 1)
                    this.counts.delete(key);
                else
                    this.counts.set(key, n >> 1);
            }
        }
        this.counts.delete(word);
        remember(this.counts, word, count === 64 ? 33 : count + 1, 512);
        return true;
    }

    rank(choices) {
        if (!this.counts.size)
            return choices;
        const score = item => item.learnable ? this.counts.get(item.word) ?? 0 : 0;
        if (!choices.some(item => score(item) >= 2))
            return choices;
        // Keep Wanxiang order for ties and one-off selections. Pinned
        // syllables can return a shared lookup array, so sort a copy.
        const weight = item => Math.max(1, score(item));
        return choices.slice().sort((a, b) => weight(b) - weight(a));
    }
}

function ranked(options, limit) {
    const seen = new Set();
    const result = [];
    for (const item of options.sort(byCost)) {
        if (seen.has(item.word))
            continue;
        seen.add(item.word);
        result.push(item);
        if (result.length === limit)
            break;
    }
    return result;
}

// Adapted from Qingjian's nine-key design (see NOTICE). Each digit offset
// is a node. A word spans one or more syllable edges. Co-coded readings
// have equal structural weight and compete by Wanxiang word frequency.
export class Decoder {
    constructor(data) {
        this.data = data;
        this.cache = new Map();
        this.sounds = new Map();
        for (const py of data.syllables) {
            const code = encode(py);
            if (!this.sounds.has(code))
                this.sounds.set(code, []);
            this.sounds.get(code).push(py);
        }
    }

    lookup(code) {
        const cached = this.cache.get(code);
        if (cached)
            return cached;
        const block = this.data.block(code);
        const key = code + '\t';
        const first = block.startsWith(key);
        const pos = first ? 0 : block.indexOf('\n' + key) + 1;
        const items = [];
        if (first || pos) {
            const end = block.indexOf('\n', pos);
            for (const entry of block.slice(pos + key.length, end).split(',')) {
                const [cost, py, word] = entry.split(':');
                items.push({cost: Number(cost), py, word, learnable: !code.endsWith('1')});
            }
        }
        return items.length > 48 ? items : remember(this.cache, code, items, 128);
    }

    // A separator forbids a single syllable crossing that offset. Pinned
    // readings constrain both boundaries and letters, even inside a phrase.
    lattice(code, pins, breaks) {
        const edges = Array.from({length: code.length + 1}, () => []);
        let fixed = 0;
        for (const py of pins) {
            if (!code.startsWith(encode(py), fixed))
                throw new Error('Pin does not match digits');
            edges[fixed].push({end: fixed + py.length, sounds: [py]});
            fixed += py.length;
        }
        for (let i = fixed; i < code.length; i++) {
            for (let j = i + 1; j <= Math.min(i + 6, code.length); j++) {
                const sounds = this.sounds.get(code.slice(i, j));
                if (sounds)
                    edges[i].push({end: j, sounds});
                if (breaks.includes(j))
                    break;
            }
        }
        // Reverse reachability prevents a complete shou (7468) from
        // splitting into s + hou. Only use interior initials as a fallback.
        const live = new Set([code.length]);
        for (let i = code.length - 1; i >= 0; i--) {
            if (edges[i].some(edge => live.has(edge.end)))
                live.add(i);
        }
        const complete = live.has(0);
        if (complete) {
            for (let i = 0; i < code.length; i++)
                edges[i] = edges[i].filter(edge => live.has(edge.end));
        }
        return {edges, fixed, complete};
    }

    query(code, pins = [], breaks = [], frequencies = null) {
        if (!/^[2-9]{1,32}$/.test(code))
            return {choices: [], sounds: []};
        const {edges, fixed, complete} = this.lattice(code, pins, breaks);
        const n = code.length;
        if (pins.length === 1 && fixed === n) {
            const pinned = this.lookup('0' + pins[0]);
            return {choices: frequencies?.rank(pinned) ?? pinned, sounds: []};
        }
        const paths = Array.from({length: n + 1}, () => []);
        paths[0].push({word: '', py: '', cost: 0});
        const constrained = fixed || breaks.length;
        const matches = (py, start) => {
            for (const p of py.split(' ')) {
                if (!edges[start]?.some(edge => edge.sounds.includes(p)))
                    return false;
                start += p.length;
            }
            return true;
        };
        for (let i = 0; i < n; i++) {
            if (!paths[i].length)
                continue;
            const heads = ranked(paths[i], 16);
            const append = (end, items, penalty = 0) => {
                let used = 0;
                for (const item of items) {
                    if (constrained && !penalty && !matches(item.py, i))
                        continue;
                    for (const head of heads) {
                        paths[end].push({
                            word: head.word + item.word,
                            py: head.py ? head.py + ' ' + item.py : item.py,
                            cost: head.cost + item.cost + penalty,
                            learnable: i === 0 && !penalty,
                        });
                    }
                    if (++used >= (i === 0 && end === n ? 48 : 6))
                        break;
                }
            };
            // Visit each reachable word end once, regardless of how many
            // different syllable paths lead to that same numeric span.
            const ends = new Set([i]);
            for (const start of ends) {
                for (const edge of edges[start])
                    ends.add(edge.end);
                if (start !== i)
                    append(start, this.lookup(code.slice(i, start)));
            }
            if (i < fixed)
                continue;
            if (!complete && !breaks.some(b => b > i && b <= n) && n - i < 7)
                append(n, this.lookup(code.slice(i) + '1'), 60);
            if (!complete && i + 1 < n && !edges[i].length)
                append(i + 1, this.lookup(code[i] + '0').slice(0, 2), 180);
        }
        if (!constrained) {
            for (const item of this.lookup(code + '0'))
                paths[n].push({...item, cost: item.cost + (complete ? 44 : 32)});
            if (complete)
                for (const item of this.lookup(code + '1'))
                    paths[n].push({...item, cost: item.cost + 85});
        }
        const base = ranked(paths[n], 36);
        const choices = frequencies?.rank(base) ?? base;
        const sounds = edges[fixed].flatMap(edge => edge.sounds);
        const order = new Map();
        for (const choice of choices) {
            const py = choice.py.split(' ')[pins.length];
            if (!order.has(py))
                order.set(py, order.size);
        }
        sounds.sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99) || b.length - a.length);
        return {choices, sounds};
    }

    decode(code) {
        return [...new Set(this.query(code).choices.map(choice => choice.py))];
    }
}
