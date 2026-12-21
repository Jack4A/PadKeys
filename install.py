#!/usr/bin/env python3
"""User-only installer. No root or changes to the input method profile."""
import sys
sys.dont_write_bytecode = True

import json
import shutil
import tempfile
from pathlib import Path
from gi.repository import Gio, GLib
from build import compile_index

source = Path(__file__).resolve().parent / "extension"
uuid = json.loads((source / "metadata.json").read_text())["uuid"]
target = Path(GLib.get_user_data_dir()) / "gnome-shell" / "extensions" / uuid
files = ["core.js", "learning.js", "dictionary.js", "extension.js", "layouts.js", "stylesheet.css",
         "globe-symbolic.svg", "focus.js", "metadata.json", "NOTICE"]
settings = Gio.Settings.new("org.gnome.shell")


def enable(on):
    # Preserve all other extensions and their ordering.
    for key in ("disabled-extensions", "enabled-extensions"):
        old = settings.get_strv(key)
        new = [item for item in old if item != uuid]
        if on and key == "enabled-extensions":
            new.append(uuid)
        if old != new and not settings.set_strv(key, new):
            raise RuntimeError(f"无法写入 {key}")
    Gio.Settings.sync()


def install():
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.is_symlink():
        raise RuntimeError("扩展目录是符号链接，无法直接更新")
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".padkeys-") as temp:
        staging = Path(temp)
        compile_index(staging / "wx.idx")
        for file in files:
            shutil.copyfile(source / file, staging / file)
        if not target.exists():
            staging.rename(target)
        else:
            for file in files + ["wx.idx", "wx.pages"]:
                (staging / file).replace(target / file)
    # Retire only PadKeys' former standalone focus listener.
    (target / "focus.py").unlink(missing_ok=True)
    enable(True)
    print("已安装到", target)
    print("请保存工作，注销后重新登录 GNOME 加载新版扩展。")


def uninstall():
    enable(False)
    if target.is_dir() and not target.is_symlink():
        for file in files + ["wx.idx", "wx.pages", "t9.idx", "t9.pages", "focus.py"]:
            (target / file).unlink(missing_ok=True)
        if not any(target.iterdir()):
            target.rmdir()
    print("已移除平板键盘，保留布局偏好和原有 WowType 配置。")


if __name__ == "__main__":
    if sys.argv[1:] == ["--uninstall"]:
        uninstall()
    elif not sys.argv[1:]:
        install()
    else:
        sys.exit("用法：python3 install.py [--uninstall]")
