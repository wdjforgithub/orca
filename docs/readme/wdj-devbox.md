# Orca 在 DevBox 上的用法

本地功能分支按 `wdj/<功能>` 拆分，集成和打包使用 `wdj/v0.0.1`。以 Orca 上游 `00972599f` 为基线，保留原有的批量关闭命令和字体设置。无桌面主机只运行服务端，终端字体由连接端负责。

## 构建和启动

在 Linux x64 或 arm64 的 glibc 主机上准备仓库指定的 Node、pnpm、Rust stable、C/C++ 工具和对应的 Rust musl target。安装根目录与 mobile 的依赖后执行以下命令。构建使用当前主机架构，包含 CLI、原生终端、移动网页版和 Node 运行时。

```sh
pnpm run build:devbox
cd out/orca-server
sha256sum -c orca-server-linux-x64.tar.gz.sha256
mkdir -p ../wdj-v0.0.1
tar -xzf orca-server-linux-x64.tar.gz -C ../wdj-v0.0.1 --strip-components=1
../wdj-v0.0.1/bin/orca-ide serve --project-root /path/to/project
```

arm64 主机将文件名中的 x64 换成 arm64。配对码仅提供给自己的客户端。下文用 `orca` 指代解压目录下的 `bin/orca-ide`。在主机上安装所需的 `traecli`、`doubao` 和 `bytedcli`，确保启动服务的账号可以从 PATH 找到它们。

终端恢复使用提供方的原始会话 ID，支持 `orca agent resume --agent doubao --session-id "$id" --worktree current`。TRAE 把 `doubao` 换成 `trae`。远程连接时用服务端工作区选择器替换 `current`。

## TRAE

内置 `trae` 使用 App Server。终端可以用 `-p` 指定配置。对已打开的原生会话使用以下命令，可从 `orca agent list` 获取会话 ID。

```sh
orca agent models --agent trae
orca chat trae --session "$session" --action queue
orca chat trae --session "$session" --action tasks
orca chat trae --session "$session" --action usage
```

队列支持用 `--cursor` 翻页。`add` 需要 `--text`，`update` 需要 `--id` 和完整的 `--text`，`delete` 需要 `--id`，`reorder` 用 `--id` 传入逗号分隔的全部队列 ID。`background` 把当前任务转入后台，`stop` 用 `--id` 指定后台进程。具体能力取决于当前 CLI 版本和账号。

## 豆包

内置 `doubao` 支持原生 ACP 聊天和终端 Worker。原生 Plan 与授权独立，终端启动可选 Plan 或 Goal。可重复指定 `--skill-dir`。已有的 Custom ACP 配置仍可使用，无须重复添加内置代理。

登录时在主机终端显示二维码，过期后重新点 Sign in。Orca 启动的内置豆包进程设置 `DOUBAO_CLI_NO_UPDATE_CHECK=1`，减少启动检查更新造成的中断。手动升级或外部重启共享服务仍会影响进行中的任务，建议空闲时升级。

```sh
orca agent models --agent doubao
orca agent doubao history --limit 20
orca agent doubao import --id "$id"
```

后两条命令在主机目标项目目录直接运行。列表可能跨设备、跨项目。导入会将问答明文快照保存到豆包数据目录的 `orca-history` 下，文件权限为 0600，工作区取执行时的当前目录。同一 ID 再次导入会刷新快照。Session History 可检索快照，恢复会话依赖豆包仍可访问原始 ID。

## Codebase

Codebase 通过独立的 ForgeProvider 调用主机上的 bytedcli。支持普通和草稿 MR，默认保留源分支。选中 MR 或手动刷新可读取审批、检查及评论。最多展示 100 项检查和最近 20 条评论，每条最多 2048 个字符。创建超时后只查询结果，避免重复提交。
