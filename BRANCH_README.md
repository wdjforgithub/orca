# Orca 定制分支

`feat/wdj` 汇总个人定制功能。上游是 [stablyai/orca](https://github.com/stablyai/orca)，当前定制提交的基线是 `385bf10cf9d`。

## 已实现的功能

- **TRAE CLI**。在 Orca 中启动 TRAE CLI 原生聊天，支持模型与推理强度选择、Standard/Max 上下文、Plan 模式及权限选项。接入 MCP、状态 Hook 和会话历史，支持恢复、删除会话以及 `/compact`、`/recap`。
- **豆包 CLI**。支持通过终端或 ACP 原生聊天启动豆包。在 Orca 中检查登录状态、按会话 ID 恢复，以及选择模型和推理强度。支持从 SSH 工作区查询模型，并为编排 worker 提供豆包启动和会话恢复能力。
- **Codebase 合并请求**。识别字节 Codebase 仓库，通过 `bytedcli` 读取分支对应的 MR 和合并状态，将结果用于 Orca 的分支审查与工作区清理判断。
- **批量关闭机器人聊天**。`orca bot chats close` 支持传入多个聊天 ID，也可从 `--file` 或 `--stdin` 读取。默认保护仍在运行的聊天，`--force` 可显式关闭符合条件的活动聊天。关闭后保留历史。

## 后续使用 cherry-pick 更新

日常开发在 `feat/wdj` 上提交，保留新增功能的提交 SHA。需要更新到上游新版时，在 GitHub 的 Fork 页面切到 `main`，点 **Sync fork → Update branch**。然后从同步后的 `main` 建临时分支，将定制提交移植过去。

下面的 `fork` 指向自己的 GitHub Fork。如果是新克隆且远端叫 `origin`，把命令中的 `fork` 换成 `origin`。

```sh
git fetch fork main feat/wdj
git switch -c feat/wdj-next fork/main
git cherry-pick <定制提交的 SHA>
```

有多个定制提交时，按从旧到新的顺序 cherry-pick。遇到冲突时，解决后执行 `git add <文件>`，再执行 `git cherry-pick --continue`。验证新分支可用后，用下面的命令更新远端 `feat/wdj`。若远端在这期间有新提交，Git 会拒绝覆盖。

```sh
git push --force-with-lease fork HEAD:refs/heads/feat/wdj
```
