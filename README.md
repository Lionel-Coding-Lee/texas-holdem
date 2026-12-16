# 德州扑克

中文单机无限注德州扑克。和 1 至 7 位电脑牌手对局，支持经典十圈、鱿鱼游戏和淘汰赛。离线运行，无需登录，只使用虚拟筹码。

## 下载与启动

只需下载适合自己设备的**一个文件**，无需克隆仓库或安装 Node.js。

| 平台 | 下载 | 如何启动 |
| --- | --- | --- |
| **Mac / macOS** · Apple Silicon 和 Intel | [下载 Mac 通用版 ZIP](https://github.com/Lionel-Coding-Lee/texas-holdem/raw/refs/heads/main/dist/macos/texas-holdem-macos-universal.zip) | 解压后在 Finder 双击 `德州扑克.app` |
| **Web / 浏览器** · 跨平台 | [下载 Web 离线版 ZIP](https://github.com/Lionel-Coding-Lee/texas-holdem/raw/refs/heads/main/dist/web/texas-holdem-web.zip) | 解压后双击 `index.html`，无需启动服务器 |
| **Windows x64** · Intel 和 AMD | [下载 Windows x64 版 EXE](https://github.com/Lionel-Coding-Lee/texas-holdem/raw/refs/heads/main/dist/windows/texas-holdem-windows-x64.exe) | 双击运行，适用于大多数 Windows 电脑 |
| **Windows ARM64** · 骁龙等 ARM 设备 | [下载 Windows ARM64 版 EXE](https://github.com/Lionel-Coding-Lee/texas-holdem/raw/refs/heads/main/dist/windows/texas-holdem-windows-arm64.exe) | 双击运行，适用于 Windows on ARM |

已经下载整个项目的用户可以直接从 [dist/](dist/) 选择平台，打开 [Mac 应用所在目录](dist/macos/)、[Web 单文件页面](dist/web/index.html) 或 [Windows 程序所在目录](dist/windows/)。

### Mac 版

支持 macOS 12 及以上版本。GitHub 会把 `德州扑克.app` 显示为文件夹，表格中的 ZIP 包含整个应用。解压后可将应用拖到「应用程序」目录。当前版本使用本机临时签名，未经 Apple 公证。

### Web 版

`index.html` 已包含游戏逻辑、图像、音效和本地求解器，可用桌面或手机浏览器打开。GitHub 文件页显示源码，下载上方 Web 压缩包即可离线游玩。请固定文件位置并使用同一浏览器继续存档。

### Windows 版

适用于 Windows 10 1607 及以后版本或 Windows 11。两个版本均使用普通用户权限，未进行代码签名。独立窗口使用 Microsoft Edge WebView2 运行时。若未安装或启动失败，可以选择用默认浏览器打开内置离线版，或安装 [Microsoft 官方 WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/) 后重试。

![八人牌桌](assets/preview.png)

## 开局和模式

打开即发牌，默认 8 人、经典十圈、每人 2,000 筹码、固定盲注 10 / 20。第一手由你先行动。点顶部「新牌局」可选 2 至 8 人、休闲 / 标准 / 挑战难度、起始筹码和盲注规则。小屏幕上新牌局入口为加号。

| 模式 | 结束条件 | 玩法 |
| --- | --- | --- |
| 经典十圈 | 庄家轮转 10 圈 | 按剩余筹码排名，同筹码并列 |
| 鱿鱼游戏 | 同样打 10 圈 | 独赢主池拿鱿鱼，计入每批赏金后按筹码排名 |
| 淘汰赛 | 你夺冠或出局 | 不限圈数，默认每 8 手升一次盲注，可改为固定盲注 |

每位仍在场的牌手都做过庄算一圈。全程 8 人在场时是 80 手。中途有人出局会跳过空座，同一圈内连续坐庄只计一次。单挑时庄家兼小盲。只剩一人时提前结束。越晚出局排名越高，同手出局比手前筹码，筹码相同则并列。十圈模式中你提前出局时，可继续观战，也可点击「模拟至结束」查看最终排名。

点顶部圈数或奖杯可看排名。手牌进行中按手前筹码显示，结算后更新。可选升盲规则从 10 / 20 开始，每 8 手调整一次，最高 5,000 / 10,000。

### 鱿鱼游戏

![鱿鱼游戏的八人桌](assets/squid-preview.png)

- 每批鱿鱼数量为本批开局人数减一。独赢主池拿一只，同一人可重复拿。平分主池不发，单独赢得边池也不发。
- 发完后，尚有筹码且一只也没有的人，向每个仍在场的持有者按所持只数支付赏金。每只可选 1、2 或 5 个大盲，默认 1 个，单价按该批开始时的大盲计算。
- 例如四人桌，甲有两只、乙有一只，赏金每只 20。丙和丁各付 60，甲收 80，乙收 40。
- 已经出局的玩家不参与收付。筹码不足的玩家付清余额，按有效持有份额分配，多出的筹码优先分给余数较大的牌手，余数相同则从庄家下一位起算。赏金结清后下一手开始新的一批。整场结束时未发完的批次不结算。
- 点牌桌中央的鱿鱼图标能看数量和排名，点「赏金详情」或「牌局记录」查看收付明细。

## 操作和策略分析

可以点击按钮、拖动滑块或直接输入金额。「加注至」显示本轮累计下注的目标。BB 是一个大盲。半池等快捷金额以补齐跟注后的底池计算。选「全下」后点击金色按钮才会下注。可过牌时禁用弃牌，未跟注的多余筹码会自动退回。

电脑行动时可以跳过等待，游戏在你下次需要决策时停下。弃牌或全下后可快速结算。齿轮菜单可切换音效、双色或四色牌面及出牌速度。

轮到你时点底牌下方的「分析」查看当前可选动作的参考频率和价值。建议按挑战难度的均衡风格估算，只参考本人的牌和公开信息。翻前一般使用经验分值。翻牌后 EV 以从此刻开始的预期净筹码计，弃牌为零。

- 七位电脑牌手会按频率混合行动。常规翻前用起手牌表、位置、筹码深度和下注压力。翻牌后结合对手范围、权益、对手响应和各自风格比较不同动作。鱿鱼玩法额外考虑争取赏金和免付赏金的价值。
- 标准和挑战难度在符合条件的单挑河牌局面使用离线 [poker-flopsolve 0.4.1](https://github.com/DarraghGeo/poker-flopsolve) 求解，采用估计范围、有限下注尺度和有限次 DCFR 迭代。WebAssembly 下标准 / 挑战分别迭代 32 / 64 次，纯 JavaScript 下降为 16 / 32 次。
- 求解器只覆盖剩两位未弃牌、仍能加注且无鱿鱼赏金的部分河牌局面。多人底池、鱿鱼、未覆盖的下注线等采用本地估计。单挑河牌面对全下时枚举 990 种对手底牌，挑战难度单挑转牌面对全下时枚举 45,540 种底牌及河牌组合。结果依赖所假设的范围，整场没有八人 GTO 保证。

## 复盘与存档

点自己的头像可看战绩和最近 40 手的筹码走势，点对手头像可查看其风格和表现。牌局记录保留十圈赛整场或淘汰赛当前手及最近 40 手，包含行动、公开牌、最佳五张和各池分配。净额为获分筹码与退回之和减去投入，再加鱿鱼赏金净收付。

每次行动后自动保存到本机。Mac、Windows 独立窗口和浏览器的存档各自独立，不会跨设备同步。

- **Web** 的存档与浏览器及文件路径有关。原来从项目根目录打开 `index.html` 的玩家，若在新位置看不到旧进度，可以将新版页面复制回原路径并使用原浏览器打开。隐私模式、禁用存储或清除站点数据也可能影响恢复。
- **Windows** 首次启动会在 `%LOCALAPPDATA%\TexasHoldemOffline` 下准备运行文件，`Profile` 目录保存牌局和偏好。替换或移动可执行文件不会改动存档。

旧版存档继续按原来的淘汰赛规则进行。只有确认新开局后才会清空本场记录。旧档可能未保留 40 手以前的出局记录，这种情况下无法比较同手出局者的手前筹码，默认并列。

## 快捷键

| 操作 | 按键 |
| --- | --- |
| 弃牌 | F |
| 过牌或跟注 | C |
| 下注或加注 | R |
| 减少或增加选定金额 | ← / → |
| 本手结算后发下一手 | 空格 |
| 关闭面板 | Esc |
| 切换 Mac 全屏 | ⌃⌘F |

编辑金额时按回车只结束编辑。除快捷键外，游戏内的「牌型指南」还提供十种牌型示例、下注及摊牌规则。

## 交付目录

所有玩家可用的文件都放在 [dist/](dist/) 下。`mac/`、`windows/` 是桌面端源码，`build/` 仅用于临时文件和编译缓存。

```text
dist/
├── macos/
│   ├── 德州扑克.app/
│   └── texas-holdem-macos-universal.zip
├── web/
│   ├── index.html
│   └── texas-holdem-web.zip
└── windows/
    ├── texas-holdem-windows-x64.exe
    └── texas-holdem-windows-arm64.exe
```

## 开发与验证

建议使用 Node.js 22 或更新版本。首次运行 `npm ci` 安装构建依赖。在装有命令行开发工具的 Mac 上执行 `npm run dist`，即可构建三个平台并校验交付件。

| 命令 | 用途 |
| --- | --- |
| `npm run build` | 生成 `dist/web/index.html` 及 Web 下载包 |
| `npm run mac` | 先构建网页，再编译通用 Mac 应用、检查签名并生成 ZIP |
| `npm run win` | 先构建网页，再交叉编译 Windows x64 与 ARM64 程序 |
| `npm run verify:dist` | 核对 README 下载路径、两个 ZIP 及各平台内嵌的游戏内容 |
| `npm run verify:win` | 校验 Windows 可执行文件的 PE 结构、资源和依赖 |
| `npm test` | 检查牌型、下注、边池、电脑决策、鱿鱼结算与存档，包含全部 2,598,960 种五张牌组合 |
| `npm run smoke` | 用 Playwright 离线测试 Web 版操作和不同窗口尺寸 |
| `npm run smoke:win` | 提取两份 EXE 的内嵌页面，在离线 Chromium 中测试虚拟主机及浏览器回退流程 |

界面测试在 macOS 上默认使用本机 Chrome。其他系统可先安装 Playwright Chromium，或通过 `CHROME_PATH` 指定浏览器可执行文件。设置 `CAPTURE=1` 可将截图输出到 `build/`。Windows 原生窗口需在对应设备上验证。

首次构建 Windows 版会下载锁定版本的 Zig 0.14.1 和 [WebView2 SDK 1.0.3485.44](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3485.44)，校验后缓存于 `build/windows/`。可用环境变量 `ZIG` 指定已有编译器。执行 `node windows/icon.js` 可重新生成 Windows 图标。

- [素材说明](assets/README.md) 保留了内置图像生成工具使用的提示词。
- [引擎接口](ENGINE.md) 介绍了数据结构和合法动作。游戏界面、单局状态、电脑决策和评牌逻辑均位于 `src/`。
