<div align="center">

# NEBULA

**C++20 网络服务、桌面工作台与可观测的 Agent 工作流。**

[![CI](https://github.com/aurora-deng/web/actions/workflows/ci.yml/badge.svg?branch=Function3.8.1)](https://github.com/aurora-deng/web/actions/runs/53156676158)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)

[使用指南](docs/getting-started.md) · [技术说明](docs/architecture-overview.md) · [界面展示](docs/interface-preview.md) · [下载](#下载与版本)

</div>

NEBULA 以 Linux C++20 服务承载聊天、社区、研途学习和模型调用。Windows 桌面端提供独立工作区、招聘浏览器和本机工具入口。Agent 工作流通过授权与审批连接业务技能，Observer 记录执行状态和调用链。

## 下载与版本

| 入口 | 适用场景 |
| --- | --- |
| [Windows x64 便携 ZIP](https://github.com/aurora-deng/web/releases/download/Function3.8.2-rc.2/nebula-windows-x64.zip) | 解压后从包内启动。配置 Windows WebView2 Runtime、Python 和相应的 NEBULA HTTPS 后端。 |
| [CentOS 9 业务运行包](https://github.com/aurora-deng/web/releases/download/Function3.8.2-rc.2/nebula-linux-x86_64.tar.gz) | 在兼容 Linux 环境核对运行库、数据库和业务配置。 |
| [维护预发布与校验文件](https://github.com/aurora-deng/web/releases/tag/Function3.8.2-rc.2) | 已公开的 `Function3.8.2-rc.2`，源码提交 `cd60d30`。 |
| [最新验证候选](https://github.com/aurora-deng/web/actions/runs/53156676158) | `Function3.8.1` 的 `6276fe0b` 候选，提供同源构建和验收记录。 |

`main` 是项目文档入口。开发源码位于 [`Function3.8.1`](https://github.com/aurora-deng/web/tree/Function3.8.1)，构建复现请固定到版本说明中的提交。

## 界面展示

以下为 `6276fe0b` 的实际前端，使用独立本机浏览器环境和合成数据。[查看完整界面图集](docs/interface-preview.md)

| 小研助手 | 联系人与会话 |
| --- | --- |
| ![小研的对话与模型侧栏](docs/assets/screenshots/candidate-6276fe0/xiaoyan.webp) | ![联系人列表与详情操作](docs/assets/screenshots/candidate-6276fe0/contacts.webp) |

## 核心能力

| 模块 | 能力 |
| --- | --- |
| 通信与账号 | Reactor、HTTP / HTTP/2 / TLS、WebSocket、SSE、账号与会话 |
| 工作区 | 聊天、图文社区、研途学习、招聘与简历、个人许愿树 |
| 模型与本机工具 | 小研模型入口、独立 ONNX 文本和 Sherpa 语音 Worker、Windows MCP 工具 |
| Agent 与 Fleet | 工作流、审批及幂等调用、gRPC 协调器和软件边缘 |
| Observer | 调用追踪、队列及延迟诊断、执行与验收回执 |

## 验证进度

- `6276fe0b` 的 14 个 GitHub Actions 作业通过。Linux 业务通过 132 项 CTest，Web 和 Fleet 的 53 项 Docker 边界通过，两个 Native Worker 在托管 Docker 中通过 22 项检查。
- 原 CentOS 虚拟机通过同源业务包的启动、迁移至 `044`、运行库、前端资源及未登录访问检查。两个 Worker 在原机用只读模型完成了 22 项复测，包括 Phi-3 文字生成和 Kokoro 语音合成。
- Windows 候选的本机隔离运行通过 43 项进程检查。真实跨网视频、招聘实站投递闭环和真实机器人执行待各自验收。[详细验证范围](docs/architecture-overview.md#验收范围)

## 参与与许可

欢迎基于可复现的问题、接口契约或独立测试提交 Issue 或 Pull Request。[贡献指南](CONTRIBUTING.md) · [Apache License 2.0](LICENSE)
