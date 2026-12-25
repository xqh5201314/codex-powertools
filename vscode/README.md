# Codex Powertools · VS Code 版

为本机 Codex 对话添加上下文、速度和会话统计。此非官方扩展需要改写官方 Codex 扩展的两个入口文件。它会先备份原文件，并提供还原命令。请仅安装你信任的版本。

## 安装

1. 使用桌面版 VS Code，先在本机安装 [OpenAI Codex](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt)。
2. 下载 [codex-powertools-adapter.vsix](./codex-powertools-adapter.vsix)。在 GitHub 文件页点 **Download raw file**。
3. 打开扩展视图，点击顶部的 **…**，选 [Install from VSIX…](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#packaging-extensions)，选择刚下载的文件。
4. 在受信任的本机窗口中等待安装提示。已有任务完成后，在命令面板执行 **Developer: Reload Window**。
5. 打开一条本地 Codex 对话。若没有出现指标，可在命令面板执行 **Codex Powertools: 检查并适配当前 Codex**，在输出面板里选择 **Codex Powertools** 查看结果。

同一个 VSIX 适配 Windows、macOS 和 Linux，支持 x64 及 ARM64 的本机目录布局。安装和统计使用 VS Code 自带的 Node.js，需要内置 SQLite 与 Zstandard 支持。无需安装 Python、配置外部 Node.js 或运行桌面增强版。网页版、远程扩展宿主、WSL 内的独立历史目录不在本次测试范围内。

Linux x64 在 VS Code 1.151.1 和 Codex 26.51218.51550 上做了隔离界面测试。Windows、macOS 和 ARM64 仅在 Linux 上使用模拟扩展目录测试了安装、升级冲突保护及还原，尚无原生系统验证。不同平台与版本的官方扩展结构可能不同。

## 使用

| 位置 | 操作 |
| --- | --- |
| 输入框工具栏 | 点击圆环或速度表查看缓存、压缩和近 14 次速度。鼠标经过时不会弹出详情。再次点击同一指标、点击外部或按 **Esc** 收起。 |
| 发送新消息 | 上下文占用率和速度分别保留本会话上次的有效读数，有新记录时各自更新。首次获取前显示「待统计」或「待测速」。压缩上下文后，占用率等下一条用量记录再更新。 |
| 查看图片 | 预览遮住输入框时，指标随输入框一起隐藏。关闭图片或切回原对话时立即恢复，切到其他对话时重新匹配。 |
| 调整侧栏宽度 | 切换对话时等待底部按钮稳定。同一对话内拖动侧栏时，指标跟随按钮移动。空间变小时依次省略速度单位、仅显示数字或仅显示图标。连图标都放不下时会隐藏，仍可按 **Alt + Shift + P** 查看统计。 |
| 全部对话和新建页 | 没有当前对话时隐藏指标。插件不根据工作区猜测会话。切换对话后旧结果失效。 |
| 统计面板 | 在 Codex 内按 **Alt + Shift + P**，或在浮窗点「更多统计」。**Esc** 收起。刷新时保留当前阅读位置，滚动期间暂缓更新。 |
| 进度 | 选择轮次的「本轮补丁」，在编辑器查看已记录的文件改动。命令行写入可能没有补丁，可点「源代码管理」检查 Git 改动。 |
| 会话 | 搜索消息、命令和代码，查看轮次，导出 Markdown 或创建分支。固定会话后，切换原生对话会取消固定。 |

## 数据及更新

- 读取 `CODEX_HOME` 或用户目录的 `.codex` 下的会话日志和 SQLite 记录，不接管被另一客户端占用的对话。速度包含等待时间，费用和额度以官方记录为准。
- 打开对话时，输入框优先读取当前未压缩日志末尾的 2 MiB。如果大附件等内容挤掉了用量或速度样本，读取范围会按需扩到末尾的 8 MiB、最多 32 MiB。后续通常只读取新增内容。点击指标补全当前会话，打开「用量」或「会话」时才索引本地历史。
- 自动适配使用安装包内的模块，在 VS Code 启动或本机扩展登记变化时运行，不从网络下载脚本，不会强制重载窗口。手动查询额度、费用或创建分支时会调用官方 Codex CLI。统计范围可能包含本机其他会话和账号，分享导出文件前请检查内容。
- 适配程序按版本备份 `out/extension.js` 与实际 Webview 入口，校验 SHA-256 后再写入本地模块。遇到无法识别的版本、已被其他程序修改的目标文件或链接路径时停止并提示。官方新的发布版本可能需要更新适配规则。
- Linux 默认备份在 `~/.local/share/codex-powertools-vscode/backups`，遵循 `XDG_DATA_HOME`。Windows 默认备份在 `%LOCALAPPDATA%\codex-powertools-vscode\backups`。macOS 默认备份在 `~/Library/Application Support/codex-powertools-vscode/backups`。

## 关闭与卸载

在设置中搜索 `codexPowertools.autoAdapt` 可控制自动适配。要卸载，请先执行 **Codex Powertools: 还原当前 Codex 并关闭自动适配**，再卸载配套扩展并重载窗口。单独禁用或卸载配套扩展只会停止自动更新，已适配的界面仍会保留。

## 开发和测试

在项目根目录运行。打包脚本使用 Python 3 标准库。集成测试需要 Linux 上的本机 VS Code、官方 Codex、桌面端附带的 Node.js 24 和测试脚本中对应的安装路径。测试使用临时目录和模拟对话。

```bash
python3 -B vscode/build.py
node --disable-warning=ExperimentalWarning vscode/service.test.mjs
python3 -B vscode/test_install.py
python3 -B vscode/test_portable.py
python3 -B vscode/test_update.py
python3 -B vscode/smoke.py
```

`vscode/installer.cjs` 是 VSIX 中的跨平台安装程序。`vscode/install.py` 是 Linux 上的打包辅助工具及集成测试参考实现。`test_portable.py` 会对比两个实现的入口和模块内容。
