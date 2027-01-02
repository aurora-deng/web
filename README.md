<div align="center">

# NEBULA

**把学习、求职和任务执行放在同一个工作台。**

Windows 桌面端 · Linux C++20 后端 · 独立模型 Worker

[![维护预发布](https://img.shields.io/badge/release-3.8.2--rc.2-0e7490)](https://github.com/aurora-deng/web/releases/tag/Function3.8.2-rc.2)
[![Function3.8.1 CI](https://github.com/aurora-deng/web/actions/workflows/ci.yml/badge.svg?branch=Function3.8.1)](https://github.com/aurora-deng/web/actions/runs/53156676158)
[![Apache License 2.0](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)

[功能概览](#功能概览) · [下载与快速开始](#下载与快速开始) · [界面图集](docs/interface-preview.md) · [系统架构](#系统架构) · [验收记录](#验收记录)

</div>

NEBULA 把备考资料、岗位信息、会话和 AI 助手收进一个桌面应用。备考时，可以在「研途」整理资料、错题和计划，再用「小研」针对手头材料提问。求职时，可以在内嵌浏览器查看岗位，把职位描述保存到工作区，再从收藏、公司和简历页面继续处理。运行工具或 Agent 任务时，可以查看授权、执行状态和回执。

[![NEBULA 小研工作区，包含会话、输入区与模型配置侧栏](docs/assets/screenshots/candidate-6276fe0/xiaoyan.webp)](docs/interface-preview.md)

*小研工作区，来自候选 `6276fe0b` 的实际前端。界面截图使用合成数据。[浏览完整图集](docs/interface-preview.md)*

## 功能概览

| 工作区 | 可以做什么 |
| --- | --- |
| **研途学习** | 管理学习计划和考试日程，整理笔记、资料、错题与知识点，从错题复习或组卷入口继续练习。 |
| **小研助手** | 发起对话、选择已配置的模型、挂载学习资料，并查看当前上下文和权限。模型可用性取决于部署配置。 |
| **求职工作区** | 从推荐、已投、收藏、公司和简历页查看各类记录。在独立招聘浏览器中浏览岗位，用招聘助手采集、筛选和保存职位描述。 |
| **消息与社区** | 管理联系人、查看会话、搜索消息。可在广场浏览图文内容，也可在个人工作区编辑许愿牌并设定公开范围。 |
| **本机工具与任务** | 检索工具目录，通过 MCP（模型上下文协议）接入已配置的本机工具。按任务查看授权、运行状态和回执。 |

<details>
<summary>展开查看求职、联系人、工具与任务界面</summary>

| 求职工作区 | 联系人与会话 |
| --- | --- |
| ![求职工作区的推荐、已投、收藏、公司和简历入口](docs/assets/screenshots/candidate-6276fe0/jobs.webp) | ![联系人列表、资料和备注操作](docs/assets/screenshots/candidate-6276fe0/contacts.webp) |

| 工具目录 | 任务回执 |
| --- | --- |
| ![工具目录和工具检索入口](docs/assets/screenshots/candidate-6276fe0/tools.webp) | ![任务状态列表和回执详情](docs/assets/screenshots/candidate-6276fe0/tasks.webp) |

</details>

## 下载与快速开始

| 我要做什么 | 从这里开始 |
| --- | --- |
| 在 Windows 上体验 | [下载 Windows x64 便携 ZIP](https://github.com/aurora-deng/web/releases/download/Function3.8.2-rc.2/nebula-windows-x64.zip) |
| 在 CentOS 9 兼容环境运行后端 | [下载 Linux x86_64 运行包](https://github.com/aurora-deng/web/releases/download/Function3.8.2-rc.2/nebula-linux-x86_64.tar.gz) |
| 核对包的完整性及已知限制 | [SHA256SUMS](https://github.com/aurora-deng/web/releases/download/Function3.8.2-rc.2/SHA256SUMS) · [维护预发布说明](https://github.com/aurora-deng/web/releases/tag/Function3.8.2-rc.2) |
| 复现下方的构建和验收结果 | [候选 `6276fe0b` 的 Actions 作业与制品](https://github.com/aurora-deng/web/actions/runs/53156676158) |

公开下载版是 `Function3.8.2-rc.2`，对应源码提交 `cd60d30`。本文截图、源码导航和验收记录对应后续候选 `6276fe0b`。复现时以附件清单中的源码提交和 SHA-256 校验值为准。

### 启动 Windows 桌面端

1. 准备 Windows 10/11 x64、WebView2 Runtime 和 Python 3.11 或更高版本。登录和业务同步需要可访问的 NEBULA HTTPS 后端。
2. 完整解压便携包，在包内目录打开 PowerShell。主程序、前端资源及配套工具从同一份便携包获取。
3. 把下例的服务器地址和端口换成实际部署值。先运行启动预检，成功后移除 `--check` 再启动。示例使用独立体验目录。

```powershell
$NebulaData = Join-Path $env:LOCALAPPDATA 'NebulaPreview'
python .\run_desktop.py --binary .\nebula_companion.exe --frontend .\frontend\phase11 --data-dir $NebulaData --server nebula.example.org --tls-port 443 --check
```

Linux 后端先用包内的 `release_preflight.py` 核对运行库和文件，再按部署环境配置 PostgreSQL、认证和服务入口。版本选择、数据目录和 Linux 复现步骤见 [NEBULA 使用指南](docs/getting-started.md)。

### 从源码跑一轮测试

`main` 提供项目首页及文档，开发源码在 `Function3.8.1` 分支。下面将源码固定到[验收候选](https://github.com/aurora-deng/web/tree/6276fe0b637fa9d5ce9651085e2a893883a7814c)。 `debug` 预设在 Linux 上运行，需预先准备 C++20 编译器、CMake 3.21+、Ninja、OpenSSL、nghttp2 和 GoogleTest。

```bash
git clone https://github.com/aurora-deng/web.git nebula-src
cd nebula-src
git fetch origin refs/heads/Function3.8.1
git switch --detach 6276fe0b637fa9d5ce9651085e2a893883a7814c
cmake --preset debug
cmake --build --preset debug --parallel 2
ctest --preset debug
```

该预设覆盖通信层和内存业务。PostgreSQL 业务、Redis、模型推理与 Fleet 有各自的配置和验收作业。[复现说明](https://github.com/aurora-deng/web/blob/6276fe0b637fa9d5ce9651085e2a893883a7814c/docs/ops/validation/reproduce.md)

## 系统架构

```mermaid
flowchart LR
    Desktop["Windows 桌面端 · WebView2"] --> Gateway["HTTPS 网关"]
    Browser["浏览器"] --> Gateway
    Desktop --> MCP["本机工具 · MCP"]
    Gateway --> Server["Linux C++20 业务服务"]
    Server --> Database[("PostgreSQL")]
    Server --> Text["ONNX 文本 Worker"]
    Server --> Speech["Sherpa 语音 Worker"]
    Server --> Agent["Agent 工作流与审批"]
    Agent --> Fleet["Fleet 协调器与软件边缘"]
    Server -. 请求追踪 .-> Observer["Observer · 观测与诊断"]
    Agent -. 执行回执 .-> Observer
```

- **通信。** Linux Reactor 根据 I/O 就绪事件驱动非阻塞连接，承载 HTTP、HTTP/2 与 TLS。实时消息和流式更新可使用 WebSocket、SSE。业务模块负责账号、会话和工作区状态。
- **模型。** 文本与语音 Worker 通过进程边界隔离各自的运行库。文本 Worker 处理请求并流式返回生成结果，语音 Worker 调用 Sherpa 合成音频。
- **任务。** Agent 将工作流步骤、调用权限和审批串起来。涉及外部执行时，回执记录执行状态，Observer 可关联请求、队列及调用过程。Fleet 的软件协调和边缘进程可独立验收。

| 想读哪一部分 | 跳到源码或设计文档 |
| --- | --- |
| 连接、协议与业务 | [后端源码](https://github.com/aurora-deng/web/tree/6276fe0b637fa9d5ce9651085e2a893883a7814c/backend/server) · [C++ 系统架构](https://github.com/aurora-deng/web/blob/6276fe0b637fa9d5ce9651085e2a893883a7814c/docs/architecture/overview/cpp-systems.md) |
| 工作区与桌面桥接 | [前端源码](https://github.com/aurora-deng/web/tree/6276fe0b637fa9d5ce9651085e2a893883a7814c/frontend/phase11) · [Windows 客户端](https://github.com/aurora-deng/web/tree/6276fe0b637fa9d5ce9651085e2a893883a7814c/client/companion) |
| 模型与 Worker | [推理模块](https://github.com/aurora-deng/web/tree/6276fe0b637fa9d5ce9651085e2a893883a7814c/backend/ai/inference) · [Native 交付说明](https://github.com/aurora-deng/web/blob/6276fe0b637fa9d5ce9651085e2a893883a7814c/docs/ops/validation/native-delivery.md) |
| 工作流与可观测性 | [Agent 与 Skill 使用导读](https://github.com/aurora-deng/web/blob/6276fe0b637fa9d5ce9651085e2a893883a7814c/docs/learning/nebula-fleet-agent-and-skills.md) · [Observer](https://github.com/aurora-deng/web/blob/6276fe0b637fa9d5ce9651085e2a893883a7814c/docs/observability/README.md) |
| 接口与制品 | [接口与数据契约](https://github.com/aurora-deng/web/blob/6276fe0b637fa9d5ce9651085e2a893883a7814c/docs/contracts/README.md) · [技术说明](docs/architecture-overview.md) |

## 验收记录

以下记录对应同一份 `6276fe0b` 候选，前端资源版本为 `1474e7a552157b3a`。

| 验收环境 | 通过的检查 |
| --- | --- |
| **GitHub Actions** | 14 个作业通过。Linux 业务回归通过 132 项 CTest，Web 和 Fleet 分别通过 50 项与 3 项 Docker 边界检查。 |
| **托管 Docker · Native Worker** | 文本 Worker 10 项、语音 Worker 12 项通过，覆盖真实生成、参数错误、鉴权和退出。 |
| **Windows x64** | 本机隔离运行通过 43 项进程检查，托管环境通过 145 项桌面生命周期检查与 128 项 MCP 检查。 |
| **原 CentOS 虚拟机** | 同源业务包通过回环启动、运行库、前端与匿名访问检查，迁移目标为 `044`。两类 Worker 使用原机只读模型完成 22 项复测，包括 Phi-3 流式生成和 Kokoro 语音合成。 |

真实跨网视频及 TURN 中继、BOSS 实站发送与回执、各第三方工具联调和真实机器人执行仍有待验收项。原机文本 Worker 首轮卡在模型校验，相同二进制和模型的复测通过。[Actions 记录](https://github.com/aurora-deng/web/actions/runs/53156676158) · [详细验收范围](docs/architecture-overview.md#验收范围)

## 参与与许可

发现问题时，请在 [Issues](https://github.com/aurora-deng/web/issues) 附上版本或提交、复现步骤、预期结果和可公开的最小日志。开发改动从源码分支开始，首页、使用文档和界面展示从 `main` 开始。欢迎补充可复现的测试、接口契约或使用说明。[贡献指南](CONTRIBUTING.md)

项目使用 [Apache License 2.0](LICENSE)。
