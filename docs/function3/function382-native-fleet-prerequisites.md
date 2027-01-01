# Native / Fleet 托管依赖接续方案

状态：Fleet 已有托管运行证据。Native 已准备接入代码和离线回归，固定 SDK 准入及真实执行以本轮批准和托管报告为准。全部新增依赖限于一次性 GitHub Ubuntu 24.04 x64 Runner。原 VM 继续用于最终验收。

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

原托管作业只检查预装 SDK。新流程由早期关卡读取 Runner 工具与空间，再由真正编译的独立作业准备所需依赖。复用已批准的 PostgreSQL、sodium、curl、HTTP/2、gRPC 和 Protobuf 事务，由 `hosted_native.py` 在 `build-function3/ci-native-sdk-…` 中创建 SDK 前缀和 CMake 初始缓存。以下为本轮复核的官方资产元数据，尚未下载或执行。

| SDK | 固定资产 | 压缩字节 | SHA-256 |
|---|---|---:|---|
| ONNX Runtime 1.28.0 | `onnxruntime-linux-x64-1.28.0.tgz` | 9,125,960 | `a3e1b79d7bb1bf09696ce675f49e4064e6c81f6202b8225624fff0e93f8d6407` |
| ONNX Runtime GenAI 0.17.0 | `onnxruntime-genai-0.17.0-linux-x64.tar.gz` | 11,811,857 | `482a17113556ff76c53820b801f391cdcbaac0b6c4089065182683c03fdbc8d9` |
| Sherpa ONNX 1.13.8 | `sherpa-onnx-v1.13.8-linux-x64-shared-lib.tar.bz2` | 9,816,899 | `3892d184be41027e18165e67f549cd4e4cdd8dcd73ac5579e97afd55e14e30b6` |

来源为 Microsoft 的 ONNX Runtime / GenAI 和 k2-fsa 的 Sherpa ONNX 官方 GitHub Release。三包压缩合计 30,754,716 字节；展开大小与相互 ABI 兼容性尚未验证，不能声称安装后必然通过。

Sherpa 官发布的 `shared-lib` 资产只含库。构建脚本另从 [同版本固定提交](https://github.com/k2-fsa/sherpa-onnx/blob/11afbd009a7f8c08f4bcf2fc1b265d0df4670fbf/sherpa-onnx/c-api/c-api.h) 核对和补齐 167,657 字节的 C API 头文件。动态库版本和原固定归档保持一致。

RocketMQ C++ 5.1.1 继续使用项目已锁定的 Apache 源码提交，clients 为 `da8271b572b41b627bcbbdfb5b3310c0c5e4736b`，apis 为 `bc8e1845a8b0a1b5ec828690324401a323244354`。每包最多 32 MiB，只从 GitHub 官方 codeload 获取。记录实际归档摘要，按项目记录核对补丁前后的 18 个文件，并用官方 Git 对象标识核对三份协议文件。SDK 关闭示例、第三方测试和依赖自动获取。整作业最多 45 分钟、临时增量上限 8 GiB，只新增作业专用目录。**第一阶段批准不授权第二阶段安装。**

## 两个 Native Worker 的验收范围

Native 包独立解包后，从同一份制品生成 ONNX、Speech 两个容器镜像。两者各自核对编译程序摘要和共享库，拒绝交叉配对。归档重导入后启动只读、无外网、无附加能力的容器。ONNX 运行真实本地 RPC，检查启动环境、数值范围、TLS 配置、鉴权、已授权的结构化响应和退出。Speech 检查无效语速、超长文本、缺失资料以及允许的边界。

真正生成文字或音频需要显式传入独立作业中已核验的测试模型。驱动支持 `--onnx-fixture`、`--speech-fixture`，保存条件、数值和结果状态。无模型报告中的 `textGenerationVerified` 与 `speechSynthesisVerified` 为 false。

`run_native_models` 默认关闭，且必须与 `run_native` 同时选择。所选作业验证两个模型的固定摘要后才挂入容器。模型、生成文字和生成音频均不进入制品，Speech 的模型用例单独使用 1024 MiB 容器内存上限。只在一次性 GitHub Ubuntu Runner 获取这两份公开夹具。

- ONNX 候选使用 [Microsoft GenAI v0.17.0 的小型 CPU 测试模型](https://github.com/microsoft/onnxruntime-genai/tree/1d67be30e5b1ed0c264f6f41c598f85157e8288b/test/models/hf-internal-testing/tiny-random-gpt2-fp32)，5 个文件共 3,499,202 字节。使用合成提示，检查模型校验、流式输出和终态。测试专用对话模板应与下载物摘要分开记录。
- [Sherpa 官方 Kokoro 同名归档](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models)当前资产为 147,082,503 字节，官方 SHA-256 为 `6ea79a9e7384721688b715d0fd4075a057559ca98e82b17760ead993918c777c`。项目原有校验固定 `a1e94694…`，两者按不同资产处理。原包可用时优先复用，使用新归档前需单独准入。语音测试使用合成文本和已有内置音色，只验证 PCM 格式、时长和音频样本，测试音频不进交付包或报告。

## Docker 完整验收

复用现有 `offline_docker.py` 的 `FROM scratch`、不拉镜像、不联网构建、只读文件系统、去能力和受限内存/PID 方案。只启动本轮带随机所有者标识的容器；数据库和账号使用合成数据，Web 只监听回环。验收后只回收本轮对象，不清理旧镜像、卷或用户资料。

当前工具要求服务包含四个 Fleet 程序；缺失就失败，禁止用旧镜像/旧二进制填充，也不通过隐藏跳过 Fleet 将“完整 Docker”改成成功。运行地点与候选上传文件、大小及清理范围须在执行前列明；原 VM 空间不足时保留阻塞，不自动进行磁盘清理。

接续的 Web/Fleet Docker 验收选择 GitHub 临时业务作业，不向原 VM 上传或在 Windows 安装 Docker。该作业复用已批准的两类依赖，从同一源码编译 Web 与 Fleet，先分别测试再打包。镜像构建禁联网、禁止拉取基础镜像，业务只映射回环随机端口，Fleet 网络关闭；数据库和密钥只含临时合成数据，容器按核验后的所有者及固定编号回收，镜像和缓存随 Runner 回收。报告明确 Native Worker 未验收，不能借此关闭 Native、真模型或真机待办。
