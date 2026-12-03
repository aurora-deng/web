<div align="center">

# NEBULA

**从 C++20 网络服务，到可观测的业务系统与 Agent 工作流。**

A C++20 web server, business workbench, and approval-gated agent playground.

[![CI](https://github.com/aurora-deng/web/actions/workflows/ci.yml/badge.svg?branch=function3.8)](https://github.com/aurora-deng/web/actions/workflows/ci.yml?query=branch%3Afunction3.8)
![C++20](https://img.shields.io/badge/C%2B%2B-20-00599C?logo=cplusplus&logoColor=white)
![Platform](https://img.shields.io/badge/Web_Runtime-Linux-333333?logo=linux&logoColor=white)
[![License](https://img.shields.io/badge/License-Apache--2.0-blue)](https://github.com/aurora-deng/web/blob/function3.8/LICENSE)
![Status](https://img.shields.io/badge/Function3.8-source_preview-d99a28)

[项目截图](#项目截图) · [快速开始](#快速开始) · [核心能力](#核心能力) · [架构](#架构一览) · [文档](#文档导航) · [版本与验证](#版本与验证)

</div>

---

NEBULA 把网络编程放进一个可以持续演进的真实工程：底层是 Linux C++20 通信服务，上层承载聊天、社区、研途学习与小研 AI；独立的 DAG、Fleet 和 Agent 子系统用于探索持久化工作流、审批与执行分离、故障恢复和可观测性。

项目面向 **C++ 后端、Linux 系统与 AI 工程化学习和实践**。它不是“下载即上生产”的通用平台，也不以尚未验证的压测数字或机器人能力作为卖点。

> **当前源码：[`function3.8`](https://github.com/aurora-deng/web/tree/function3.8)。** 本版包含研途、求职、阅读、模型与 MCP 管理入口，以及三维神树和个人许愿树。Linux 隔离预览已用合成账号验证，实际外部工具和生产切换仍单列验收。`main` 保持项目介绍入口；现有 `Function3.6` 二进制交付包属于旧版本。详见 [3.8 功能、部署与验证说明](https://github.com/aurora-deng/web/blob/function3.8/docs/releases/function3.8.md)。

## 项目截图

以下画面来自 Windows Edge 访问 Linux 上的 [Function3.8 预览](https://github.com/aurora-deng/web/tree/function3.8)，使用合成演示账号和故事。

| 历代故事广场 | 神树 · 祈福牌预览 |
| --- | --- |
| ![历代故事广场的四列故事卡片](docs/assets/screenshots/nebula-community.webp) | ![挂有公开故事的神树](docs/assets/screenshots/nebula-public-tree.webp) |

| 个人许愿树 · 外观定制 | 工具目录 |
| --- | --- |
| ![个人许愿树的树形、配色与牌面设置](docs/assets/screenshots/nebula-wish-tree.webp) | ![按分类浏览工具及任务入口](docs/assets/screenshots/nebula-tools.webp) |

<details>
<summary>翻牌与手机布局</summary>

![神树祈福牌的翻牌动画](docs/assets/screenshots/nebula-tree-flip.webp)

<img src="docs/assets/screenshots/nebula-mobile-tree.webp" alt="手机上的神树与双列牌卡" width="390">

</details>

神树、个人树、工具与手机截图对应资源版本 `140e684974d82ee4`；广场、研途和小研画面保留此前的 3.8 预览记录。截图展示界面与操作入口，具体能力及待验收项以版本说明为准。

| 研途学习工作区 | 小研助手 |
| --- | --- |
| ![研途的学习导航和今日总览](docs/assets/screenshots/nebula-study.webp) | ![小研的对话与模型入口](docs/assets/screenshots/nebula-assistant.webp) |

## 核心能力

| 层次 | 已有实现与用途 | 边界 |
| --- | --- | --- |
| 网络服务 | Reactor、非阻塞 I/O、协程与线程池，HTTP / WebSocket / SSE / HTTP/2 / TLS | Web 运行时以 Linux 为主；不是完整业务的 Windows 一键部署包 |
| 业务工作台 | 账号、联系人、聊天与附件、社区和研途学习入口 | 完整业务需要数据库、认证与运行配置，不能由最小构建替代 |
| AI 工程化 | 小研、检索与模型适配边界、私人推理隔离 | 模型和第三方服务需要单独配置；默认不自动下载模型或依赖 |
| DAG 与 Fleet | C++ 有界工作流、SQLite 检查点、独立 gRPC 协调器与边缘、ACK 与重启对账 | 软件边缘验证不等于真实机器人验收；Nav2 实机调度未开放 |
| Agent 与 Skill | Schema 参数校验、来源与新鲜度、幂等调用、精确技能版本、审批和结果台账 | 读、提案、外部效果分离；改派、隔离与提醒不自动变成真实控制 |
| Observer | 业务埋点、Trace、队列与 ACK 诊断、回放与证据查询 | 以具体测试和实测报告为准，不把理论吞吐当作实测性能 |

## 架构一览

```mermaid
flowchart LR
    U[浏览器 / 客户端] --> G[网关]
    G --> W[C++ Web 与登录鉴权]
    G --> S[研途与账号工作区]
    W --> B[聊天 / 社区 / AI 适配器]
    W --> C[私有控制页与访问检查]
    S --> A[Agent / Skill 运行时]
    A --> P[人工审批与幂等台账]
    P --> F[独立 Fleet gRPC / 软件边缘]
    F --> D[DAG 与检查点]
    B -. 指标与链路 .-> O[Observer]
    A -. 审计与结果 .-> O
    F -. 事件与回放 .-> O
```

**控制页不是公开静态文件夹。** `/phase11/agent-control/` 默认关闭，启用后仍复用原有登录和明确的账号白名单；普通前端快照不包含该目录。写入申请需要人工审批，检查点数据库与事务不暴露为 Agent 工具。详见 [Agent 与技能导读](https://github.com/aurora-deng/web/blob/function3.8/docs/learning/nebula-fleet-agent-and-skills.md) 和 [C++ 系统架构](https://github.com/aurora-deng/web/blob/function3.8/docs/architecture/overview/cpp-systems.md)。

## 快速开始

### 1. 获取指定版本

```bash
git clone --branch function3.8 --single-branch https://github.com/aurora-deng/web.git
cd web
```

分支会继续演进；需要复现固定源码时，请记录并检出对应提交 SHA。

### 2. Linux 最小构建与测试

先准备项目要求的 **C++20 编译器、CMake ≥ 3.21、Ninja、OpenSSL、nghttp2 和 GoogleTest**。以下命令不安装依赖，不连接生产数据库，也不启动完整站点。

```bash
cmake --preset debug
cmake --build build/debug --parallel 2
ctest --test-dir build/debug --output-on-failure --no-tests=error
```

`debug` 预设默认关闭 PostgreSQL、Sodium、外部模型及 gRPC 适配器。完整业务环境、数据目录与启动配置请按 [从干净目录复现](https://github.com/aurora-deng/web/blob/function3.8/docs/ops/validation/reproduce.md) 逐项准备，不能省略认证配置。

### 3. 独立 Fleet / Agent 验证

在已经具备兼容 gRPC、Protobuf 和 SQLite 开发环境的机器上：

```bash
python3 -B scripts/project/cpp_systems.py \
  --build-dir build/fleet-release --with-grpc
```

该入口构建并运行隔离的契约与进程测试，**不是生产启动命令**。不具备依赖时应先核实环境，不会替你静默安装。可从 [原生交付预检](https://github.com/aurora-deng/web/blob/function3.8/docs/ops/validation/native-delivery.md) 继续了解环境要求。

## 版本与验证

| 版本 / 入口 | 定位 | 应该怎么看 |
| --- | --- | --- |
| [`function3.8`](https://github.com/aurora-deng/web/tree/function3.8) | 当前工作区与三维树景源码预览 | [功能、迁移、接口和验证边界](https://github.com/aurora-deng/web/blob/function3.8/docs/releases/function3.8.md) |
| [`Function3.7`](https://github.com/aurora-deng/web/tree/Function3.7) | Agent / Skill 与私有控制台的源码验证预览 | [本次改动、已验证项与未通过项](https://github.com/aurora-deng/web/blob/function3.8/docs/releases/function3.7.md) |
| [`Function3.6`](https://github.com/aurora-deng/web/releases/tag/Function3.6) | 已有 Linux ZIP 与离线 Docker 交付 | [对应部署手册](https://github.com/aurora-deng/web/blob/Function3.6/docs/ops/runtime/function3.6-deployment.md)，不要混用版本 |
| `main` | 项目介绍与导航 | README 更新不表示业务源码已经合并 |

**验证口径：** 单元测试、进程契约、长稳压测、性能预算和真实机器人是不同门槛。当前版本已有 Linux 隔离预览及 Windows 浏览器验证；原业务账号接入、外部模型、MATLAB、真实浏览器 MCP 与跨设备通话仍按各自验收记录判断。CI 徽章是远端实时状态，不替代部署验收记录。

## 文档导航

| 你想做什么 | 从这里开始 |
| --- | --- |
| 浏览所有文档 | [文档分类](https://github.com/aurora-deng/web/blob/function3.8/docs/README.md) |
| 理解业务和实现边界 | [业务导读](https://github.com/aurora-deng/web/blob/function3.8/docs/business/README.md) · [上线台账](https://github.com/aurora-deng/web/blob/function3.8/docs/business/release-matrix.md) |
| 查看接口与协议 | [接口契约](https://github.com/aurora-deng/web/blob/function3.8/docs/contracts/README.md) |
| 阅读 C++ / Fleet / Agent | [系统架构](https://github.com/aurora-deng/web/blob/function3.8/docs/architecture/overview/cpp-systems.md) · [Agent 与 Skill](https://github.com/aurora-deng/web/blob/function3.8/docs/learning/nebula-fleet-agent-and-skills.md) |
| 构建、校验与运行 | [干净环境复现](https://github.com/aurora-deng/web/blob/function3.8/docs/ops/validation/reproduce.md) · [原生包预检](https://github.com/aurora-deng/web/blob/function3.8/docs/ops/validation/native-delivery.md) |
| 学习监控与故障排查 | [Observer 课程与实操](https://github.com/aurora-deng/web/blob/function3.8/docs/observability/README.md) |

<details>
<summary>历史版本与演进</summary>

- [版本差异目录](https://github.com/aurora-deng/web/blob/function3.8/docs/releases/README.md)
- [Function3.6：DAG、Fleet 与离线交付](https://github.com/aurora-deng/web/blob/function3.8/docs/releases/function3.6.md)
- [Function3.5：记忆、工作流与网关](https://github.com/aurora-deng/web/blob/function3.8/docs/releases/function3.5.md)

阶段记录是历史证据，请结合对应提交和版本说明阅读，不直接等同于当前验收状态。

</details>

## 参与与许可

欢迎围绕可复现问题、契约测试、边界清晰的小改动提出 Issue 或 Pull Request。提交前请阅读 [贡献指南](https://github.com/aurora-deng/web/blob/function3.8/CONTRIBUTING.md)。不要提交密钥、真实用户数据、模型文件或运行数据库。

本项目采用 [Apache License 2.0](https://github.com/aurora-deng/web/blob/function3.8/LICENSE)。第三方依赖与模型遵循各自许可。
