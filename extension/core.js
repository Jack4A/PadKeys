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

const empty = Object.freeze([]);
const interiorLimit = 6;

// Each dictionary item extends a sorted list of prefixes. Merge just
// enough heads to fill the beam. The heap uses insertion order as a
// tie-breaker, including across homophones and duplicate phrases.
function earlier(a, b) {
    return a.cost < b.cost || (a.cost === b.cost && a.order < b.order);
}

function sink(groups, i) {
    const group = groups[i];
    while (i * 2 + 1 < groups.length) {
        let child = i * 2 + 1;
        if (child + 1 < groups.length && earlier(groups[child + 1], groups[child]))
            child++;
        if (!earlier(groups[child], group))
            break;
        groups[i] = groups[child];
        i = child;
    }
    groups[i] = group;
}

function ranked(groups, limit) {
    // Each digit offset is consumed exactly once. Heapify in place.
    for (let i = (groups.length >> 1) - 1; i >= 0; i--)
        sink(groups, i);
    const seen = new Set();
    const result = [];
    while (groups.length && result.length < limit) {
        const best = groups[0];
        const {heads, item, cost, penalty} = best;
        const head = heads[best.pos++];
        if (best.pos < heads.length)
            best.cost = heads[best.pos].cost + item.cost + penalty;
        else {
            const tail = groups.pop();
            if (groups.length)
                groups[0] = tail;
        }
        if (groups.length)
            sink(groups, 0);
        const word = head.word + item.word;
        if (seen.has(word))
            continue;
        seen.add(word);
        result.push({word, cost, py: head.py ? head.py + ' ' + item.py : item.py,
            learnable: !head.word && item.learnable && (!penalty || best.shortcut)});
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
        this.cachedItems = 0;
        // Invalid digit spans recur while a phrase grows. Keep them
        // separately so they never evict parsed words or index blocks.
        this.misses = new Map();
        this.sounds = new Map();
        for (const py of data.syllables) {
            const code = encode(py);
            if (!this.sounds.has(code))
                this.sounds.set(code, []);
            this.sounds.get(code).push(py);
        }
    }

    // Unfiltered interior spans consume at most six entries. Never serve
    // that partial row to a full lookup, pinned reading or separator.
    lookup(code, interior = false) {
        const cached = this.cache.get(code);
        if (cached && (interior || !cached.partial))
            return cached.items;
        if (this.misses.has(code))
            return empty;
        const block = this.data.block(code);
        const key = code + '\t';
        const first = block.startsWith(key);
        const pos = first ? 0 : block.indexOf('\n' + key) + 1;
        const items = [];
        let partial = false;
        if (first || pos) {
            const end = block.indexOf('\n', pos);
            const learnable = !code.endsWith('1');
            const limit = interior ? interiorLimit + 1 : undefined;
            for (const entry of block.slice(pos + key.length, end).split(',', limit)) {
                if (interior && items.length === interiorLimit) {
                    partial = true;
                    break;
                }
                const a = entry.indexOf(':');
                const b = entry.indexOf(':', a + 1);
                items.push({cost: Number(entry.slice(0, a)), py: entry.slice(a + 1, b),
                    word: entry.slice(b + 1), learnable});
            }
        }
        if (!items.length)
            remember(this.misses, code, true, 384);
        else if (items.length <= 96) {
            if (cached) {
                this.cachedItems -= cached.items.length;
                this.cache.delete(code);
            }
            // Common predictions can have up to 96 readings. Charge by
            // item count too so a large row never increases the budget.
            while (this.cache.size >= 128 || this.cachedItems + items.length > 1792) {
                const oldest = this.cache.keys().next().value;
                this.cachedItems -= this.cache.get(oldest).items.length;
                this.cache.delete(oldest);
            }
            this.cache.set(code, {items, partial});
            this.cachedItems += items.length;
        }
        return items;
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
            return {choices: frequencies?.rank(code, pinned, py => py === pins[0]) ?? pinned, sounds: []};
        }
        const paths = Array.from({length: n + 1}, () => []);
        const root = [{word: '', py: '', cost: 0}];
        const extend = (end, heads, item, penalty, shortcut = false) => {
            paths[end].push({heads, item, penalty, shortcut, order: paths[end].length,
                pos: 0, cost: heads[0].cost + item.cost + penalty});
        };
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
            if (i && !paths[i].length)
                continue;
            const heads = i ? ranked(paths[i], 16) : root;
            const append = (end, items, penalty = 0) => {
                let used = 0;
                for (const item of items) {
                    if (constrained && !penalty && !matches(item.py, i))
                        continue;
                    extend(end, heads, item, penalty);
                    if (++used >= (i === 0 && end === n ? 48 : interiorLimit))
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
                    append(start, this.lookup(code.slice(i, start), !constrained && (i > 0 || start < n)));
            }
            if (i < fixed)
                continue;
            if (!complete && !breaks.some(b => b > i && b <= n) && n - i < 7)
                append(n, this.lookup(code.slice(i) + '1', i > 0), 60);
            if (!complete && i + 1 < n && !edges[i].length)
                append(i + 1, this.lookup(code[i] + '0', true).slice(0, 2), 180);
        }
        if (!constrained) {
            for (const item of this.lookup(code + '0'))
                extend(n, root, item, complete ? 44 : 32, true);
            if (complete)
                for (const item of this.lookup(code + '1'))
                    extend(n, root, item, 85);
        }
        const base = ranked(paths[n], 36);
        const choices = frequencies?.rank(code, base, constrained ? py => matches(py, 0) : null) ?? base;
        const sounds = edges[fixed].flatMap(edge => edge.sounds);
        const order = new Map();
        for (const choice of choices) {
            const py = choice.py.split(' ')[pins.length];
            if (!order.has(py))
                order.set(py, order.size);
        }
        // A single remaining digit often has no standalone syllable.
        // Offer the dictionary's real readings as explicit completions.
        if (n - fixed === 1 && !breaks.includes(n)) {
            for (const py of order.keys()) {
                if (sounds.length >= 12)
                    break;
                if (py && py.length > 1 && encode(py)[0] === code[fixed] &&
                    this.sounds.get(encode(py))?.includes(py) && !sounds.includes(py))
                    sounds.push(py);
            }
        }
        sounds.sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99) || b.length - a.length);
        return {choices, sounds};
    }

    decode(code) {
        return [...new Set(this.query(code).choices.map(choice => choice.py))];
    }
}
