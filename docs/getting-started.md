# NEBULA 使用指南

[返回首页](../README.md) · [技术说明](architecture-overview.md) · [界面展示](interface-preview.md)

## 选包与核对版本

| 用途 | 获取方式 |
| --- | --- |
| Windows 10/11 x64 桌面端 | [下载完整便携 ZIP](https://github.com/aurora-deng/web/releases/download/Function3.8.2-rc.2/nebula-windows-x64.zip) |
| CentOS 9 x86_64 业务后端 | [下载 Linux 运行包](https://github.com/aurora-deng/web/releases/download/Function3.8.2-rc.2/nebula-linux-x86_64.tar.gz) |
| 校验下载 | [SHA256SUMS](https://github.com/aurora-deng/web/releases/download/Function3.8.2-rc.2/SHA256SUMS) |
| 复现新的验收候选 | [提交 `6276fe0b` 的 Windows 和 CentOS 制品](https://github.com/aurora-deng/web/actions/runs/53156676158) |

公开的 `Function3.8.2-rc.2` 对应源码 `cd60d3013ab9924bc40f3a6daa276640e7090e6d`。使用 Actions 候选时以附件清单中的 `revision` 和校验值为准。对照 `SHA256SUMS` 中的同名条目，在 Windows 可用 `Get-FileHash -Algorithm SHA256 <文件>`，Linux 可用 `sha256sum <文件>`。

## Windows 桌面端

1. 准备已安装的 WebView2 Runtime 和 Python 3.11 或更高版本。登录及业务同步需要已配置的 NEBULA HTTPS 后端。
2. 把便携包完整解压到独立目录，与原版本目录分开。主程序、`WebView2Loader.dll`、前端资源和本机工具目录通过包内路径配合启动。
3. 在解压目录打开 PowerShell。把示例中的主机和端口换成实际后端信息。`--data-dir` 选择你的 NEBULA 专用目录。已有专用目录用于继续使用现有资料，新目录用于独立体验。

```powershell
$NebulaServer = 'nebula.example.org'
$NebulaTlsPort = 443
$NebulaData = Join-Path $env:LOCALAPPDATA 'NebulaPreview'
python .\run_desktop.py `
  --binary .\nebula_companion.exe `
  --frontend .\frontend\phase11 `
  --data-dir $NebulaData `
  --server $NebulaServer `
  --tls-port $NebulaTlsPort `
  --check
```

4. 检查成功后移除 `--check`，使用同一组参数启动。切换客户端版本前先在原窗口保存内容并正常退出。

单独的 `nebula_companion.exe` 可用作主程序文件。首次使用时优先下载完整 ZIP，以便同时取得匹配的配套资源。

| 想做的事 | 进入哪里 |
| --- | --- |
| 整理资料、错题和学习计划 | 研途学习工作区 |
| 看推荐、已投、收藏、公司和简历 | 求职工作区，招聘浏览器在单独的子页 |
| 使用聊天、找联系人、看通知 | 消息与联系人 |
| 切换模型、做资料问答 | 小研助手，模型和权限从该工作区配置 |
| 核对和配置本机工具 | 设置中的 MCP 管理，状态与执行结果可在任务回执查看 |

## Linux 运行与源码复现

在兼容 Linux 环境解压业务包，先用包内的 `release_preflight.py` 检查文件与运行库。业务启动使用部署环境提供的 PostgreSQL、认证和私有配置。结合 [Linux 运行复现说明](https://github.com/aurora-deng/web/blob/6276fe0b637fa9d5ce9651085e2a893883a7814c/docs/ops/validation/reproduce.md) 和 [Native 交付说明](https://github.com/aurora-deng/web/blob/6276fe0b637fa9d5ce9651085e2a893883a7814c/docs/ops/validation/native-delivery.md) 核对依赖、迁移和模型入口。

```bash
git clone https://github.com/aurora-deng/web.git nebula-src
cd nebula-src
git fetch origin refs/heads/Function3.8.1
git switch --detach 6276fe0b637fa9d5ce9651085e2a893883a7814c
```

最小通信测试使用项目的 `debug` CMake 预设。完整业务、Redis、模型和 Worker 的测试按 [原运行选择](https://github.com/aurora-deng/web/actions/runs/53156676158) 和 [技术说明](architecture-overview.md#验收范围) 核对。固定候选内含迁移目标 `044`，数据库升级以包内脚本及迁移台账为准。
