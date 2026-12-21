# 平板键盘 · PadKeys

**V4** 是适用于 GNOME Shell 50 和 Wayland 的触屏键盘，支持 26 键、九键拼音和带独立左右 Ctrl 的全键盘。拔下实体键盘后，点输入框即可调出触屏键盘。连接实体键盘后自动收起。

在 OnePlus Pad 2 Pro 上的 Ubuntu 26.04 测试。26 键和全键盘使用已有的 Fcitx 5、WowType 全拼和 Kimpanel。九键用万象词库在本机直接生成汉字候选。浅色和深色跟随 GNOME，支持背景模糊，并可沿用 Blur My Shell 的键盘效果。

V4 默认使用 JavaScript（GJS），无需 Rust。可查看 [V3 回退分支](https://github.com/Jack4A/PadKeys/tree/v3) 和 [内存测量与 Rust 原型对照](tests/MEMORY.md)。

![九键拼音](previews/nine.png)

## 开始使用

在已配置 Fcitx 5、[WowType](https://github.com/Gloridust/WowType) 和 Kimpanel 的 GNOME 50 桌面上运行以下命令。安装需要 Python 3.11 或更新版本、PyGObject、AT-SPI 和 Python 的 SQLite 模块。

```bash
git clone https://github.com/Jack4A/PadKeys.git
cd PadKeys
/usr/bin/python3 install.py
```

首次安装时下载 [万象拼音 Lite v18.4.1](https://github.com/amzxyz/rime-wanxiang/releases/tag/v18.4.1)，校验 SHA-256 后缓存在 `~/.cache/padkeys/`。离线安装可用 `PADKEYS_WANXIANG_ZIP=/path/to/rime-wanxiang-lite.zip /usr/bin/python3 install.py` 指定同版原始压缩包。编译时需要临时磁盘空间，最终索引约 66 MiB。日常输入无需联网。

安装或升级后先保存工作，注销并重新登录 GNOME。锁屏再解锁不会重新扫描扩展。

- 拔掉实体键盘，点输入框，屏幕键盘自动弹出。插回实体键盘后自动收起。没有输入焦点时保持隐藏。
- 右上角的键盘图标可手动打开或关闭，即使已连接实体键盘也能使用。键盘右上角的向下箭头可以收起。
- 左上角切换 26 键、九键和全键盘。布局偏好保存在 `~/.config/padkeys-layout`。中英键会同步切换 WowType 模式。
- 点选候选词，或按空格确认首选。在九键上按回车确认首选，26 键的回车由 WowType 处理。长按退格或方向键可连发。全键盘上的字母、数字、功能键也会保持按下状态，能否连发取决于系统和应用。
- **右 Ctrl** 在空格右侧。手指按下立即发送 `Control_R`，按住时保持，松开即释放。可在 WowType 中将语音快捷键设为右 Ctrl。切换窗口、切换布局或收起键盘时也会释放。
- **左 Ctrl** 在左下角，可按住再用另一根手指点字母。单手短点左 Ctrl（不到 0.35 秒）可让下一个键带上 Ctrl，再点一次可取消。Alt、Shift 和 Super 仍是先点修饰键，再点目标键。

## 回退到 V3

V3 和 V4 使用同一个扩展 ID。需要回退时，在另一个目录运行以下命令。安装后保存工作，注销再登录，布局偏好会保留。

```bash
git clone --branch v3 --single-branch https://github.com/Jack4A/PadKeys.git PadKeys-v3
cd PadKeys-v3
/usr/bin/python3 install.py
```

## 中文输入

26 键与全键盘通过 Mutter 虚拟键盘发送按键。输入 `nihao` 后，WowType 提供“你好”等候选。分词、汉字排序、纠错和已学词汇由已安装的 WowType 负责。

九键采用 [万象 Lite](https://github.com/amzxyz/rime-wanxiang) 的单字、基础词、兼容读音、地名、人名和九键简码。安装时合入 [PadKeys 常用词](t9-phrases.txt)，按手机键位生成数字索引。修改补充表后重新安装即可，WowType 的词库和个人记录保持原样。

解码器用 JavaScript 实现了[青简九键设计](https://github.com/qingjian-team/qingjian/blob/main/docs/design/nine-key.md)中的多音节切分、反向可达剪枝、手选锁音和整句动态规划。它保留同一段数字的多种读音，用万象词频和常用词权重给词组和整句排序，保留 16 条中间路径。支持部分末音节补全和简码，未集成青简的完整语言模型或个人学习功能。

| 操作 | 效果 |
| --- | --- |
| 输入 `64426` 或 `94664486` | 首选“你好”或“中国” |
| 输入 `64`，点拼音行的 `mi`，再输入 `426` | 锁定首音，首选从“你好”变成“米糕” |
| 输入 `92626`，点 `zao` | 从“晚安”切到“早安” |
| 输入 `99`，按空格 | 用简码输入“谢谢” |
| 点分词键 | 在完整音节后添加边界，防止跨界合并 |
| 点退格 | 删除末尾数字，退到锁定音节时先解除锁定 |
| 点“换一组”或候选行箭头 | 浏览其他读音或翻页选字。锁定单个音节后可查看更多同音字 |

九键一次最多解码 32 个数字。长句可分段输入，重码时首选可能与预期不同。英文九键用连续点按切换字母，停顿约 0.65 秒后输入。数字和常用符号请点 123。

## 兼容性与隐私

- 本版本适配 GNOME Shell 50 的键盘接口。请保持 Fcitx 5 的 WowType 全拼和 Input Method Panel（Kimpanel）开启，避免同时启用另一个改写 GNOME 屏幕键盘的扩展。
- 通过 Linux 输入设备的按键能力判断是否有实体键盘，排除 keyd 等虚拟设备。没有读取实体键盘按键内容。拼音索引保留在本机，PadKeys 不上传输入，也不接管剪贴板。
- 直接对接输入法的应用可能不向 Wayland 报告焦点。扩展通过 AT-SPI 异步订阅焦点变化，九键优先通过 Wayland 上屏。对绕过 Wayland 文本输入的应用，扩展检查可编辑状态、光标位置和是否有选区，通过 AT-SPI EditableText 插入已选候选。它不读取输入框文字。若有选区或应用不支持此接口，九键会保留候选并提示，可取消选区或改用 26 键。
- 扩展只在登录后的普通桌面启用，登录和锁屏界面仍使用系统键盘。

## 内存和待机

- 按键和候选栏优先共用苹方中等字重，减少首次显示后留在 GNOME 字体缓存中的文件映射。缺少该字体时系统会使用替代字体。收起不会强制整个桌面进行垃圾回收。
- PadKeys 在 GNOME 50 中创建键盘时，跳过隐藏的系统按键布局，保留输入控制器。停用扩展时，如果触摸模式或辅助功能需要系统键盘，会重建原生按键。已经存在的系统键盘保留原布局，这种情况下节省的内存会少一些。
- 监听设备节点的增删事件，同一键盘的多次通知会合并。输入焦点、输入法模式和候选词也由事件更新。待机时无需定期扫描设备或刷新界面。
- 首次输入九键拼音时打开索引，复用 8 KiB 的原生读取缓冲区，最多缓存 4 个目录块、16 个数据块和 128 条查询结果。切换到英文、离开九键或收起键盘时关闭文件并释放缓存引用。
- 保留玻璃模糊、主题和键帽样式。收起时移除自身的模糊效果，动画结束后释放按键控件。
- 运行 `IDLE=1 bash tests/desktop.sh` 可在隔离会话中统计 10 秒内的键盘回调次数，并读取 GNOME Shell 和旧版辅助进程的合计 PSS（按比例分摊共享内存）。合计值包含桌面自身，建议多次取中位数。回调次数不能直接换算成整机功耗。

## 开发语言

- JavaScript（GJS）实现 GNOME Shell 扩展、触摸事件、虚拟按键和九键拼音解码。
- Python 负责安装、编译九键索引和运行测试窗口。日常输入无需常驻 Python 进程。
- CSS 定义按键和候选栏的浅色与深色样式。

## 管理与验证

在本目录运行 `/usr/bin/python3 install.py` 安装或更新。更新后注销并重新登录。扩展位于 `~/.local/share/gnome-shell/extensions/padkeys@local.jack`。可以在 GNOME 扩展管理器中停用，或运行 `/usr/bin/python3 install.py --uninstall` 移除。

- `node tests/core.mjs ~/.local/share/gnome-shell/extensions/padkeys@local.jack/wx.idx` 验证键位、设备识别、拼音和重码选择。
- `node tests/ranking.mjs ~/.local/share/gnome-shell/extensions/padkeys@local.jack/wx.idx` 回放 158 条手选拼音，统计首选和前三命中。样本包含用于调优的常用语，结果只用于版本对比。
- `T9_CHECK=1 bash tests/desktop.sh` 额外验证六组九键首选、手选锁音、解除锁定、分词和简码上屏。
- `bash tests/desktop.sh` 在临时 HOME、独立 D-Bus 和无界面的 GNOME 中，用模拟触摸操作 GTK 4 输入框，并模拟实体键盘有无。该测试需要本机 GNOME、Fcitx 5、WowType、Kimpanel 和 Python GI 环境。
- `SCHEME=prefer-dark SIZE=940x1310 MODULE=ibus bash tests/desktop.sh` 验证深色竖屏和直接使用输入法模块的应用。

[26 键截图](previews/abc.png) · [九键空闲截图](previews/nine-empty.png) · [九键输入截图](previews/nine.png) · [全键盘截图](previews/full.png) · [深色竖屏截图](previews/full-dark.png)

## 许可证

Copyright © 2026 Jack4A。PadKeys 源码采用 [GNU GPL 第 3 版或任何后续版本](LICENSE)（`GPL-3.0-or-later`）。仓库不附带第三方词库、生成的索引或字体文件。本地生成的万象词库衍生数据按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 提供，来源及改动见 [NOTICE](extension/NOTICE)。第三方软件和数据各自遵循其原有许可证。
