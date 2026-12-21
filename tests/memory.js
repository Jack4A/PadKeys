
// Measure the delta in one isolated compositor. The module is already
// imported at baseline. Force GC only here, never on the user's desktop.
import System from 'system';

async function memoryTest(ext) {
    const wait = ms => new Promise(resolve => later(ms, resolve));
    const count = actor => actor ? 1 + actor.get_children().reduce((n, a) => n + count(a), 0) : 0;
    const measure = async phase => {
        await wait(500);
        System.gc();
        await wait(160);
        System.gc();
        const stats = read('/proc/self/smaps_rollup');
        const child = ext.probePid ? read('/proc/' + ext.probePid + '/smaps_rollup') : null;
        const field = name => Number(stats.match(new RegExp('^' + name + ': +([0-9]+)', 'm'))[1]);
        const result = {phase, anon: field('Pss_Anon'), pss: field('Pss'),
            actors: count(Main.keyboard.keyboardActor), stock: count(ext.kb?._aspectContainer),
            buttons: ext.buttons?.size ?? 0};
        if (child) {
            result.worker = Number(child.match(/^Pss: +(\d+)/m)[1]);
            result.pss += result.worker;
            result.anon += Number(child.match(/^Pss_Anon: +(\d+)/m)[1]);
        }
        console.log('PKTEST mem', JSON.stringify(result));
    };
    await wait(2000);
    Main.overview.hide();
    await wait(6000);
    System.gc();
    await wait(1000);
    await measure('before');
    ext.enable();
    await measure('idle');
    ext.forced = true;
    ext.layout = 'abc';
    ext.show();
    await measure('abc');
    ext.layout = 'nine';
    ext.draw();
    await measure('nine');
    const probe = GLib.getenv('RUST_PROBE');
    if (probe)
        startProbe(ext, probe);
    else
        ext.loadData();
    for (let i = 0; i < 16; i++) {
        const digits = '946644866442674878326487248' + (22 + i);
        for (let end = 1; end <= digits.length; end++)
            ext.decoder.decode(digits.slice(0, end));
    }
    await measure('decoded');
    ext.layout = 'full';
    ext.draw();
    await measure('full');
    ext.dismiss();
    await measure('hidden');
    await Main.extensionManager._callExtensionDisable(ext.uuid);
    await measure('disabled');
    GLib.file_set_contents(GLib.get_home_dir() + '/done', 'done');
}
