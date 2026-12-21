
// Run inside the isolated Shell. Time the digit handler through its next frame.
async function runTest(ext) {
    const wait = ms => new Promise(resolve => later(ms, resolve));
    await wait(1400);
    Main.overview.hide();
    await wait(2000);
    ext.forced = true;
    ext.layout = 'nine';
    ext.show();
    await wait(650);
    ext.loadData();
    if (ext.drawnLayout !== 'nine' || !ext.chinese)
        throw new Error('Nine-key Chinese input unavailable');
    const side = ext.side;
    const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
    if (side) {
        const {main, side: other} = nineGeometry(ext.width, Main.layoutManager.keyboardMonitor.height / scale);
        if (Math.abs(ext.keypad.width / scale - main) > 2 || Math.abs(side.grid.width / scale - other) > 2)
            throw new Error('Unexpected scaled pane widths');
    }
    const samples = [];
    const handlers = [];
    const queries = [];
    const query = ext.decoder.query.bind(ext.decoder);
    ext.decoder.query = (...args) => {
        const at = GLib.get_monotonic_time();
        const result = query(...args);
        queries.push((GLib.get_monotonic_time() - at) / 1000);
        return result;
    };
    const long = '946644866442674878326487248';
    let start = null;
    const signal = global.stage.connect('after-paint', () => {
        if (start !== null) {
            samples.push((GLib.get_monotonic_time() - start) / 1000);
            start = null;
        }
    });
    for (const code of ['64426', '94664486', '5485426', '962464', '943943', '92626', long, long]) {
        for (const digit of code) {
            start = GLib.get_monotonic_time();
            ext.press('t' + digit);
            handlers.push((GLib.get_monotonic_time() - start) / 1000);
            await wait(64);
            if (start !== null)
                throw new Error('No frame within one key interval');
        }
        if (ext.code !== code)
            throw new Error('Lost input');
        ext.press('clear');
        await wait(90);
    }
    global.stage.disconnect(signal);
    if (side !== ext.side)
        throw new Error('Rebuilt the side panel while typing');
    if (queries.length !== samples.length)
        throw new Error('Expected one query per digit');
    queries.sort((a, b) => a - b);
    samples.sort((a, b) => a - b);
    handlers.sort((a, b) => a - b);
    const p = (n, times = samples) => times[Math.ceil(times.length * n) - 1];
    console.log('PKTEST perf', JSON.stringify({keys: samples.length, median: p(.5), p95: p(.95),
        max: p(1), handlerMedian: p(.5, handlers), handlerP95: p(.95, handlers),
        queryMedian: p(.5, queries), queryP95: p(.95, queries),
        sideKeys: side?.keys.length ?? 0, scale,
        glass: !!ext.blur || ext.kb.has_style_class_name('bms-keyboard-surface')}));
    ext.dismiss();
    await Main.extensionManager._callExtensionDisable(ext.uuid);
    GLib.file_set_contents(GLib.get_home_dir() + '/done', 'done');
}
