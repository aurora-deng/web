# Native / Fleet 托管依赖接续方案

状态：**第一阶段已按用户对具体两项方案的继续指令接续；安装与真实进程结果以本轮托管报告为准**。全部安装限于一次性 GitHub Ubuntu 24.04 x64 Runner。Windows 与原 VM 不安装 SDK，不改系统、代理、防火墙或原数据库；不下载模型、用户声音样本或视频素材。第二阶段 Native SDK 尚未准入。

## 第一阶段：Fleet gRPC

目的：打通真实 Fleet/Observer 进程、任务/回执与 gRPC 技能，生成后续完整 Docker 验收所需的 Fleet 二进制。

- Ubuntu 官方签名软件源：`libgrpc++-dev`、`libgrpc-dev`、`protobuf-compiler-grpc` 固定 `1.51.1-4.1build5`。
- Protobuf 开发库、编译器及对应运行库固定 `3.21.12-8.2ubuntu0.4`；执行前须由签名 APT 索引确认存在。不允许因版本缺失自动回退或改版本。
- 仅允许其必需的 Abseil、c-ares、RE2、SSL、zlib、pkgconf 与相同版本 gRPC/Protobuf 运行包；先输出模拟事务的实际版本、压缩/安装大小，拒绝删除现有包、无关升级和未登记依赖。若方案与实际不同，停止安装并报告。
- 下载总量上限 64 MiB、新增依赖安装上限 256 MiB；完整构建含临时库最多 30 分钟、增量空间 8 GiB，编译并发 2。上限是停止预算，不是声称实际占用。
- 保留依赖身份、编译与测试的脱敏报告 7 天；SDK、编译产物和合成测试环境随 Runner 回收。没有用户内容或真实凭据。

官方资料：[gRPC 开发包](https://packages.ubuntu.com/noble/libgrpc%2B%2B-dev)、[gRPC 编译器插件](https://packages.ubuntu.com/noble/protobuf-compiler-grpc)、[Protobuf 开发包](https://packages.ubuntu.com/da/noble/libprotobuf-dev)。具体 amd64 可安装版本最终由签名索引验证，网页说明不替代安装验证。

实现入口为 `scripts/project/hosted_fleet.py --install-approved`，仅接受 Ubuntu 24.04 x64 的一次性 GitHub 托管环境。它在作业内创建 Ubuntu 官方签名源的独立索引与缓存，不修改系统软件源；固定十个主包及对应运行库版本，拒绝无关包、删除、额外架构和无关升级。下载前记录实际事务及压缩/安装大小，冻结全部版本，下载后按签名元数据摘要逐包核对，安装使用 `--no-download`；事务漂移就停止。元数据缓存计入 64 MiB 检查，安装增量上界 256 MiB，构建复用既有 8 GiB 进程组保护与 30 分钟作业上限。十项离线安装边界测试已通过，不代表托管安装或 gRPC 进程已通过。

实际首轮已由[运行 52732841484](https://github.com/aurora-deng/web/actions/runs/52732841484)验证：源码 `33c03233` 的 Fleet 安装和 20 项真实 C++ gRPC 测试通过。依赖归档 13,846,220 字节、签名索引缓存 47,222,987 字节，合计 61,069,207 字节；安装大小上界 81,674,240 字节。安装只发生在一次性 Runner，Windows 和原 VM 未修改。此结果不授权第二阶段 SDK。

## 第二阶段：Native SDK（独立准入）

源码已有开关和 SDK 获取脚本，当前托管作业却只有检查、没有所需初始配置。需要在新作业中复用已批准的 PostgreSQL、sodium、curl、HTTP/2 事务，同时准备 SDK 前缀和 CMake 初始缓存。以下是官方发布资产的已核对元数据，尚未下载或执行：

| SDK | 固定资产 | 压缩字节 | SHA-256 |
|---|---|---:|---|
| ONNX Runtime 1.28.0 | `onnxruntime-linux-x64-1.28.0.tgz` | 9,125,960 | `a3e1b79d7bb1bf09696ce675f49e4064e6c81f6202b8225624fff0e93f8d6407` |
| ONNX Runtime GenAI 0.17.0 | `onnxruntime-genai-0.17.0-linux-x64.tar.gz` | 11,811,857 | `482a17113556ff76c53820b801f391cdcbaac0b6c4089065182683c03fdbc8d9` |
| Sherpa ONNX 1.13.8 | `sherpa-onnx-v1.13.8-linux-x64-shared-lib.tar.bz2` | 9,816,899 | `3892d184be41027e18165e67f549cd4e4cdd8dcd73ac5579e97afd55e14e30b6` |

来源为 Microsoft 的 ONNX Runtime / GenAI 和 k2-fsa 的 Sherpa ONNX 官方 GitHub Release。三包压缩合计 30,754,716 字节；展开大小与相互 ABI 兼容性尚未验证，不能声称安装后必然通过。

RocketMQ C++ 5.1.1 继续使用项目已固定的 Apache 源码提交：clients `da8271b572b41b627bcbbdfb5b3310c0c5e4736b`，apis `bc8e1845a8b0a1b5ec828690324401a323244354`。还需先完成归档大小/摘要核验、离线依赖清单及既有兼容补丁的原文件摘要核对，才提供该阶段的最终安装事务。**第一阶段批准不授权第二阶段安装。**

## Docker 完整验收

复用现有 `offline_docker.py` 的 `FROM scratch`、不拉镜像、不联网构建、只读文件系统、去能力和受限内存/PID 方案。只启动本轮带随机所有者标识的容器；数据库和账号使用合成数据，Web 只监听回环。验收后只回收本轮对象，不清理旧镜像、卷或用户资料。

当前工具要求服务包含四个 Fleet 程序；缺失就失败，禁止用旧镜像/旧二进制填充，也不通过隐藏跳过 Fleet 将“完整 Docker”改成成功。运行地点与候选上传文件、大小及清理范围须在执行前列明；原 VM 空间不足时保留阻塞，不自动进行磁盘清理。

接续的 Web/Fleet Docker 验收选择 GitHub 临时业务作业，不向原 VM 上传或在 Windows 安装 Docker。该作业复用已批准的两类依赖，从同一源码编译 Web 与 Fleet，先分别测试再打包。镜像构建禁联网、禁止拉取基础镜像，业务只映射回环随机端口，Fleet 网络关闭；数据库和密钥只含临时合成数据，容器按核验后的所有者及固定编号回收，镜像和缓存随 Runner 回收。报告明确 Native Worker 未验收，不能借此关闭 Native、真模型或真机待办。
