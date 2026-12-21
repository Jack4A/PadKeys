// No access to the user's real history, including when run directly.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {WordHistory} from '../extension/dictionary.js';
import {encode} from '../extension/core.js';

function check(value, name) {
    if (!value)
        throw new Error(name);
}

const history = new WordHistory();
history.dir = GLib.dir_make_tmp('padkeys-history-XXXXXX');
const left = {word: '明天', py: 'ming tian', learnable: true};
const right = {word: '见', py: 'jian', learnable: true};
const a = encode(left.py), b = encode(right.py);
const learn = item => history.record(encode(item.py), item);
const wait = ms => new Promise(resolve => GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, ms, resolve));
async function drain() {
    history.close();
    for (let i = 0; i < 100 && history.writing; i++)
        await wait(20);
    check(!history.pending.size && !history.pages.size && !history.undo &&
        !history.previous && !history.timer && !history.writing, 'resources after hide');
}

try {
    learn(left);
    learn(right);
    history.reset();
    check(!learn(left).length, 'one-off suggestion');
    learn(right);
    history.backspace();
    check(history.open(a).links[0].n === 1 && history.open(b).terms[0].n === 1, 'cross-page undo');
    history.record(a, left, '。');
    learn(right);
    check(history.open(a).links[0].n === 1, 'punctuation');
    history.reset();
    learn(left);
    learn(right);
    history.close();
    check(learn(left)[0]?.word === '见', 'immediate reopen');
    history.backspace();
    await drain();
    check(learn(left)[0]?.word === '见', 'persisted suggestion');
    history.manage({...right, code: b}, 'forget', true);
    check(!history.open(a).links.length && !history.open(b).terms.length, 'forget suggestion');
    for (let i = 2; i <= 9; i++) {
        const code = String(i) + '2';
        history.record(code, {word: '例', py: 'li', learnable: true});
        history.reset();
        check(history.pages.size <= 2, 'decoded page bound');
    }
    await drain();
    for (let i = 2; i <= 9; i++) {
        const file = history.file(String(i));
        const mode = file.query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null);
        check((mode.get_attribute_uint32('unix::mode') & 0o777) === 0o600, 'private file');
        check(history.open(String(i)).terms.length, 'eviction lost a change');
    }
    await drain();
    GLib.file_set_contents(history.file('6').get_path(), 'not JSON');
    check(!history.open('6').terms.length, 'corrupt page');
    print('PASS · 关联、撤销、标点隔断、异步重开、删除、分页上限和文件权限');
} finally {
    await drain();
    for (let i = 2; i <= 9; i++)
        GLib.unlink(history.file(String(i)).get_path());
    GLib.rmdir(history.dir);
}
