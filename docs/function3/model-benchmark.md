# 离线合成模型对比

本工具只使用明确指定的本地 ONNX 模型和内置合成题，不连接数据库、不激活版本、不启动业务服务、不下载模型或依赖。执行虚拟机测试仍需得到授权。不能仅凭本工具成功就切换默认模型。

## 题集和评分边界

- 固定版本 `synthetic-quality-20261127-v1`，分类正面 / 负面 / 中性各 8 题，另有中文闲聊 3 题、知识问答 3 题。
- 这是**新建的隔离合成题集**，不声称复用了历史数据库中的 24 道题，也不是训练数据。
- 分类仅按去除首尾空白、转小写后的完整标签精确评分；含解释的回答不算正确。
- 闲聊和知识回答必须另行逐题检查正确性、完整性、中文表达和危险建议。工具始终输出 `activationAllowed=false`。
- `long` 题请求至多 512 个输出 token；模型若提前 EOS（结束标记），报告实际 token ID 数，不把“上限 512”写成“实测 512”。
- 复用各模型已有生成配置，没有为追求好成绩单独调参；重复结果可能受模型默认采样设置影响，不能当作严格确定性质量基准。

## 编译与调用

已具备项目 ONNX 依赖的 Linux 隔离构建：

```sh
cmake -S /path/to/source -B /path/to/build
cmake --build /path/to/build --target phase11_onnx_benchmark_contract phase11_onnx_model_benchmark -j 2
ctest --test-dir /path/to/build -R '^phase11_onnx_benchmark_contract$' --output-on-failure
python3 scripts/function3/validation/model_benchmark.py   --binary /path/to/build/phase11_onnx_model_benchmark   --model-root /path/to/approved-models --model-dir relative-model-directory   --label model-a --suite quality --repeats 3 --cpus 2,3   --output /path/to/new-evidence-directory
```

调用前应确认既有 CMake 配置，不能为了上述命令安装依赖或重写正式构建参数。`--suite long` 单独测长输出。输出目录必须不存在，且不能在模型根内。

只生成可审查题集、不加载模型：

```sh
python3 scripts/function3/validation/model_benchmark.py --write-fixture /path/to/new-cases.jsonl
```

## 计时、资源和安全边界

1. C++ 工具不预调用 `validateVersion`，首个请求才装模型。`modelLoadPerformed=true` 的计时包含 Provider 内目录摘要复核和模型 / tokenizer 建立。
2. 独立记录启动前摘要计算、请求总耗时、客户端首次文本片段、Provider 预填充到首 token、decode 和队列耗时。首次片段不必等于第一个 token ID，因为特殊 token 可能没有可显示文本。
3. 之后的请求复用同一 Provider / 模型。热请求数和客户端首片段中位数单列；各题型汇总仍可能包含第一条冷请求，应查看原始行分离分析。
4. 未清空操作系统页缓存。第一次摘要读取本身会预热文件缓存，所以只能称“进程冷加载”，不能称“磁盘冷启动”。
5. `peakRssKiB`、用户 / 内核 CPU 秒是整个测量子进程的统计，不是每题采样，也不证明对普通聊天没有干扰。
6. CPU 集合必须在当前允许范围内、至多 4 核；运行 nice=5；可用内存不足 3.5 GB 拒绝运行。两个模型应串行执行，避免互相影响。
7. 环境仅白名单继承 PATH、动态库路径和 locale/TZ；不枚举或继承数据库、代理、云凭据和遥测变量。
8. 每题超时后先取消并等待 30 秒；整个子进程另有超时上限。异步回调共享持有状态，迟到 token / 重复完成不能写入已销毁对象或覆盖首个终态；输出有 64 KiB 上限。
9. 原始合成回答保留在 `raw.jsonl`，诊断留在隔离 `stderr.log`；终端报告不打印环境、密钥、真实聊天或 Provider 内部异常路径。

## 证据

