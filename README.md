# Codex Powertools

在 Codex 输入框里查看上下文余量、输出速度和缓存命中率，按会话搜索历史、检查进度和查看改动。提供两种独立安装方式。

| 使用环境 | 安装入口 | 说明 |
| --- | --- | --- |
| VS Code | [下载 VSIX](https://github.com/xqh5201314/codex-powertools/raw/refs/heads/main/vscode/codex-powertools-adapter.vsix) · [安装与还原](vscode/README.md) | Windows、macOS、Linux 共用一个包。Linux x64 已做隔离界面测试，其他系统只做了目录模拟测试。 |
| Linux 桌面端 | [安装与启动](#安装与启动) | 独立启动器，使用本机 ChatGPT 桌面端附带的运行环境。 |

**VS Code 快速安装**　先安装官方 Codex，再从扩展视图的「…」选择「从 VSIX 安装」。选中本仓库内的安装包，适配完成后重载窗口。进入对话，在输入框内按 **Alt + Shift + P** 打开统计面板。选择「进度 → 本轮补丁」可在编辑器里查看对应的代码修改。

VS Code 版是非官方改动，会备份并修改本机 Codex 扩展文件。自动适配遇到未知版本会停止。卸载前请先运行命令「Codex Powertools: 还原当前 Codex 并关闭自动适配」。两种方式均不需要向本工具提供 API 密钥。

## Linux 桌面版

从应用菜单启动 **Codex Powertools**，进入本地 Codex 对话。点击输入框底部的圆环查看上下文、压缩次数和缓存复用。点击速度表查看近 14 次吞吐与缓存变化。鼠标经过时不会弹出详情。再次点击同一指标、点击外部或按 **Esc** 收起。点击「更多统计」或按 **Alt + Shift + P** 打开右侧面板。

本项目参考 [Agy Powertools](https://github.com/WhiteBr1ck/agy-powertools) 的交互设计，在 Linux 的 ChatGPT 桌面端中增强 Codex。本工具由独立启动器加载，属于非官方适配。默认安装保留原来的 ChatGPT 图标。

[上下文浮窗](previews/context-night.png) · [速度与缓存曲线](previews/speed-night.png) · [用量面板](previews/usage.png) · [会话搜索](previews/sessions.png)

以上预览均来自隔离窗口中的模拟对话，数字仅用于展示。

## 安装与启动

适配本机的 Linux 桌面版、内置 Node.js 24 和 Codex CLI。无第三方 npm 依赖。先正常退出已有桌面端，再执行以下命令。

```bash
./install.sh
./run
```

也可以只运行 `./run`，或者安装后在应用菜单搜索 `Codex Powertools`。安装程序将独立副本放在 `~/.local/share/codex-powertools`，创建单独的桌面入口。再次安装可以更新副本。运行 `./uninstall.sh` 移除该入口和已安装副本，配置和导出文件保留。

如果希望原 **ChatGPT** 图标也加载增强版，可运行 `./install.sh --chatgpt-icon`。该选项仅适配通过 `~/.local/bin/chatgpt %U` 启动的用户级 `chatgpt.desktop`。原文件会备份至 `~/.local/share/codex-powertools/chatgpt.desktop.original`，保留 `codex://` 链接处理。运行 `bash ~/.local/share/codex-powertools/lib/desktop-entry.sh restore` 可单独还原图标。卸载时也会还原。若有其他程序改动入口，安装和还原都会停止并保留备份。路径遵循 `XDG_DATA_HOME`。

增强启动器在内置 Node.js 运行前，先允许本机原更新器应用已准备好的版本，以免它把 Node.js 误判为仍在运行的客户端。启动时沿用当前用户的 `~/.local/bin/chatgpt`，原应用的常规更新机制仍生效。已经启动原版时，增强入口无法接管现有窗口，请保存工作并正常退出后再启动。该程序不会强制关闭已有窗口。若安装位置不同，手动启动时可以指定 `CPT_APP`、`CPT_CLI`、`CPT_NODE`。

## 使用

| 页面 | 操作 |
| --- | --- |
| 用量 | 查看 5 小时、周额度和重置时间。按今天、7 天、30 天或全部查看本机输入、输出、缓存、模型和请求趋势。点击「刷新」让登录的 Codex 主动查询账号额度。 |
| 进度 | 查看当前会话的上下文估算、压缩次数、最近一轮状态、用时、计划清单、工具和子任务活动。没有记录计划时只显示已有活动。 |
| 会话 | 搜索本地标题、目录、可见消息、代码和命令。勾选「包括归档」搜索已归档的记录。点击结果查看对应轮次。 |
| 会话操作 | 「打开」通过 Codex 链接打开原会话。「导出 MD」在 `~/Downloads/Codex-Powertools/` 写入新文件。「从这里分支」需再次确认，复制到指定的已完成轮次为止，保留原会话。分支不会回退工作区里的代码。 |
| 外观 | 选择跟随应用、松绿、暖纸或夜航。可分别开关紧凑排版、气泡着色和输入框指标。 |

识别到 Codex 对话后，指标会显示在输入框工具栏中间。发送新消息时，上下文占用率和速度各自保留本会话上一次有效读数，有新记录后分别更新。还没有样本时显示「待统计」或「待测速」。上下文压缩后，占用率会等下一条用量记录再显示。

切到普通 ChatGPT 聊天、首页或新建页时，指标和详情卡片会一起收起。底栏空间不足时，指标会缩为图标或移到输入框上方。

可按 **Alt + Shift + P** 打开面板，在「会话」中选中本地记录并点「固定到指标栏」手动指定跟踪对象。使用「取消固定」恢复自动识别。若桌面端未暴露当前对话 ID，在面板中点击「打开」也会固定该会话。原生布局和主题依赖桌面端的页面结构，客户端更新可能需要重新适配。

## 统计与隐私

- 读取 `CODEX_HOME`（默认 `~/.codex`）的 `sessions`、`archived_sessions`、`state_*.sqlite` 和 `thread_history_*.sqlite`。兼容 JSONL、Zstandard 压缩日志和只读 SQLite 记录。索引仅保留在内存中。用量覆盖此目录内本地会话，含归档、子会话、IDE 和 CLI 的数据，可能跨账号。共用电脑时请使用独立的系统用户和 Codex 数据目录。
- 速度以每次输出 Token 除以日志中的请求间隔估算，从上一轮输入、上一步返回或工具结束时开始计时。包括网络等待，不等同于纯解码速度。短于 0.1 秒或超过 10 分钟的样本不计入速度。工具用时按调用累计，可能包含并行时间。首 Token 延迟取最近有记录的轮次。参考费用仅在点击查询时通过官方接口读取，账号不支持时显示暂无数据。
- 每约 3 秒检查增量。最近一次请求总 Token 除以上下文窗口是占用估算。缓存比例为缓存输入除以全部输入。重复上报的累计计数会去重。日志未记录的调用、云端任务和其他设备的用量可能缺失。统计结果仅供参考，不能作为账单。
- 额度依据记录的实际窗口长度、剩余百分比及重置时间显示。无对应窗口、过期或接口不返回时显示横线。手动刷新使用 [Codex App Server](https://learn.chatgpt.com/docs/app-server) 的 `account/rateLimits/read`。分支调用 `thread/fork` 和 `lastTurnId`，不会自动发起模型请求。
- 启动器通过继承的本机调试管道连接自己启动的窗口。只在 `app://-` 的主应用页面加载本地代码，无监听端口，不修改客户端安装包。此方式对应用界面拥有较高权限，请仅运行可信版本。程序不直接读取登录密钥，也不上传聊天内容。账号操作由桌面端自带的 CLI 处理。
- 导出内容包括可见消息和其中的代码，排除独立的命令记录、工具输出和隐藏推理。消息本身仍可能含有敏感信息，分享前请检查。外观配置写入 `~/.config/codex-powertools/preferences.json`。
- 单条候选日志行超过 8 MiB 时跳过正文以限制内存占用。超大压缩事件只识别事件头。旧版日志缺少计数或进度时会出现空值。

## 验证

```bash
./run --check
./run --test
```

`--check` 只打印本机索引统计和依赖状态，不打印对话正文。`--test` 使用独立临时目录和合成会话，包含一次本机 Codex CLI 的真实分支测试。

排查布局时可用 `./run --debug` 打印控件是否出现和布局位置，并在已安装的界面文件更新时重新加载。

运行桌面集成测试时使用空白临时配置，不登录账号。消息和编辑器由测试脚本模拟，界面检查只应用于测试窗口。

```bash
~/.local/opt/chatgpt/usr/lib/chatgpt/resources/node tests/desktop-smoke.mjs
```
