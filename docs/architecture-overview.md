# NEBULA 技术说明

[返回首页](../README.md) · [使用指南](getting-started.md) · [界面展示](interface-preview.md)

以下说明固定到 `6276fe0b637fa9d5ce9651085e2a893883a7814c`。这份候选的 Windows 客户端版本为 `3.8.2-rc.2`，前端资源版本为 `1474e7a552157b3a`。公开下载版与验收候选的源码提交在使用指南中分别标注。

## 请求与执行链

```mermaid
flowchart LR
    User[浏览器 / Windows 桌面端] --> Edge[HTTPS 网关]
    Edge --> Web[C++20 Web 服务]
    Web --> Data[业务模块与 PostgreSQL]
    Web --> Text[ONNX 文本 Worker]
    Web --> Speech[Sherpa 语音 Worker]
    User --> Local[桌面端本机工具与 MCP]
    Web --> Agent[Agent 工作流与审批]
    Agent --> Fleet[Fleet 协调器与软件边缘]
    Web -. 指标与 Trace .-> Observer[Observer]
    Agent -. 审批与回执 .-> Observer
```

| 层 | 实现要点 |
| --- | --- |
| 网络底座 | Linux Reactor 管理非阻塞 I/O，连接处理覆盖 HTTP、HTTP/2、TLS、WebSocket 和 SSE。传输与业务分层。 |
| 业务与持久化 | 账号、会话、社区和学习工作区由独立业务模块组织。数据库迁移、消息与业务状态按提交及版本记录。 |
| 桌面端与招聘 | WebView2 承载前端和招聘浏览器。浏览器会话和招聘助手通过桌面端桥接，岗位和回执进入各自工作区。 |
| 模型执行 | 文本 Worker 通过 gRPC 处理模型校验、鉴权与流式输出。语音 Worker 运行 Sherpa 生成 PCM 音频。进程边界避免不同 ONNX Runtime 相互影响。 |
| MCP 与工作流 | 工具目录、实际可用状态、参数校验与审批回执贯穿调用。私有控制入口通过服务端授权，变更类能力依审批执行。 |
| 可观测性 | Observer 跟踪请求、队列、调用和回执。对应测试记录代码提交、环境、通过项和跳过项。 |

## 验收范围

| 环境与候选 | 实际结果 |
| --- | --- |
| GitHub Actions `53156676158` | 14 个作业通过。Linux 业务 132 项 CTest，Web 50 项、Fleet 3 项 Docker 边界。 |
| 托管 Native Worker | 导出并重载两个隔离镜像。文本 10 项、语音 12 项，包括真实生成、无效参数、鉴权和退出检查。 |
| Windows x64 | ZIP 内 511 个文件独立核验，本机 43 项进程检查通过。托管环境另有 145 项桌面生命周期和 128 项 MCP 检查。 |
| 原 CentOS 虚拟机业务包 | 同源业务包通过回环启动、运行库、前端和匿名访问检查，迁移目标 `044`。 |
| 原 CentOS 虚拟机 Native Worker | 使用原机已有 SDK 离线编译同源 Worker。文本 10 项、语音 12 项复测通过，包含 Phi-3 流式生成、Kokoro 语音合成、鉴权和异常输入。模型只读挂载，测试进程和挂载已回收。 |

原机文本 Worker 首轮停在模型校验环节。随后使用相同二进制、相同模型和相同测试截止时间复测，实际通过。首轮和复测分别留存回执。

真实跨网络音视频、BOSS 实站发送与回执、第三方工具及真实机器人按各自验收矩阵确认。合成截图用于说明界面和入口。[完整流水线](https://github.com/aurora-deng/web/actions/runs/53156676158)

## 深入阅读

- [C++ 系统架构](https://github.com/aurora-deng/web/blob/6276fe0b637fa9d5ce9651085e2a893883a7814c/docs/architecture/overview/cpp-systems.md)
- [接口与数据契约](https://github.com/aurora-deng/web/blob/6276fe0b637fa9d5ce9651085e2a893883a7814c/docs/contracts/README.md)
- [Agent 与 Skill 使用导读](https://github.com/aurora-deng/web/blob/6276fe0b637fa9d5ce9651085e2a893883a7814c/docs/learning/nebula-fleet-agent-and-skills.md)
- [Observer 文档](https://github.com/aurora-deng/web/blob/6276fe0b637fa9d5ce9651085e2a893883a7814c/docs/observability/README.md)
- [版本、下载与运行范围](getting-started.md)
