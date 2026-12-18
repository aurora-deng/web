# 多工作流与扩展约定

CI 是持续集成：把源码检查、编译、隔离验证等流程自动编排。它与业务运行时的 DAG（有向无环任务图）不是同一层，不能把全部流程硬编码在一个文件或单一执行器分支里。

## 已有工作流

| 文件 | 责任 | 触发边界 |
| --- | --- | --- |
| [ci.yml](../../../.github/workflows/ci.yml) | 总入口、依赖顺序、手动选择 | 保持原 push、PR 和手动入口 |
| [verify-source.yml](../../../.github/workflows/verify-source.yml) | 双平台源码、前端和 Observer 契约 | 由总入口调用 |
| [verify-cpp-systems.yml](../../../.github/workflows/verify-cpp-systems.yml) | C++ 系统测试与 Sanitizer 矩阵 | 由总入口调用 |
| [verify-browser.yml](../../../.github/workflows/verify-browser.yml) | 真实 Edge 中的双向音视频、双方授权和资源释放 | 源码门禁通过后自动运行；仅使用合成设备与本机信令 |
| [verify-fleet-grpc.yml](../../../.github/workflows/verify-fleet-grpc.yml) | 预装 SDK 的车队隔离测试 | 仅显式手动运行，保留 isolated-ci 环境 |
| [verify-business.yml](../../../.github/workflows/verify-business.yml) | 托管 Ubuntu 的 PostgreSQL、业务、OTLP、真实通话信令及运行包验证 | 源码通过后自动执行 |
| [verify-native.yml](../../../.github/workflows/verify-native.yml) | 已预装原生依赖与 Worker 验证 | 业务验证通过后，显式手动选择 |

这些流程只验证和生成制品，不自动替换正式服务。拆分保留原有检查命令、矩阵、超时、Action 固定提交和制品名，不把本地契约通过描述为 GitHub 远端运行成功。

## 2026-12-18 自动验收补齐

总入口新增 `acceptance` 汇总关卡：等待每一条流水线后始终执行。自动源码、C++、浏览器和业务关卡必须成功；手动选择的原生或 Fleet 关卡也必须成功，取消、缺失结果和意外跳过都会失败。没有选择的隔离关卡明确记录为未运行，不能解释成完整业务验收通过。JSON 证据和 GitHub 作业摘要同时输出，失败时仍上传证据。旧的 `run_business` 布尔输入保留兼容性；即使为 false，也不再跳过业务验证。

浏览器关卡复用 Runner 中已有的 Edge、Node 和 Python，不安装依赖，不申请真实麦克风和摄像头。它验证真实 WebRTC 双向音频字节与视频帧，信令和设备来自合成夹具。因此它能发现浏览器媒体回归，但不等于验证了两台真实设备之间的 NAT 穿透、TURN 中继或真实后端信令。

当前推进顺序是：源码/C++/浏览器 → 托管机上的真实业务、通话信令、OTLP 和运行包验证 → VM 最终验收 → 独立的正式部署审批。原生进程与跨设备视频仍是后续专项。正式服务替换、Runner 安装、长期运行服务和网络变更不能混入普通推送。

