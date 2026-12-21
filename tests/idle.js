
// Injected only into the temporary Shell under tests/desktop.sh. Count
// PadKeys callbacks, not all of the compositor's wakeups.
async function runTest(ext) {
    const sleep = ms => new Promise(resolve => later(ms, resolve));
    const pss = pid => Number(read('/proc/' + pid + '/smaps_rollup')
        .match(/^Pss:\s+(\d+)/m)[1]);
    await sleep(3500);
    ext.dismiss();
    await sleep(1000);
    const counts = {};
    for (const key of ['tick', 'detect', 'toolbar', 'modeUpdate', 'draw', 'loadData']) {
        counts[key] = 0;
        const original = ext[key];
        if (original) {
            ext[key] = (...args) => {
                counts[key]++;
                return original.apply(ext, args);
            };
        }
    }
    const start = GLib.get_monotonic_time();
    await sleep(10000);
    const shell = pss('self');
    const helper = ext.helper ? pss(ext.helper.get_identifier()) : 0;
    console.log('PKTEST idle', JSON.stringify({ms: (GLib.get_monotonic_time() - start) / 1000,
        counts, visible: ext.kb.visible, t9Loaded: !!ext.decoder, shellKiB: shell,
        helperKiB: helper, totalKiB: shell + helper}));
    if (ext.kb.visible || ext.decoder || ext.helper || Object.values(counts).some(n => n > 0))
        throw new Error('Unexpected work during hidden idle interval');
    await Main.extensionManager._callExtensionDisable(ext.uuid);
    GLib.file_set_contents(GLib.get_home_dir() + '/done', 'done');
}
