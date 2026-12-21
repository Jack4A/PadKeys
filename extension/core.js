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

// The directory stores the first key, byte offset and length of each
// sorted block. Never materialize the full dictionary on the JS heap.
export class PageIndex {
    constructor(pages, readBlock) {
        this.pages = pages;
        this.readBlock = readBlock;
        this.blocks = new Map();
    }

    block(code) {
        let lo = 0;
        let hi = this.pages.length;
        while (lo + 1 < hi) {
            const mid = (lo + hi) >>> 1;
            if (this.pages[mid][0] <= code)
                lo = mid;
            else
                hi = mid;
        }
        let text = this.blocks.get(lo);
        if (text === undefined) {
            const [, offset, length] = this.pages[lo];
            text = this.readBlock(offset, length);
            if (text.length !== length || !text.endsWith('\n'))
                throw new Error('Incomplete PadKeys index block');
            if (this.blocks.size >= 32)
                this.blocks.delete(this.blocks.keys().next().value);
        } else {
            this.blocks.delete(lo);
        }
        this.blocks.set(lo, text);
        return text;
    }
}

export class Decoder {
    constructor(data) {
        this.data = data;
        this.cache = new Map();
        this.prefix = '';
        this.best = [[{cost: 0, py: ''}]];
        this.prefixes = new Map();
        for (let i = 0; i < digits.length; i++) {
            const d = digits[i];
            if (!this.prefixes.has(d))
                this.prefixes.set(d, []);
            this.prefixes.get(d).push(String.fromCharCode(97 + i));
        }
        // A partial last syllable can still be sent to WowType.
        for (const p of ['zh', 'ch', 'sh', 'ji', 'qi', 'xi', 'yu', 'gu', 'hu', 'ku',
            'ni', 'li', 'mi', 'di', 'ti', 'bi', 'pi', 'zu', 'su', 'cu', 'lu', 'ru',
            'zho', 'cho', 'sho', 'zha', 'cha', 'sha', 'zhu', 'chu', 'shu', 'xio',
            'jio', 'qio', 'gua', 'kua', 'hua', 'xua', 'qua', 'jua', 'yua', 'zhuo',
            'shua', 'chua', 'zhua', 'shuan', 'chuan', 'zhuan']) {
            const d = encode(p);
            if (!this.prefixes.has(d))
                this.prefixes.set(d, []);
            this.prefixes.get(d).push(p);
        }
        // Cache both penalties once. Candidate arrays from lookup() stay
        // immutable and can be used directly across taps and backspaces.
        this.completions = new Map();
        for (const [part, values] of this.prefixes) {
            this.completions.set(part, {
                final: values.map((py, k) => ({py, cost: 112 + k})),
                interior: values.map((py, k) => ({py, cost: 240 + k})),
            });
        }
    }

    lookup(code) {
        const cached = this.cache.get(code);
        if (cached !== undefined)
            return cached;
        let lo = 0;
        const data = typeof this.data === 'string' ? this.data : this.data.block(code);
        let hi = data.length;
        let result = [];
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            const start = data.lastIndexOf('\n', mid - 1) + 1;
            const tab = data.indexOf('\t', start);
            const key = data.slice(start, tab);
            if (key === code) {
                result = data.slice(tab + 1, data.indexOf('\n', tab))
                    .split(',').map(item => {
                        const [cost, py] = item.split(':');
                        return {cost: Number(cost), py};
                    });
                break;
            }
            if (key < code)
                lo = data.indexOf('\n', tab) + 1;
            else
                hi = start;
        }
        if (this.cache.size >= 512)
            this.cache.delete(this.cache.keys().next().value);
        this.cache.set(code, result);
        return result;
    }

    decode(code) {
        if (!code) {
            this.prefix = '';
            this.best.length = 1;
            return [];
        }
        // Only the last position accepts unfinished syllables. Save the
        // best five paths at interior positions across taps and backspaces.
        let common = 0;
        while (common < code.length - 1 && this.prefix[common] === code[common])
            common++;
        const best = this.best;
        best.length = common + 1;
        this.prefix = code.slice(0, common);
        for (let end = common + 1; end <= code.length; end++) {
            const options = new Map();
            const last = end === code.length;
            for (let i = Math.max(0, end - 26); i < end; i++) {
                const part = code.slice(i, end);
                const words = this.lookup(part);
                const suffixes = last || !words.length ? this.completions.get(part) : null;
                const extra = last ? suffixes?.final : suffixes?.interior;
                const count = words.length + (extra?.length ?? 0);
                if (!count)
                    continue;
                for (let j = 0; j < best[i].length; j++) {
                    const prev = best[i][j];
                    const head = prev.py ? prev.py + ' ' : '';
                    for (let k = 0; k < count; k++) {
                        const word = k < words.length ? words[k] : extra[k - words.length];
                        const py = head + word.py;
                        const cost = prev.cost + word.cost;
                        const old = options.get(py);
                        if (!old)
                            options.set(py, {py, cost});
                        else if (cost < old.cost)
                            old.cost = cost;
                    }
                }
            }
            // Updating a score in place preserves insertion order for ties.
            const ranked = [...options.values()].sort((a, b) => a.cost - b.cost);
            if (end === code.length)
                return ranked.slice(0, 24).map(item => item.py);
            best.push(ranked.slice(0, 5));
            this.prefix = code.slice(0, end);
        }
    }
}