用户已选择托管 Runner，并批准2026-12-18依赖清单及一次性合成数据库写入。业务关卡复用托管机上的 PostgreSQL 16，仅通过 Ubuntu 包管理器安装[固定开发包](../../../.github/hosted-linux-dependencies.json)，模拟安装计划出现删除软件或版本不一致时中止。安装器拒绝本机与自托管环境，构建和验收进程按8 GiB磁盘增长预算监测，作业上限30分钟，证据保留7天。[首次完整手动验收](https://github.com/aurora-deng/web/actions/runs/50252065458)已通过，随后按批准方案转入自动业务触发。原生模型和 Fleet 的托管依赖尚未接通；没有把 VM 注册为 Runner。

HTTP/2 开发包获补充批准后，真实安装发现当前 Ubuntu 镜像已经撤下该固定版本（404）。安装器从 [Ubuntu 官方快照](https://snapshot.ubuntu.com/) 取回同一版本，先核对 Runner 已签名 APT 索引中的文件名、架构、大小和 SHA-256，再交给 APT 解析安装；不升级到未经批准的新版本，不关闭 TLS 或包认证，不修改软件源配置。缺少索引、摘要不符或下载重定向时停止。该下载与安装仍仅发生在一次性托管机。

该轮从空目录构建并迁移至 schema 44，CTest 130项通过；未配置的 Redis 1项明确未运行。真实业务涵盖注册登录、WebSocket、幂等写入、Outbox SSE 与重启恢复；真实信令验证双方许可、非成员拒绝、多标签接听、语音 SDP、撤销及重连。OTLP 接收器故障不影响业务，恢复后重新收到调用链。现场指标响应为86946字节，超过原探测器64 KiB读取上限；现对指标采用256 KiB完整读取，普通响应保留64 KiB上限，超限不再返回部分成功。采样按场景前后精确增量核验，不依赖初始化请求的累计值。

运行包已生成、核验 SHA-256 并解包启动验证。它来自 Ubuntu 24.04 托管机；CentOS VM 的运行兼容性、Windows桌面打包、原生模型/Fleet和真实跨网络通话尚未在本轮验收。

## 后续新增接口

1. 在 `.github/workflows/` 增加独立、单一职责的 YAML 文件，以 `on.workflow_call` 声明可复用入口，不复制整个总入口。
2. 在 [workflow-catalog.json](../../../.github/workflow-catalog.json) 登记 `id`、`path`、`kind`、`jobs`、`manualOnly`、`effects`、`inputs` 和 `requires`。注册表允许增加条目，不写死工作流总数。
   手动关卡通过 `requestInputs` 声明哪些输入会选中它；新增自动关卡同时加入汇总作业的 `needs`。检查器会拒绝漏掉关卡的汇总配置。
3. 在总入口新增一个 `jobs.<id>.uses: ./.github/workflows/<file>.yml`，用 `needs` 声明依赖。需要输入时在调用方与被调用方声明一致的 boolean、number 或 string 类型。
4. 不暴露任意 shell 命令、任意 Runner 或任意部署地址作为输入。权限默认 `contents: read`；不使用 `secrets: inherit` 隐式传递所有凭据。
5. 会访问预配置隔离 Runner 的流程，在调用方和被调用作业内同时保留手动事件门禁，保留环境审批。未来生产发布工作流必须另行设计和批准，不能混入普通 PR。
6. 运行 `python scripts/project/check_workflows.py` 与 `python tests/project/test_workflow_catalog.py`，再跑源码 CI。检查覆盖目录注册、调用目标、依赖循环、权限、手动门禁和固定 Action 提交，但不替代 GitHub 的 YAML 与平台运行校验。

可复用工作流语法参照 [GitHub 官方说明](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)。本轮源码和合成验收制品按用户授权上传原 GitHub 仓库；未上传原VM数据库或本机认证资料。

## 业务工作流边界

`backend/workflow/` 是通用执行引擎，不是“只支持一种业务”的目录。现有 Agent 提案和审批分别构造 `WorkflowGraph` 并执行；未来的新业务图应留在自己的业务领域，复用引擎，而不是加入一个全局大 switch。具体接口与生命周期见 [业务工作流说明](../../../backend/workflow/README.md)。

需要同时运行不同业务图时，注入同一个有界 `WorkflowRuntime`，共享运行名额；不要为每次请求创建新线程池。现有单个 DagExecutor 的一次一图保护继续保留。`nebula_workflow_runtime_contract` 是原生 CI 必需测试，覆盖容量、隔离与取消后的排空。专项根因与验收边界见 [DAG、多工作流与噪声处理报告](../../function3/dag-workflow-noise-report.md)。

[复现与交付](reproduce.md) · [C++ 系统验证](cpp-systems.md)


## 维护候选托管扩展（2026-12-18）

`run_windows`选择Windows x64完整桌面构建、14组原生合同、schema 2包和全新目录验包。Boost/WebView2只使用明确配置的已有SDK；缺件立即失败，不下载安装。Native/Fleet现改用GitHub托管Ubuntu，先输出依赖预检；没有批准和准备完整SDK之前保持阻塞，不再等待不存在的自托管Runner。

普通推送继续运行源码、C++、浏览器和完整业务关卡；三个可选关卡不选择时明确跳过，不等于能力通过。维护发布还须通过`release_candidate.py`，独立要求Windows托管构建、Redis、CentOS 9兼容性和VM最终运行等同SHA证据。普通CI绿色不能替代交付检查。CentOS镜像当前仅固定公开元数据，未执行拉取或安装。


Windows托管关卡还会在解包目录运行实际窗口生命周期检查，报告包含源码SHA、程序摘要、WebView2导航和所有自有进程退出状态。发布检查拒绝拿只检查模式、另一份程序或遗留进程替代桌面运行证据。运行快照短暂共享冲突可在原截止时间内重试，持续失败和进程提前退出仍失败。


## 已批准的托管依赖与CentOS预检（2026-12-18）

用户已批准在一次性Runner内下载Boost 1.92.0、WebView2 SDK 1.0.4370.26，并拉取固定CentOS 9镜像预检。`run_windows`现从`.github/hosted-windows-dependencies.json`取得固定来源、长度和摘要；只解压头文件、x64 Loader、元数据与许可，不运行安装器，不安装Runtime。至少8GiB可用空间，临时增量上限3GiB，作业30分钟；Windows本机和原VM不安装。缺摘要、异常跳转、越界或超预算直接失败。

`run_centos`沿用固定镜像，先做非root、只读、断网的基础清点，再按已批准的[固定依赖方案](../../function3/function382-centos-build-plan.md)执行临时容器依赖关卡。安装阶段没有源码或宿主目录挂载，仅容器内root具备RPM所需的有限能力；不转发密钥或宿主环境。解析出的替换/删除、版本漂移、非官方签名、超预算均拒绝安装。

依赖通过后，使用去除凭据与私有数据的源码快照，在非root、断网、无额外能力的容器中编译独立libcurl和完整业务目标，运行独立Redis、临时PostgreSQL、CTest、OTLP和真实后端合成信令。Linux包包含实际使用的库、加载器及许可；新容器独立解包，核对每个库都从已核验的包内目录解析，再以新临时库测试启动。源码SHA、包摘要和ABI证明必须一致。结构化证据和制品保留7天，原始业务日志、数据库和临时密钥不上传。依赖成功不代表应用通过；完整关卡失败时`buildCompleted`与`applicationAbiTested`保留实际阶段。VM和真实设备媒体不在这一关。超时只清理身份标签核对通过的本次容器。

两项仍需明确的手动选择和隔离环境；普通推送不会触发新依赖下载。当前候选能否发布继续由维护发布门禁单独判断。
