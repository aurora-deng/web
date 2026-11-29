<a id="testing-and-runtime-verification"></a>

# 测试与运行时验证

首次检出项目时，请参考[干净 Linux 环境复现](../ops/validation/reproduce.md)，选择通信传输配置或可丢弃 PostgreSQL 测试配置。该说明中记录的两种配置均从空构建目录完成过构建和启动，但不代表当前检出版本已经验证。源码与前端检查使用 `python scripts/project/ci_checks.py source`。

<a id="reading-goal-and-design-rationale"></a>

## 阅读目标与设计理由

本文说明如何将架构设计转化为可重复的验证证据：单元测试覆盖协议和组件边界，黑盒测试覆盖外部可观察的 HTTP 行为，运行时检测器检查对象生命周期与并发缺陷，模糊测试向增量解析器输入异常数据。这些层次互相补充；单次测试全部通过，并不能证明整个服务器在所有情况下都正确。

先通过[架构说明](../architecture/overview/ARCHITECTURE.md)确认需要保持的不变量，再在正确性检查通过后参考[性能测试说明](../performance/BENCHMARK.md)。这一顺序能避免功能增加速度超过验证能力，也适用于后续 ROS 2 通信、设备协议和实时路径：都需要组件测试、端到端故障用例、运行时观测以及明确的环境记录。

服务器及其原生测试面向 Linux，需要 C++20 编译器、CMake 3.16 或更高版本、Python 3，以及系统已安装的 GoogleTest。下面仅为 Debian / Ubuntu 的依赖安装示例；安装属于需要人工批准的操作，不能直接据此自动执行：

```sh
sudo apt update
sudo apt install build-essential cmake python3 libgtest-dev
```

构建过程不会使用 `FetchContent` 自动下载依赖。当 `BUILD_TESTING=ON` 且缺少 GoogleTest 时，CMake 会停止并提示安装；只构建生产程序时可以使用 `-DBUILD_TESTING=OFF`。

<a id="unit-and-integration-tests"></a>

## 单元测试与集成测试

按选定构建选项执行测试：

```sh
bash scripts/run_tests.sh
```

等价的手动步骤：

```sh
cmake -S . -B build-tests -DCMAKE_BUILD_TYPE=Debug -DBUILD_TESTING=ON
cmake --build build-tests --parallel
ctest --test-dir build-tests --output-on-failure
```

CTest 注册 GoogleTest 用例；在 Linux 且 Python 3 可用时，还会注册 `http_blackbox` 和 `websocket_blackbox` 集成测试。每个集成脚本会启动独立进程组中的测试服务，检查 HTTP 或 WebSocket 行为，结束时仅终止自己创建的进程组。默认测试端口为 8080；共享主机上应将 `WEB_TEST_PORT` 设置为已确认空闲的测试端口，不得占用或停止已有服务。

针对已经完成构建的程序，只运行黑盒检查：

```sh
python3 tests/integration/http_blackbox.py --server ./build-tests/webserver
python3 tests/integration/websocket_blackbox.py --server ./build-tests/webserver
```

HTTP 黑盒检查覆盖根路由、动态用户路由、授权提前拒绝、连接复用、分块响应、非法协议输入以及 1 MiB 待处理输入上限。测试还会让 `/slow` 占用 HTTP 执行器，同时检查 `/fast`，最后验证可协作取消的 `/slow` 在五秒截止时间到达时返回 504。

WebSocket 黑盒测试覆盖升级握手、掩码、分片、UTF-8、关闭语义、跨 Reactor 投递、应用消息封装、ACK（消息确认）关联、重复抑制、ACK 超时重试，以及离线重试耗尽。测试将服务固定为一个 Reactor，验证运行两秒的 WebSocket 处理器不会阻塞另一条连接上的快速处理器；处理器抛出异常时必须以 1011 关闭连接。

重试用例还模拟接收方已经完成业务处理、但 ACK 丢失的情况；下一次投递应被确认，而不是重复执行业务回调。DeliveryTracker 和 DeliveryService 单元测试使用显式单调时间点以及可控制的 OutboundReceipt 对象，无需休眠即可检查 ACK 所有权、保留期限、容量、过期投递、失败通知与准确的重试边界。

当用例断言精确时间戳时，会关闭重试抖动，再单独验证确定性抖动是否处于配置范围。退避测试检查以 500ms 为基础的指数增长和最大延迟上限；服务指标测试区分 ACK 超时与传输失败，并检查计数器和瞬时量快照。

分发器并发测试会在替换路由的同时，由四个线程执行分发。执行器生命周期测试确认关闭过程先排空已经接受的任务，再拒绝后续提交。取消测试区分显式停止请求与单调时钟截止时间，并证明可协作的循环能够退出。容量隔离测试阻塞只有一个工作线程的 HTTP 通道，要求独立的 WebSocket 通道仍能完成工作；WebSocket 黑盒测试还要求可协作超时的处理器以 1013 关闭连接。修改这些并发边界后，应在 Linux 下运行 TSan 测试。

HTTP 黑盒测试请求 `/delivery-metrics`，将响应解析为 JSON，再检查计数器和瞬时量分组。这验证的是外部可观察的路由契约；告警阈值与外部指标存储仍属于部署层职责。

跨平台的接收方幂等性测试不需要启动服务：

```sh
python3 tests/python/reliable_websocket_consumer_test.py
```

该测试检查先处理后 ACK 的顺序、重复消息的 ACK 行为、业务处理与 ACK 失败边界、非法消息封装拒绝、容量淘汰及保留到期。只要 Python 3 可用，CTest 就会将其注册为 `reliable_inbox_unit`，包括非 Linux 开发主机。

<a id="sanitizers"></a>

## 运行时缺陷检测器

每种检测器配置使用独立构建目录。ASan 用于地址和内存访问检查，UBSan 用于未定义行为检查，TSan 用于线程数据竞争检查：

```sh
# AddressSanitizer plus UndefinedBehaviorSanitizer
bash scripts/run_tests.sh -DWEBSERVER_ENABLE_ASAN=ON -DWEBSERVER_ENABLE_UBSAN=ON

# ThreadSanitizer (must not be combined with ASan or UBSan)
BUILD_DIR=build-tsan bash scripts/run_tests.sh -DWEBSERVER_ENABLE_TSAN=ON
```

这些选项会为可复用的服务器核心、可执行程序及单元测试加入检测代码。需要 Clang 或 GCC，以及相应的检测器运行库。TSan 不得与 ASan 或 UBSan 组合启用。

<a id="httpparser-fuzzing"></a>

## HttpParser 模糊测试

libFuzzer 目标默认关闭，启用时需要 Clang：

```sh
CC=clang CXX=clang++ cmake -S . -B build-fuzz \
  -DBUILD_TESTING=OFF \
  -DWEBSERVER_BUILD_FUZZER=ON \
  -DWEBSERVER_ENABLE_ASAN=ON \
  -DWEBSERVER_ENABLE_UBSAN=ON
cmake --build build-fuzz --target http_parser_fuzz --parallel
mkdir -p tests/fuzz/corpus
./build-fuzz/http_parser_fuzz tests/fuzz/corpus -max_len=2097152
```

测试程序以增量方式喂入数据，覆盖流式请求解析；完整流水线请求结束后重置解析器，同时在不完整输入之间保留解析状态。
