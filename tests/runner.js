

async function runTest(ext) {
    const dock = Gio.File.new_for_path(GLib.get_home_dir() + '/input/event99');
    ext.detect = () => dock.query_exists(null);
    ext.scheduleScan();
    const sleep = ms => new Promise(resolve => later(ms, resolve));
    const log = (...args) => console.log('PKTEST', ...args);
    const capture = async name => {
        const file = Gio.File.new_for_path(GLib.get_home_dir() + '/' + name + '.png');
        const stream = file.create(Gio.FileCreateFlags.NONE, null);
        const m = Main.layoutManager.keyboardMonitor;
        const h = ext.kb.height;
        await new Shell.Screenshot().screenshot_area(0, Math.round(m.height - h - 6),
            m.width, Math.round(h + 6), stream);
        stream.close(null);
    };
    const seat = global.stage.context.get_backend().get_default_seat();
    const touch = seat.create_virtual_device(Clutter.InputDeviceType.TOUCHSCREEN_DEVICE);
    const down = (button, slot = 0) => {
        const [x, y] = button.get_transformed_position();
        const [w, h] = button.get_transformed_size();
        touch.notify_touch_down(GLib.get_monotonic_time(), slot, x + w / 2, y + h / 2);
    };
    const up = (slot = 0) => touch.notify_touch_up(GLib.get_monotonic_time(), slot);
    const poke = async (button, slot = 0) => {
        down(button, slot);
        await sleep(55);
        up(slot);
        await sleep(85);
    };
    const tap = async keys => {
        for (const id of keys) {
            await poke(ext.buttons.get(id));
        }
        await sleep(300);
        log('tap', keys, panel()?.showLookupTable, panel()?.table?.slice(0, 4));
    };
    await sleep(1400);
    Main.overview.hide();
    await sleep(2100);
    log('initial', ext.external, ext.kb.visible, ext.hardware, ext.mode, !!Main.inputMethod.currentFocus, !!ext.decoder, global.display.focus_window?.title, !!Main.inputMethod._context);
    if (!ext.kb.visible) throw new Error('keyboard did not open automatically');
    await sleep(400);
    log('glass', !!ext.blur || ext.kb.has_style_class_name('bms-keyboard-surface'));
    log('lazy', !ext.decoder && !ext.indexStream);
    await tap('nihao');
    await capture('abc');
    await tap(['space']);
    await poke(ext.buttons.get('globe'));
    await capture('picker');
    await poke(ext.picker.get_child_at_index(1));
    const monitor = Main.layoutManager.keyboardMonitor;
    const landscape = monitor.width > monitor.height;
    const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
    const originalRow = () => ext.spell.get_children().filter(b => b.visible).map(b => b.label).join('');
    if (!!ext.side !== landscape || (!landscape && originalRow() !== '!:;@-/()'))
        throw new Error('Wrong nine-key orientation');
    const x = actor => actor.get_transformed_position()[0];
    const sideTest = async () => {
        const main = ext.keypad;
        const {keys, grid, tabs, flip} = ext.side;
        const letters = ext.buttons.get('t2');
        const geometry = nineGeometry(monitor.width / scale, monitor.height / scale);
        log('pane-widths', main.width / scale, grid.width / scale);
        if (Math.abs(main.width / scale - geometry.main) > 2 ||
            Math.abs(grid.width / scale - geometry.side) > 2)
            throw new Error('Pane widths do not match thumb layout');
        const decoder = ext.decoder;
        const current = ext.choices;
        const check = left => {
            if (ext.keypad !== main || ext.decoder !== decoder || ext.choices !== current ||
                ext.code !== '94664486' || ext.buttons.get('t2') !== letters ||
                ext.side.keys[0] !== keys[0] || (x(main) < x(grid)) !== left ||
                (x(tabs) < x(flip)) === left || x(ext.buttons.get('t2')) >= x(ext.buttons.get('t3')))
                throw new Error('Side layout or composition changed');
        };
        check(false);
        await poke(flip);
        check(true);
        if (read(ext.store + '-side').trim() !== 'left') throw new Error('Missing side preference');
        await capture('nine-left');
        await poke(ext.buttons.get('123'));
        check(true);
        await capture('nine-number');
        if (keys[6].label !== '6' || ext.sidePage !== '数字') throw new Error('Numeric keypad');
        if (Main.inputMethod.currentFocus) {
            await poke(keys[6]);
        } else {
            const insert = ext.listener.insert.bind(ext.listener);
            ext.listener.insert = async (...args) => { await sleep(220); return insert(...args); };
            await poke(keys[6]);
            ext.pressSide('7');
            ext.pressSide('8');
            await sleep(650);
            if (ext.pendingLiteral || ext.committing) throw new Error('Literal insertion stuck');
            ext.listener.insert = insert;
        }
        await sleep(180);
        check(true);
        await poke(tabs.get_child_at_index(2));
        await capture('nine-edit');
        if (keys[5].label !== '退格') throw new Error('Editing keypad');
        if (!Main.inputMethod.currentFocus) {
            await poke(keys[5]);
            await poke(keys[5]);
        }
        await poke(keys[5]);
        check(true);
        await poke(tabs.get_first_child());
        await poke(flip);
        check(false);
        if (keys[0].label !== '，') throw new Error('Missing punctuation');
    };
    await capture('nine-empty');
    await tap(['t9','t4','t6','t6','t4','t4','t8','t6']);
    log('paged', !!ext.indexStream && ext.decoder.data.blocks.size <= 16 && ext.decoder.data.directories.size <= 4);
    await capture('nine');
    if (landscape)
        await sideTest();
    log('orientation', landscape ? 'dual' : 'portrait', true);
    if (GLib.getenv('T9_CHECK') === '1' && !Main.inputMethod.currentFocus) {
        // Slow the real AT-SPI insert. The next digits must survive, a
        // correction edits only the pending composition, and it is never
        // committed to the application automatically.
        const insert = ext.listener.insert.bind(ext.listener);
        ext.listener.insert = async (...args) => {
            await sleep(300);
            return insert(...args);
        };
        await poke(ext.bar.get_first_child());
        if (!ext.committing) throw new Error('AT-SPI delay missing');
        for (const id of ['t6', 't3', 'BackSpace', 't4', 't4', 't2', 't6'])
            ext.press(id);
        await sleep(600);
        if (ext.pendingDigits || ext.code !== '64426' || ext.choices[0]?.word !== '你好')
            throw new Error('Lost fast typing during commit');
        ext.press('clear');
        // A focus reset during a delayed response must not deliver the
        // next digits to the new field or learn a second word.
        ext.listener.insert = async () => { await sleep(100); return true; };
        ext.digits('64');
        const pending = ext.commitChoice(0);
        ext.press('t9');
        ext.reset();
        await pending;
        if (ext.pendingDigits || ext.code || ext.committing || ext.history.open('6').terms.length)
            throw new Error('Stale input after focus reset');
        ext.listener.insert = insert;
        log('type-ahead', true);
    } else {
        await poke(ext.bar.get_first_child());
        await sleep(360);
    }
    // Verify local Hanzi and readings without a second conversion by WowType.
    if (GLib.getenv('T9_CHECK') === '1') {
        for (const [code, py, word] of [
            ['962464', 'wo ai ni', '我爱你'], ['943943', 'xie xie', '谢谢'],
            ['92626', 'wan an', '晚安'], ['92462', 'zai ma', '在吗'],
            ['5485426', 'jiu jian', '九键'], ['6442662', 'ni hao ma', '你好吗'],
        ]) {
            await tap([...code].map(digit => 't' + digit));
            const choices = ext.choices.map(c => c.word);
            log('t9', code, ext.choices[0]?.py, JSON.stringify(choices.slice(0, 6)));
            if (ext.choices[0]?.py !== py || choices[0] !== word || panel()?.showLookupTable)
                throw new Error('Missing T9 candidate ' + word);
            await tap(['clear']);
        }
        const sound = py => [...ext.buttons.values(), ...ext.spellSlots].find(button => button.visible && button.label === py);
        await tap(['t9']);
        await poke(sound('zai'));
        if (ext.code !== '924' || ext.pins[0] !== 'zai') throw new Error('Incomplete syllable');
        await poke(ext.buttons.get('BackSpace'));
        if (ext.code !== '9' || ext.pins.length) throw new Error('Undo completion');
        await poke(ext.buttons.get('clear'));
        await tap(['t6', 't4']);
        await poke(sound('mi'));
        if (ext.choices[0]?.word !== '米' || ext.pins[0] !== 'mi')
            throw new Error('Failed to pin mi');
        await tap(['BackSpace']);
        if (ext.code !== '64' || ext.pins.length)
            throw new Error('Backspace must unpin before deleting digits');
        await poke(sound('ni'));
        const swipe = async (dx, page) => {
            const candidate = ext.wordSlots[2];
            const [x, y] = candidate.get_transformed_position();
            down(candidate);
            await sleep(50);
            for (const factor of [.45, 1]) {
                touch.notify_touch_motion(GLib.get_monotonic_time(), 0,
                    x + candidate.width / 2 + factor * dx, y + candidate.height / 2);
                await sleep(50);
            }
            up();
            await sleep(130);
            if (ext.wordPage !== page || ext.code !== '64' || ext.menuChoice ||
                ext.wordSlots[0].label !== ext.choices[page * ext.pageSize].word)
                throw new Error('Page gesture selected a word or changed the wrong page');
        };
        await swipe(-74, 1);
        await swipe(74, 0);
        await swipe(74, 0);
        await swipe(-30, 0);
        await poke(ext.pageButtons[1]);
        if (ext.wordPage !== 1) throw new Error('Next button');
        await poke(ext.pageButtons[0]);
        if (ext.wordPage !== 0) throw new Error('Previous button');
        log('swipe', true);
        await tap(['sep', 't4', 't2', 't6']);
        if (ext.choices[0]?.word !== '你好' || ext.breaks[0] !== 2)
            throw new Error('Failed to retain a pin across new taps');
        await tap(['clear']);
        await tap(['t9', 't9', 'space']);
        log('t9-pins', !ext.code && !ext.pins.length && !ext.breaks.length);
        // During a tap the row may refresh or the finger may drift across
        // its edge. A different word or a deliberate slide must cancel.
        for (const test of ['slide', 'changed', 'refresh', 'drift']) {
            ext.digits('943943');
            await sleep(100);
            const candidate = ext.bar.get_child_at_index(1);
            if (candidate.label !== '这些')
                throw new Error('Unexpected second choice in ' + test);
            const [x, y] = candidate.get_transformed_position();
            const mid = x + candidate.width / 2;
            touch.notify_touch_down(GLib.get_monotonic_time(), 0, mid, y + 3);
            await sleep(40);
            if (test === 'changed') {
                ext.digits('64426');
            } else if (test === 'refresh') {
                ext.barState = null;
                ext.toolbar();
                if (ext.bar.get_child_at_index(1) !== candidate)
                    throw new Error('Replaced the active candidate button');
            } else {
                touch.notify_touch_motion(GLib.get_monotonic_time(), 0, mid, y - (test === 'slide' ? 36 : 4));
            }
            await sleep(35);
            up();
            await sleep(160);
            const cancel = test === 'changed' || test === 'slide';
            if (!!ext.code !== cancel)
                throw new Error('Unexpected candidate tap result in ' + test);
            if (cancel)
                ext.press('clear');
        }
        ext.dropData();
        await sleep(250);
        if (ext.history.pages.size || ext.history.pending.size || ext.history.undo || ext.history.previous)
            throw new Error('Retained word history after closing');
        ext.digits('943943');
        const rows = ext.history.open('9').terms;
        const count = word => rows.find(row => row.word === word)?.n;
        if (ext.choices[0].word !== '这些' || count('这些') !== 2 ||
            count('中国') !== 1 || count('谢谢') !== 1 || rows.length !== 3)
            throw new Error('Wrong selection history or ranking');
        const manage = async (word, command) => {
            await sleep(100);
            const candidate = ext.wordSlots.find(b => b.label === word && b.visible);
            down(candidate);
            await sleep(610);
            up();
            await sleep(90);
            if (ext.menuChoice?.word !== word || !sound(command))
                throw new Error('Failed to open ' + command);
            await poke(sound(command));
            if (ext.menuChoice || !ext.code)
                throw new Error('Unexpected menu commit');
        };
        await manage('谢谢', '置顶');
        if (ext.choices[0].word !== '谢谢') throw new Error('Not pinned');
        await manage('谢谢', '取消置顶');
        if (ext.choices[0].word !== '这些') throw new Error('Not unpinned');
        await manage('这些', '删除记忆');
        if (ext.choices[0].word !== '谢谢') throw new Error('Not forgotten');
        ext.press('clear');
        ext.digits('64426');
        await sleep(180);
        await poke(sound('mi'));
        const keypad = ext.keypad, pinned = ext.choices;
        // Feed a rotated geometry to the same code as monitor changes.
        for (const rotated of [true, false]) {
            const {width, height} = monitor;
            ext.arrangeNine((rotated ? height : width) / scale, (rotated ? width : height) / scale, scale);
            ext.toolbar();
            await sleep(180);
            if (!!ext.side !== (rotated ? !landscape : landscape) || ext.choices !== pinned ||
                ext.keypad !== keypad || ext.pins[0] !== 'mi' || ext.code !== '64426')
                throw new Error('Composition discarded during rotation');
        }
        log('rotation', true);
        if (ext.choices[0].word !== '米糕') throw new Error('Wrong sound');
        await capture('sound');
        await poke(sound('逐字'));
        await poke(ext.wordSlots[0]);
        if (ext.code !== '426' || ext.segments[0]?.word !== '米') throw new Error('Lost suffix');
        await poke(ext.buttons.get('BackSpace'));
        if (ext.code !== '64426' || !ext.single) throw new Error('Failed to undo segment');
        await poke(ext.wordSlots[0]);
        await poke(sound('hao'));
        await poke(ext.wordSlots[0]);
        await sleep(300);
        if (!ext.history.open('6').terms.some(t => t.word === '米好' && t.picks === 1))
            throw new Error('Did not learn segmented word');
        await poke(ext.buttons.get('BackSpace'));
        if (ext.history.open('6').terms.some(t => t.word === '米好'))
            throw new Error('Did not roll back learning');
        await poke(ext.buttons.get('BackSpace'));
        if (landscape) {
            await poke(ext.side.keys[1]);
            await sleep(160);
            await poke(ext.buttons.get('BackSpace'));
        }
        log('mobile', true);
        log('learned', true);
    }
    await tap(['t6', 't4']);
    await poke(ext.buttons.get('globe'));
    await poke(ext.picker.get_last_child());
    if (ext.code !== '64' || ext.buttons.get('lang').label !== 'ABC')
        throw new Error('Cancelling the picker should preserve input');
    const languageX = ext.buttons.get('lang').get_transformed_position()[0];
    await tap(['lang']);
    await capture('english');
    const englishX = ext.buttons.get('lang').get_transformed_position()[0];
    log('language-position', languageX, englishX);
    if (ext.side || (!landscape && Math.abs(englishX - languageX) > 2))
        throw new Error('Language key moved between layouts');
    if (ext.drawnLayout !== 'abc' || ext.mode !== 'en' || ext.code || ext.decoder ||
        ext.buttons.get('lang').label !== '中文' || read(ext.store).trim() !== 'nine')
        throw new Error('ABC did not temporarily switch nine-key to English QWERTY');
    await tap(['123','more','back']);
    if (ext.drawnLayout !== 'abc')
        throw new Error('Symbols did not return to English');
    await tap(['Shift','a','b']);
    await tap(['lang']);
    if (ext.drawnLayout !== 'nine' || ext.mode === 'en' || ext.decoder)
        throw new Error('Chinese did not return to lazy nine-key');
    if (!!ext.side !== landscape || Math.abs(x(ext.buttons.get('lang')) - languageX) > 2)
        throw new Error('Nine-key position changed on returning from ABC');
    log('language-roundtrip', true);
    await tap(['lang']);
    await poke(ext.buttons.get('globe'));
    await poke(ext.picker.get_first_child());
    await sleep(180);
    if (ext.drawnLayout !== 'abc' || !ext.chinese || read(ext.store).trim() !== 'abc')
        throw new Error('Explicit selection did not enable 26-key Pinyin');
    await poke(ext.buttons.get('globe'));
    await poke(ext.picker.get_child_at_index(2));
    await tap(['lang','c','BackSpace']);
    if (ext.drawnLayout !== 'full')
        throw new Error('Language switch changed full keyboard layout');
    log('unloaded', !ext.decoder && !ext.indexStream);
    await capture('full');
    await tap(['Ctrl','a','x']);
    down(ext.buttons.get('Ctrl_R'));
    await sleep(1400);
    log('right-held', ext.held.has('Ctrl_R'));
    up();
    await sleep(180);
    log('right-released', !ext.held.has('Ctrl_R') && !ext.keys.has('Ctrl_R'));
    await tap(['b']);
    down(ext.buttons.get('Ctrl'));
    await sleep(450);
    await poke(ext.buttons.get('a'), 1);
    await sleep(150);
    log('left-held', ext.held.has('Ctrl'));
    up();
    await sleep(90);
    await tap(['y']);
    down(ext.buttons.get('Ctrl_R'));
    await sleep(400);
    dock.create(Gio.FileCreateFlags.NONE, null).close(null);
    await sleep(450);
    log('plugged', ext.kb.visible);
    log('cleared', ext.keyCounts.size === 0 && ext.held.size === 0);
    up();
    dock.delete(null);
    await sleep(450);
    log('removed', ext.kb.visible);
    await poke(ext.bar.get_last_child());
    await sleep(350);
    log('manual-hide', ext.kb.visible);
    log('hidden-free', !ext.blur && !ext.decoder && !ext.indexStream && !ext.buttons);
    await poke(ext.indicator);
    await sleep(350);
    log('manual-show', ext.kb.visible);
    if (ext.buttons.has('Ctrl_R')) {
        down(ext.buttons.get('Ctrl_R'));
        await sleep(420);
        if (!ext.held.has('Ctrl_R')) throw new Error('missing press before focus change');
        GLib.file_set_contents(GLib.get_home_dir() + '/switch-window', 'switch');
        await sleep(700);
        log('focus-release', global.display.focus_window?.title === 'PadKeys focus test' &&
            !ext.held.size && !ext.keyCounts.size);
        up();
    }
    // Let Mutter dispatch the queued touch-up before disposing the test device.
    await sleep(350);
    touch.run_dispose();
    // Keep accessibility enabled in this throwaway session so disable
    // must hand back a fully populated native keyboard.
    ext.settings.set_boolean('screen-keyboard-enabled', true);
    const original = ext.kb;
    await Main.extensionManager._callExtensionDisable(ext.uuid);
    log('native-restored', Main.keyboard.keyboardActor === original &&
        !!original._currentPage?.get_n_children() && original._aspectContainer.visible);
    ext.settings.set_boolean('screen-keyboard-enabled', false);
    log('disabled', !!Main.keyboard.keyboardActor);
    GLib.file_set_contents(GLib.get_home_dir() + '/done', 'done');
}
