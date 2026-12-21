#!/usr/bin/env python3
"""Compile the locally installed WowType dictionary to a sorted ASCII index."""
from collections import defaultdict
from pathlib import Path
import json
import math
import re
import sys

ALPHABET = "abcdefghijklmnopqrstuvwxyz"
T9 = str.maketrans(ALPHABET, "22233344455566677778889999")


def compile_index(source, dest):
    best = {}
    with source.open(encoding="utf-8") as data:
        for row in data:
            if row.startswith("#"):
                continue
            parts = row.rstrip().split("\t")
            if len(parts) != 3 or not parts[-1].isdigit():
                continue
            py, _, count = parts
            if len(py) > 26 or not re.fullmatch("[a-z]+( [a-z]+){0,5}", py):
                continue
            best[py] = max(best.get(py, 0), int(count))
    if len(best) < 1000:
        raise ValueError("无法解析 WowType 词库")
    rows = defaultdict(list)
    for py, freq in best.items():
        letters = py.replace(" ", "")
        digits = letters.translate(T9)
        # Negative log probability, in tenths. A multi-syllable word is
        # usually preferable to the same sequence of independent characters.
        cost = max(1, round(10 * math.log(200_000_000 / max(1, freq))))
        rows[digits].append((cost, py))
    # Bound reads on the Shell thread to one small block per cache miss.
    # Keep the sorted index byte-compatible with version 2.
    pages = []
    with dest.open("wb") as out:
        for digits in sorted(rows):
            values = sorted(rows[digits])
            # Always retain every single syllable, even when it is rare.
            payload = [f"{cost}:{py}" for i, (cost, py) in enumerate(values)
                       if i < 12 or " " not in py]
            line = (digits + "\t" + ",".join(payload) + "\n").encode("ascii")
            if not pages or pages[-1][2] + len(line) > 8192:
                pages.append([digits, out.tell(), 0])
            pages[-1][2] += len(line)
            out.write(line)
    dest.with_suffix(".pages").write_text(
        json.dumps(pages, separators=(",", ":")), encoding="ascii")
    print(f"已生成 {len(rows):,} 组九键编码")


if __name__ == "__main__":
    compile_index(Path("/usr/share/wowtype/lexicon.tsv"), Path(sys.argv[1]))