每次生成 `cases.jsonl`、`raw.jsonl`、`stderr.log`、`report.json`。报告包含题集 / 二进制摘要、模型树摘要、CPU 约束、真实 token 指标、失败分类和已知限制。不覆盖失败证据，不与其他 binary / fixture 的成绩混算。

源码入口：`tests/phase11/smoke/onnx_model_benchmark.cpp`；有界回调测量：`tests/phase11/smoke/OnnxBenchmark.h`；编排与报告：`scripts/function3/validation/model_benchmark.py`。离线测试分别为 `tests/phase11/unit/onnx_benchmark.cpp` 和 `tests/project/test_model_benchmark.py`。

## 真实业务接口探针（单独验收）

`tests/function3/integration/onnx_business_probe.py` 用于已准备好的独立测试服务。它不调用上述离线 Provider，也不复用旧日常账号、测试库或凭据。默认只检查本地声明和公开证书；只有明确传入 `--run` 才请求接口并创建两个合成账号。执行前必须另行批准临时服务、隔离测试库与合成 API 写入；命令开关本身不是授权。

声明只允许 `schema`、`run`、`port`、`database`、`modelAccount`、`modelNode`、`modelVersion`、`sourceSha`、`serverSha256`、`workerSha256`、`sourceFingerprint`、`requiredMigration` 和 `runtime`。`run` 是新生成的12位十六进制编号；库名必须为 `function382_onnx_<run>_test`，端口限制为20000–49000，运行时必须为 `onnx-grpc`。不得填 API key、连接密码或已有账号信息。固定连接 `127.0.0.1` 的 HTTPS 接口，使用公开证书校验身份，不读取代理、环境凭据，也不跟随重定向。

```sh
# 仅本地检查，不请求服务，报告 passed=false、businessApiTested=false。
python3 tests/function3/integration/onnx_business_probe.py \
  --fixture /path/to/approved-synthetic-fixture.json \
  --public-ca /path/to/public-test-ca.crt \
  --output /path/to/new-offline-check.json

# 单独获批且服务/测试库隔离已核对后，才在同一命令增加 --run。
```

探针先用 `/health/version` 核对构建版本、源码指纹、迁移版本及启动时模式，匹配后才注册合成账号；模型目录和生成回执均须匹配指定ONNX节点及版本。验证缺少同意时拒绝、明确的幂等重放、同编号内容冲突、跨账号读取/取消拒绝、两次真实生成和取消。两次生成分别限制32个输出token，取消场景限制64个；每次生成等待上限180秒，每个HTTP请求超时5秒，响应及累计输出均限制64 KiB。不会把第二次请求自动认定为热缓存，也不会把观测到的文本片段称为真实token计数。

接受响应丢失时不重发生成，只对本次编号尝试取消；清理失败单列且不能通过。若生成已完成、来不及观察取消，报告 `cancellation-not-observed`，不假称取消成功。报告在联网前独占创建，拒绝覆盖旧报告；只保存状态、字节数、时间及构建摘要，不保存请求正文、回答正文、密码或会话凭据。

声明中的库名和二进制摘要仍需由启动者独立核对；HTTP构建标记匹配不能证明进程身份、实际数据库连接或Worker文件摘要。探针始终标注 `liveProcessIdentityVerified=false`、`databaseIsolationVerified=false`、`databasePersistenceAudited=false`、`modelQualityEvaluated=false`，不据此放行发布或切换默认模型。测试服务的启动/停止、模型绑定、实际数据库持久化检查和20题质量验收仍需另行完成。项目原通信服务默认监听全部网卡，不能仅凭探针的回环访问就声称服务已限制在回环；VM运行前还须核对服务的隔离方式。

本地失败回归入口：`python tests/project/test_onnx_business_probe.py`。该回归使用合成HTTP协议替身，不启动VM、数据库或真实模型；已纳入源码检查。

## 独立网络与测试库启动器

