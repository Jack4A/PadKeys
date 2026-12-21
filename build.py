#!/usr/bin/env python3
"""Compile Wanxiang Lite to paged, local nine-key lookups."""
import hashlib
import itertools
import json
import math
import os
from pathlib import Path
import re
import shutil
import sqlite3
import sys
import tempfile
import urllib.request
import zipfile

VERSION = 'v18.4.1'
URL = f'https://github.com/amzxyz/rime-wanxiang/releases/download/{VERSION}/rime-wanxiang-lite.zip'
SHA256 = '5da07fe83b286e389ba1aa936f392e69e3599ee1d72e0762944d4285dee562a8'
KEYS = str.maketrans('abcdefghijklmnopqrstuvwxyz', '22233344455566677778889999', ' ')
TABLES = ('zi', 'jichu', 'duoyin', 'diming', 'mingren', 'yiren')
PAGE = 8192


def verify(path):
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != SHA256:
            raise ValueError(f'万象 Lite {VERSION} 校验失败，请检查 {path}')


def archive():
    override = os.getenv('PADKEYS_WANXIANG_ZIP')
    cache = Path(os.getenv('XDG_CACHE_HOME') or Path.home() / '.cache') / 'padkeys'
    path = Path(override) if override else cache / f'wanxiang-lite-{VERSION}.zip'
    if override or path.exists():
        verify(path)
    else:
        cache.mkdir(parents=True, exist_ok=True)
        print('下载万象 Lite', VERSION, flush=True)
        with tempfile.TemporaryDirectory(dir=cache) as work:
            temp = Path(work) / 'download'
            with urllib.request.urlopen(URL, timeout=60) as response, temp.open('wb') as out:
                shutil.copyfileobj(response, out)
            verify(temp)
            temp.replace(path)
    return path


def table(z, name):
    with z.open(f'dicts/{name}.dict.yaml') as stream:
        for line in stream:
            if line.strip() == b'...':
                break
        for line in stream:
            if line.strip() and not line.startswith(b'#'):
                yield line.decode().strip().split('\t')


def entries(z, syllables):
    abbrev = {word: code for word, code in table(z, 't9_abbrev') if code.isalpha() and code.isascii()}

    def terms():
        for line in Path(__file__).with_name('t9-phrases.txt').read_text().splitlines():
            if line and not line.startswith('#'):
                word, py = line.split('\t')
                yield word, py, 3000000
        for name in TABLES:
            for row in table(z, name + '.lite'):
                if len(row) == 3 and row[2].isdigit():
                    yield row[0], row[1], int(row[2])

    for word, py, freq in terms():
        if not re.fullmatch('[a-z]+( [a-z]+)*', py) or not word.isalpha():
            continue
        code = py.translate(KEYS)
        if len(code) > 32:
            continue
        parts = py.split()
        if len(parts) == 1:
            syllables.add(py)
        cost = round(10 * math.log(1000000000 / (1 + freq)))
        yield code, cost, py, word
        if len(parts) == 1:
            # A pinned syllable has its own longer list of homophones.
            yield '0' + py, cost, py, word
        # Reserve 0 and 1 for abbreviations and final-syllable predictions.
        if word in abbrev and abbrev[word] == ''.join(p[0] for p in parts):
            yield abbrev[word].translate(KEYS) + '0', cost, py, word
        if freq >= 5000 or len(parts) == 1 and freq >= 100:
            for n in range(1, len(parts[-1])):
                yield code[:-n] + '1', cost + 5 * n, py, word


def pack(code, group):
    pinned = code.startswith('0')
    seen = set()
    counts = {}
    line = bytearray(code.encode() + b'\t')
    for _, cost, py, word in group:
        if (py, word) in seen or (not pinned and len(seen) >= 24 and counts.get(py, 0) >= 6):
            continue
        item = f'{cost}:{py}:{word},'.encode()
        if len(line) + len(item) > PAGE or len(seen) >= (192 if pinned else 96):
            break
        line.extend(item)
        seen.add((py, word))
        counts[py] = counts.get(py, 0) + 1
    line[-1] = 10
    return line


def write_index(rows, dest, syllables):
    roots, directory = [], []
    block = bytearray()
    count = 0
    with dest.open('wb') as stream:
        def flush(last=False):
            directory.append([first, stream.tell(), len(block)])
            stream.write(block)
            block.clear()
            if len(directory) == 128 or last:
                data = (json.dumps(directory, separators=(',', ':')) + '\n').encode()
                assert len(data) <= PAGE
                roots.append([directory[0][0], stream.tell(), len(data)])
                stream.write(data)
                directory.clear()

        for code, group in itertools.groupby(rows, key=lambda row: row[0]):
            line = pack(code, group)
            if len(block) + len(line) > PAGE:
                flush()
            if not block:
                first = code
            block.extend(line)
            count += 1
        if block:
            flush(last=True)
    if not roots or not syllables:
        raise ValueError('缺少万象拼音数据')
    dest.with_suffix('.pages').write_text(json.dumps(
        dict(roots=roots, syllables=sorted(syllables)), separators=(',', ':')))
    print(count, '组九键编码，索引', dest.stat().st_size, '字节')


def compile_index(dest):
    path = archive()
    syllables = set()
    with tempfile.TemporaryDirectory(dir=dest.parent) as work:
        db = sqlite3.connect(Path(work) / 'sort.db')
        try:
            db.executescript('PRAGMA temp_store=FILE; PRAGMA journal_mode=OFF; '
                             'CREATE TABLE terms(code TEXT,cost INTEGER,py TEXT,word TEXT);')
            with zipfile.ZipFile(path) as z:
                db.executemany('INSERT INTO terms VALUES(?,?,?,?)', entries(z, syllables))
            rows = db.execute('SELECT * FROM terms ORDER BY code,cost,rowid')
            write_index(rows, dest, syllables)
        finally:
            db.close()


if __name__ == '__main__':
    compile_index(Path(sys.argv[1]))
