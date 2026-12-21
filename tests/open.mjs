import fs from 'node:fs';
import {Decoder, PageIndex} from '../extension/core.js';

export function open(path) {
    const fd = fs.openSync(path, 'r');
    const buffer = Buffer.alloc(8192);
    const pages = JSON.parse(fs.readFileSync(path.replace(/\.idx$/, '.pages')));
    const decoder = new Decoder(new PageIndex(pages, (offset, length) => {
        if (length > buffer.length || fs.readSync(fd, buffer, 0, length, offset) !== length)
            throw new Error('Invalid block');
        return buffer.toString('utf8', 0, length);
    }));
    return {decoder, close: () => fs.closeSync(fd)};
}