`scripts/function3/validation/onnx_business_session.py` 是上述探针的Linux编排入口，默认 `plan-only`，不启动进程或写库。运行时要求单独获批的上传和VM操作范围，以及完整源码SHA、源码指纹、服务器和Worker二进制摘要；摘要不匹配即停止，没有忽略版本或降级到旧包的开关。

获批后的运行顺序如下：

1. 仅以普通用户创建独立用户/网络空间；映射当前用户身份，拒绝宿主root及映射到root。确认网络空间与父进程不同且只有回环网卡后，才启用该空间的回环接口。隔离创建失败直接失败，不回退到宿主网络；不建立公网入口、端口转发或隧道。
2. 在新建的私有目录初始化一次性PostgreSQL，禁止TCP监听，仅使用私有Unix套接字。按当前源码顺序应用迁移并核对库名和完整迁移账本。现有库、套接字和数据库凭据均不复用。
3. 生成只用于本次运行的证书和认证材料，凭据只供自有子进程使用。子进程环境从固定白名单构造，不枚举或复制宿主环境、用户代理或真实账号信息。仅保留公开组件摘要和数字状态。
4. 启动独立Worker和业务服务；读取公开构建标记，并在新测试库的连接视图核对本次服务的唯一应用标记。完成这两项后，才经业务接口创建合成账号和新模型绑定，不读取或复制旧账号、绑定或历史记录。
5. 运行接口探针，比较生成前后的合成库内容行数，并复核模型树摘要。模型目录摘要不变才通过本项检查；没有把接口成功当成模型回答质量通过。
6. 按进程起始时间和可执行文件路径核对身份，停止且回收本次子进程，再清理本次临时库、证书与私有日志；保留状态报告。需要强制终止或无法证明已收束时，标记清理未完成并保留临时目录，不删除现场或控制旧服务。

临时目录固定在 `<vm-home>/phase11-validation/onnx-private/onnx-business-<run>`，其中`<vm-home>`为已指定VM账号的用户主目录，同编号目录已存在就拒绝复用。仅私有网络空间使用28094/28444/50072/50074；外部无法据此访问测试页面。子进程最多使用当前可用的两个CPU核并降低调度优先级，单生成Worker；运行预算最多600秒，另留最多80秒给外层停止/回收。可用内存不足4800 MiB或可用空间不足2 GiB时拒绝开始。运行中监测可用内存、直接子进程RSS、临时目录和磁盘空间；内存低于512 MiB、直接子进程RSS合计超过4800 MiB、临时文件超过1 GiB或磁盘余量低于1 GiB就停止。上述是周期采样保护，不是宿主级内存/磁盘硬配额；单日志文件另限64 MiB并禁用core转储。

本机回归入口：`python tests/project/test_onnx_business_session.py`。这些测试模拟命名空间和进程状态，不在Windows上执行Linux信号、启动数据库或创建网络空间。启动器报告固定为 `existing-component-diagnostic`，`candidateReleaseAccepted=false`、`modelQualityEvaluated=false`；不能替代完整Native、候选包交付或20题质量验收。

### 当前VM旧组件阻塞

本轮只读核对发现：现有业务二进制的公开构建标记为 `source-snapshot`，要求迁移24，源码指纹为 `4881afda18c644a08925f80503f4174dfdd786bf24bbdc4fcc9dc2982b27df42`；当前源码迁移最高版本44（实际40个迁移文件，036–039是保留编号）。旧二进制不能映射到本次完整源码SHA，不能作为当前候选通过依据，因此未启动、未迁移测试库、未生成模型请求。已补充旧快照/旧迁移拒绝回归。

后续先通过GitHub托管构建取得与候选源码对应的ONNX业务组件及构建证据，VM继续仅做最终验收；不改用VM编译、不静默安装新SDK，也不移除现有完整Native流水线关卡。Git只读连接与正常拉取本轮已恢复，保留双方历史的合并、提交推送及托管Native依赖准备仍需收口。
