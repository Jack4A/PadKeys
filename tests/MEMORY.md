# PadKeys 内存对照实验

测试机为 ARM64 平板，使用 GNOME Shell 50、Wayland、Fcitx 5 和 WowType。对照组为 [V3](https://github.com/Jack4A/PadKeys/commit/4a2bf281ce35347c4627550dd9dc073b31fb1c28)。测试不会安装扩展，也不会向当前桌面发送按键。

## 如何测量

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
node tests/core.mjs "$dir/t9.idx"
gjs -m tests/dictionary.js "$dir"
MEMORY=1 bash tests/desktop.sh "$dir/t9.idx"
IDLE=1 bash tests/desktop.sh "$dir/t9.idx"
SIZE=1440x1024 ANIMATIONS=true bash tests/desktop.sh "$dir/t9.idx"
NATIVE=true SCHEME=prefer-dark SIZE=940x1310 MODULE=ibus bash tests/desktop.sh "$dir/t9.idx"
```

用 V3 对照时，将本分支的 `tests` 和 V3 的 `extension` 复制到同一临时目录，仅运行其中的 `MEMORY=1` 测试。Rust 对照组在 ARM64 Linux 上使用已安装的 musl 目标和 rust-lld 编译。

```bash
work=$(mktemp -d)
rustc --edition=2021 --target aarch64-unknown-linux-musl -C linker=rust-lld \
    -C opt-level=3 -C panic=abort -C strip=symbols tests/rust/decoder.rs -o "$work/decoder"
gjs -m tests/rust/reference.js "$dir" > "$work/trace.tsv"
"$work/decoder" "$dir" < "$work/trace.tsv"
RUST_PROBE="$work/decoder" MEMORY=1 bash tests/desktop.sh "$dir/t9.idx"
```
