# PadKeys 内存对照实验

测试机为 ARM64 平板，使用 GNOME Shell 50、Wayland、Fcitx 5 和 WowType。对照组为 [V3](https://github.com/Jack4A/PadKeys/commit/4a2bf281ce35347c4627550dd9dc073b31fb1c28)。测试不会安装扩展，也不会向当前桌面发送按键。

## V4 连续输入和候选翻页

在同一台设备的独立 GNOME 会话里，按旧、新、新、旧的顺序各跑两轮，每轮 91 键。旧版使用 [c0de396](https://github.com/Jack4A/PadKeys/commit/c0de396)。两版均填满 8 页模拟词频，开启 Tahoe 液态玻璃，使用 3392 × 2400、120 Hz 虚拟屏和两倍缩放。用本版 `tests/perf.js` 记录处理数字按键到函数返回的时间，以及从同一次按键开始到下一次 `after-paint` 的总时间，单位均为毫秒。

| 版本及顺序 | 处理耗时中位数 | 处理耗时 P95 | 含绘制中位数 | 含绘制 P95 | 含绘制最大值 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 旧 1 | 3.58 | 8.33 | 6.68 | 16.64 | 45.93 |
| 新 1 | 2.71 | 6.68 | 5.84 | 13.21 | 34.18 |
| 新 2 | 2.89 | 6.40 | 6.06 | 12.43 | 28.49 |
| 旧 2 | 3.73 | 8.15 | 7.01 | 15.40 | 34.18 |

新版按需合并得分最高的候选，单独缓存未命中的数字串，固定翻页按钮，减少了重复读取和样式改变。在新建解码器上单独回放同一组数字，索引块读取调用从 749 次减少至 286 次。这里统计的是应用层调用，系统文件缓存也会参与读取。两轮样本无法覆盖所有应用的负载，单次绘制仍可能超过 120 Hz 的一帧，实际触屏响应还包括采样和抬手时间。

另测一次填满模拟词库的自然内存变化。空九键到显示候选的 GNOME Shell PSS 从 175760 KiB 升至 176019 KiB，增加 259 KiB。相对启用前，输入时、刚收起、约 5 秒后、停用后的整进程增量分别为 3.80、3.82、6.22、6.52 MiB。收起后控件和词库引用均已释放，10 秒隐藏待机内监测的 6 类回调为零。整进程 PSS 受桌面缓存和其他活动影响，无法当作扩展的独占内存。

另用竖屏 AT-SPI 测试在真实插入前延迟 300 毫秒，期间输入数字并退格修正，检查后续候选和切换焦点后的清空。此延迟单独测试，未混入上表。

## V4 分页记忆和手机式选音

在独立 GNOME 会话里用 `SEED_HISTORY=1` 填入 8 页合成数据，每页 64 个词和 16 个搭配。按下方命令分别测试。在本机测绘制延迟时，额外在隔离会话中启用了 Blur My Shell 的 Tahoe 面板和两倍缩放。其余机器的模糊配置、后台负载与刷新率会影响结果。

```bash
dir="$HOME/.local/share/gnome-shell/extensions/padkeys@local.jack"
IDLE=1 PERF=1 SEED_HISTORY=1 ANIMATIONS=true SIZE=3392x2400@120 bash tests/desktop.sh "$dir/wx.idx"
MEMORY=1 MEMORY_NATURAL=1 MEMORY_SHORT=1 MEMORY_CANDIDATES=1 MEMORY_NINE_ONLY=1 SEED_HISTORY=1 bash tests/desktop.sh "$dir/wx.idx"
IDLE=1 bash tests/desktop.sh "$dir/wx.idx"
```

- 91 次按键到下一次绘制完成的中位数为 6.98 ms，P95 为 15.33 ms，最大值 28.30 ms。同机旧版 0c04eaa 空记忆分别为 7.27、13.84 和 24.62 ms。各测一轮，不能据此断言整体更快。长尾仍有超过一帧的情况。
- 未强制回收。空九键时 Shell 的 PSS 为 108473 KiB，输入“你好”和“中国”并显示候选后为 108845 KiB，增加 372 KiB，包括解码器、两页个人记录和候选控件。相对启用扩展前的整进程 PSS，输入时增加 2.50 MiB、刚收起时增加 2.51 MiB、约 5 秒后增加 8.54 MiB、停用后增加 8.77 MiB。进程数据含桌面自身波动，不能据此分离出扩展独占内存。
- 收起后已检查候选控件、个人词页、撤销快照与词库索引释放。10 秒隐藏待机时，监测的 6 类回调均为零。此项未测整机电量。

## V4 九键候选刷新与点选

在本机独立 GNOME 50 会话设置 3392 × 2400、120 Hz 虚拟显示器，开启 Blur my Shell 的 Tahoe 液态面板。对照 [a331130](https://github.com/Jack4A/PadKeys/commit/a331130) 与复用候选按钮的版本，各回放 91 个数字。每次调用按键处理函数后等 64 毫秒，以单调时钟测到舞台下一次 `after-paint` 回调。数据包含输入处理和绘制，不含手指触摸硬件、抬手时间和面板实际显示延迟。

| 指标 | 旧版 | 复用按钮后 |
| --- | ---: | ---: |
| 输入期间创建的按钮数，含清空操作 | 2,288 | 20 |
| 按键到绘制完成的中位耗时 | 24.49 ms | 6.98 ms |
| 第 95 百分位耗时 | 28.98 ms | 11.48 ms |
| 超过 12 ms 的按键数 | 91 | 4 |

旧版只关闭键盘玻璃时，中位耗时为 24.10 ms。词库查询在旧版和新版的中位耗时分别为 0.77 和 0.83 ms。这组结果主要反映候选栏刷新开销。首次创建控件或长句计算时仍可能超过一帧。

另用虚拟触屏点选第二个九键候选。按住时刷新同一行、从上沿内侧 3 像素滑到外侧 4 像素，两种操作各重复 5 次，旧版均未触发，修复后均选中。滑出 32 像素的 5 次操作均取消。日常回归可运行 `T9_CHECK=1 bash tests/desktop.sh "$HOME/.local/share/gnome-shell/extensions/padkeys@local.jack/wx.idx"`，同时检查换词时取消、词频计数和重载后的排序。

## V4 万象九键

在独立 GNOME 50 会话中，先打开 26 键，再切到九键，按 160 毫秒间隔回放“你好”和“中国”的 13 次按键并实际更新候选栏，然后直接收起。每轮均未强制垃圾回收。下表是 GNOME Shell 的 PSS 相对本轮启用前的增量，单位为 MiB。

| 阶段 | 第 1 轮 | 第 2 轮 | 第 3 轮 |
| --- | ---: | ---: | ---: |
| 空九键 | 1.17 | 0.32 | 3.91 |
| 输入并显示候选 | 1.38 | 0.47 | 4.06 |
| 刚收起 | 1.39 | 0.51 | 4.08 |
| 收起约 5 秒后 | 5.95 | 4.82 | 6.55 |
| 停用扩展 | 6.16 | 4.96 | 6.94 |

与同轮空九键相比，解码并显示候选增加 212、155、155 KiB。收起时测试检查控件、解码器和索引流均已释放。整个 Shell 的 PSS 包含桌面活动与缓存，停用后仍可能增长。另一次 10 秒隐藏待机测试中，设备检测、工具栏、模式查询、绘制和打开词库的回调次数均为零。

```bash
dir="$HOME/.local/share/gnome-shell/extensions/padkeys@local.jack"
MEMORY=1 MEMORY_NATURAL=1 MEMORY_SHORT=1 MEMORY_CANDIDATES=1 MEMORY_NINE_ONLY=1 bash tests/desktop.sh "$dir/wx.idx"
```

## 旧版 V4 收起后的内存

每个数字都是隔离桌面中 GNOME Shell 的 PSS 相对于本轮启用前的变化量，单位为 MiB。它会受桌面本身的缓存和回收影响，偶尔会出现负值。测试脚本会检查收起时的按键、候选栏、模糊效果、解码器和索引文件是否已释放。

在 [原 V4](https://github.com/Jack4A/PadKeys/commit/9de261b47eaef302dcbdb7b367935849681ee87d) 的一次复测中，收起后增加 15.64 MiB，停用后仍为 15.71 MiB。对比同一进程的 `/proc/<pid>/smaps`，约 10 MiB 来自 SF Pro、苹方和 Noto CJK 的文件映射。这些文件页可由系统回收。

按键、标点和候选栏现在共用一个中等字重，九键解码会复用半拼候选并跳过无匹配的路径。按原方法，在每个阶段强制回收后测量，三轮收起时的增量为 0.63、2.48 和 −0.04 MiB。这个测试反映回收后的情况。扩展运行时不会主动触发全桌面垃圾回收。

开启 `MEMORY_NATURAL=1` 可以跳过测试脚本的强制回收。配合 `MEMORY_SHORT=1`，用 160 毫秒的间隔回放“你好”和“中国”的 13 个数字前缀，再切换到全键盘并收起。三轮收起后的增量分别为 3.33、3.48、1.78 MiB，约 5 秒后为 4.47、5.99、3.90 MiB。测试只回放解码和布局切换，实际应用的候选词、字体、窗口和渲染负载还会影响结果。

大量连续输入时，临时分配会在桌面回收前留存。用同一版解码器和字体设置进行 464 次无间隔回放时，取消强制回收的两轮收起增量为 14.12 和 13.60 MiB。2 MiB 只能作为目标，不能作为常驻内存上限。

## 初版 V4 与 V3 对照

每轮创建独立 HOME、D-Bus 和 1280 × 850 虚拟屏幕。用同一个测试脚本和词库，交替运行 V3 和 V4 各 5 次，再单独运行 Rust 对照组 5 次。每轮都先导入扩展模块，等概览关闭和桌面稳定后再测启用前的基线。只在测试环境中强制运行垃圾回收。

读取 Linux 的 `/proc/<pid>/smaps_rollup`。表格记录各阶段 GNOME Shell 的 PSS 减去本轮基线，再取中位数，单位为 MiB。PSS 按比例分摊共享内存，包含桌面、渲染和缓存的变化。文件映射、运行时回收和桌面活动都会影响读数。结果只能估算增量，不代表扩展独占的内存或整机功耗。

| 场景，按执行顺序 | V3 | V4 JS 版 |
| --- | ---: | ---: |
| 初次启用，隐藏 | 1.45 | 0.92 |
| 显示 26 键 | 16.30 | 13.01 |
| 九键长串输入后 | 20.60 | 12.79 |
| 切到全键盘 | 20.87 | 13.73 |
| 收起键盘 | 19.89 | 12.77 |

在系统未预先加载键盘时，隐藏状态的键盘控件树从 511 个节点降至 5 个。V4 保留玻璃效果、原生控制器和事件监听。两版都在退出九键时关闭索引并释放缓存引用。收起后桌面仍可能保留分配过的内存。

## 九键与 Rust

原型移植了分页查词、增量切分和候选排序。它从 GJS 获取允许的半拼前缀。测试覆盖常用短句、逐键输入、退格和长串，共 626 组，所有候选及顺序一致。长串回放包含两次以 0 或 1 结尾的无匹配输入。

在隔离桌面中，九键界面先显示，再连续解码 464 个模拟输入前缀。每轮取解码后与解码前的 PSS 差值，然后取 5 轮中位数。V3 增加 6.80 MiB，复用读取缓冲区的 GJS 版增加 3.20 MiB，Rust 对照组增加 0.68 MiB。Rust 组统计了 Shell 和子进程，子进程本身约占 1.15 MiB。桌面在测量中也可能回收内存，所以合计增量可以低于子进程本身的占用。

相对启用前，V4 在九键输入后为 12.79 MiB，Rust 组为 11.40 MiB。切换到全键盘时关闭解码器，收起键盘后分别为 12.77 MiB 和 12.62 MiB。两组收起后差距落在多轮波动范围内。[每轮数据](memory-results.csv) 使用 KiB 记录相对启用前的增量。

保留 GJS 界面。若以长时间九键输入为主，可以继续评估按需启动的 Rust 解码器。原型在测试桌面中同步通信，日常使用还需要异步交互、超时和故障恢复。它没有替换触摸界面或 WowType，不能据此估计整套键盘重写后的占用。

## 复现

以下命令在项目根目录运行，读取本机已有的索引。默认安装程序不包含测试代码。使用 `MEMORY=1` 时，测试仅在临时桌面回放预设数字。测试目录路径由脚本第一行输出。

```bash
dir="$HOME/.local/share/gnome-shell/extensions/padkeys@local.jack"
node tests/core.mjs "$dir/wx.idx"
gjs -m tests/dictionary.js "$dir"
MEMORY=1 bash tests/desktop.sh "$dir/wx.idx"
MEMORY=1 MEMORY_NATURAL=1 MEMORY_SHORT=1 bash tests/desktop.sh "$dir/wx.idx"
MEMORY=1 MEMORY_NATURAL=1 bash tests/desktop.sh "$dir/wx.idx"
IDLE=1 bash tests/desktop.sh "$dir/wx.idx"
SIZE=1440x1024 ANIMATIONS=true bash tests/desktop.sh "$dir/wx.idx"
NATIVE=true SCHEME=prefer-dark SIZE=940x1310 MODULE=ibus bash tests/desktop.sh "$dir/wx.idx"
```

下方 Rust 原型只支持旧版 WowType 数字索引。复现旧实验需要使用 [4e98fd1 的完整代码](https://github.com/Jack4A/PadKeys/tree/4e98fd1)，并用该版本的 build.py 生成 t9.idx。用 V3 对照时，将旧版的 `tests` 和 V3 的 `extension` 复制到同一临时目录，仅运行其中的 `MEMORY=1` 测试。Rust 对照组在 ARM64 Linux 上使用已安装的 musl 目标和 rust-lld 编译。

```bash
work=$(mktemp -d)
rustc --edition=2021 --target aarch64-unknown-linux-musl -C linker=rust-lld \
    -C opt-level=3 -C panic=abort -C strip=symbols tests/rust/decoder.rs -o "$work/decoder"
gjs -m tests/rust/reference.js "$dir" > "$work/trace.tsv"
"$work/decoder" "$dir" < "$work/trace.tsv"
RUST_PROBE="$work/decoder" MEMORY=1 bash tests/desktop.sh "$dir/t9.idx"
```
