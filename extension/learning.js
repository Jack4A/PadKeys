import {encode} from './core.js';

const same = (a, b) => a.code === b.code && a.py === b.py && a.word === b.word;
const term = ({code, py, word}) => ({code, py, word});
const valid = item => typeof item?.word === 'string' && /^\p{Script=Han}{1,8}$/u.test(item.word) &&
    typeof item.code === 'string' && /^[2-9]{1,32}$/.test(item.code) &&
    typeof item.py === 'string' && /^[a-z]{1,6}( [a-z]{1,6}){0,7}$/.test(item.py);
const full = item => item.code === encode(item.py);

export function canLearn(code, choice) {
    return choice?.learnable && valid({code, py: choice.py, word: choice.word});
}

// A page is immutable once published. A correction only needs the previous
// one or two page references, never a copy of the entire personal dictionary.
export class LearningPage {
    constructor(prefix, data = {}) {
        this.prefix = prefix;
        this.tick = Number.isSafeInteger(data?.tick) && data.tick >= 0 ? data.tick : 0;
        const recent = row => Number.isInteger(row?.n) && row.n >= 0 && row.n <= 64 &&
            Number.isInteger(row.last) && row.last >= 0 && row.last <= this.tick;
        this.terms = Array.isArray(data?.terms) ? data.terms.slice(0, 64).filter(row =>
            valid(row) && row.code[0] === prefix && recent(row) && typeof row.pin === 'boolean' &&
            Number.isInteger(row.picks) && row.picks >= 0 && row.picks <= row.n) : [];
        this.links = Array.isArray(data?.links) ? data.links.slice(0, 16).filter(row =>
            recent(row) && valid(row.left) && valid(row.right) && row.left.code[0] === prefix &&
            full(row.left) && full(row.right)) : [];
    }

    // Age in local selections, so there are no clock reads on digit presses,
    // background wakeups or wall-clock timestamps in the saved dictionary.
    weight(row) {
        return row.n * 2 ** ((row.last - this.tick) / 48);
    }

    update(fields) {
        return Object.assign(Object.create(LearningPage.prototype), this, fields);
    }

    bump(old) {
        return {n: Math.min(64, 1 + (old ? Math.round(this.weight(old)) : 0)), last: this.tick + 1};
    }

    pinned(item) {
        return this.terms.some(row => row.pin && same(row, item));
    }

    change(item, action, picked = false) {
        const old = this.terms.find(row => same(row, item));
        let terms = this.terms.filter(row => row !== old);
        if (action === 'forget') {
            const links = this.links.filter(row => !same(row.left, item) && !same(row.right, item) &&
                !same(join(row), item));
            return this.update({terms, links});
        }
        const count = action === 'learn' ? this.bump(old) : {n: old?.n ?? 0, last: old?.last ?? this.tick};
        const pin = action === 'learn' ? !!old?.pin : action === 'pin';
        if (action === 'pin')
            terms = terms.map(row => row.pin && row.code === item.code ? {...row, pin: false} : row);
        const picks = Math.min(count.n, (old?.picks ?? 0) + (picked ? 1 : 0));
        if (count.n || pin)
            terms.push({...term(item), ...count, pin, picks});
        if (terms.length > 64) {
            const score = row => row.pin ? Infinity : this.weight(row);
            const least = terms.reduce((a, b) => score(a) <= score(b) ? a : b);
            terms.splice(terms.indexOf(least), 1);
        }
        return this.update({terms, tick: action === 'learn' ? this.tick + 1 : this.tick});
    }

    link(left, right) {
        if (!full(left) || !full(right) || left.word === right.word ||
            left.word.length + right.word.length > 6 || left.code.length + right.code.length > 32)
            return this;
        const old = this.links.find(row => same(row.left, left) && same(row.right, right));
        const links = this.links.filter(row => row !== old);
        links.push({left: term(left), right: term(right), ...this.bump(old)});
        return this.update({tick: this.tick + 1, links: links.slice(-16)});
    }

    suggest(left) {
        return this.links.filter(row => same(row.left, left) && this.weight(row) > 1)
            .sort((a, b) => this.weight(b) - this.weight(a)).slice(0, 4)
            .map(row => ({...row.right, learnable: true}));
    }

    rank(code, choices, allowed) {
        const winners = [];
        const consider = (item, score) => {
            if (score <= 1 || (allowed && (!full(item) || !allowed(item.py))))
                return;
            // Only synthesize full codes. Shortcuts require a matching
            // dictionary entry, even when another reading shares the word.
            const base = choices.find(c => c.word === item.word && c.py === item.py && c.learnable);
            if (base || full(item))
                winners.push({choice: base ?? {word: item.word, py: item.py, learnable: true}, score});
        };
        // Two explicit confirmations of a reading can be different
        // homophones. Prefer the reading without merging their word counts.
        let readings;
        for (const row of this.terms) {
            if (row.code !== code)
                continue;
            consider(row, row.pin ? Infinity : this.weight(row));
            if (row.picks && full(row)) {
                readings ??= new Map();
                readings.set(row.py, (readings.get(row.py) ?? 0) + row.picks * this.weight(row) / row.n);
            }
        }
        if (readings) {
            for (const [py, strength] of readings) {
                if (strength <= 1)
                    continue;
                const choice = choices.find(c => c.py === py);
                if (choice)
                    winners.push({choice, score: 1 + Math.min(.05, strength / 1000)});
            }
        }
        for (const row of this.links) {
            if (row.left.code + row.right.code === code)
                consider(join(row), this.weight(row));
        }
        if (!winners.length)
            return choices;
        const result = new Map();
        for (const {choice} of winners.sort((a, b) => b.score - a.score)) {
            if (!result.has(choice.word))
                result.set(choice.word, choice);
        }
        for (const choice of choices) {
            if (!result.has(choice.word))
                result.set(choice.word, choice);
        }
        return [...result.values()];
    }
}

function join({left, right}) {
    return {word: left.word + right.word, py: left.py + ' ' + right.py, code: left.code + right.code};
}
