// Each key has an identifier and an optional relative width.
const chars = s => Array.from(s);
export const groups = ['', '', 'abc', 'def', 'ghi', 'jkl', 'mno', 'pqrs', 'tuv', 'wxyz'];
export const layouts = {
    abc: [
        chars('qwertyuiop'),
        [[null, .5], ...chars('asdfghjkl'), [null, .5]],
        [['Shift', 1.5], ...chars('zxcvbnm'), ['BackSpace', 1.5]],
        ['globe', '123', ['lang', 1.2], ',', ['space', 3.3], '.', ['Return', 1.5]],
    ],
    nine: [
        [',', 'sep', 't2', 't3', 'BackSpace'],
        ['.', 't4', 't5', 't6', 'clear'],
        ['?', 't7', 't8', 't9', 'Return'],
        // Same left-hand targets as QWERTY, on a five-unit grid.
        [['globe', .5], ['123', .5], ['lang', .6], ['space', 2.4], '0'],
    ],
    symbols: [
        chars('1234567890'),
        chars('@#$%&*-+()'),
        [...chars('!?/:;"\'='), ['BackSpace', 2]],
        ['back', 'more', ',', ['space', 5], '.', 'Return'],
    ],
    more: [
        chars('1234567890'),
        chars('~`^_[]{}<>'),
        [...chars('\\|@#$%&*'), ['BackSpace', 2]],
        ['back', '123', ',', ['space', 5], '.', 'Return'],
    ],
    full: [
        ['Escape', ...Array.from({length: 12}, (_, i) => 'F' + (i + 1)), 'Delete', 'Insert'],
        [...chars('`1234567890-='), ['BackSpace', 2]],
        [['Tab', 1.5], ...chars('qwertyuiop[]'), ['\\', 1.5]],
        [['Caps', 1.8], ...chars("asdfghjkl;'"), ['Return', 2.2]],
        [['Shift', 2], ...chars('zxcvbnm,./'), 'Home', 'Up', 'Page_Up'],
        [['Ctrl', 1.4], 'Super', 'Alt', 'globe', ['lang', 1.1], ['space', 3], ['Ctrl_R', 1.5],
            'End', 'Left', 'Down', 'Right', 'Page_Down'],
    ],
};
export const shifted = Object.fromEntries(
    chars("`1234567890-=[]\\;',./").map((c, i) => [c, '~!@#$%^&*()_+{}|:"<>?'[i]]));
export const names = {
    Ctrl: '左 Ctrl', Ctrl_R: '右 Ctrl',
    globe: '切换键盘布局', Return: '回车', BackSpace: '⌫', Escape: 'Esc', Delete: 'Del',
    Left: '←', Right: '→', Up: '↑', Down: '↓', Page_Up: 'PgUp', Page_Down: 'PgDn',
    space: '空格', Shift: '⇧', Super: 'Super', Insert: 'Ins', more: '#+=',
    sep: '1   分词', clear: '清空', back: '返回',
};

// Only landscape Chinese nine-key uses this keypad. All pages share the
// same 4 × 4 buttons, independently of the pinyin digit keys.
export const sidePages = {
    '符号': chars('，。？！、；：…「」《》（）—～'),
    '数字': chars('123+456−789%.0:/'),
    '编辑': ['行首', '←', '→', '行尾', '撤销', '退格', '删除', '全选', ...chars('（）「」，。？！')],
};

export function nineGeometry(width, height) {
    if (width <= height)
        return null;
    const compact = width < 970 || height < 720;
    return {
        main: Math.min(605, Math.floor(width * (compact ? .56 : .51))),
        side: Math.min(490, Math.floor(width * (compact ? .41 : .40))),
    };
}
