# ============================================================
# 文件名：CMakeLists.txt
# ------------------------------------------------------------
# 【职责比喻：工厂图纸 / 装配清单】
#   本文件是整座工厂的"施工图纸"和"装配清单"——它告诉构建系统 CMake：
#   要生产哪些产品（target）、每个产品需要哪些原料（源文件）、用什么工艺
#   （编译选项）、装配顺序（依赖链接）。图纸写好后，一句 cmake -B build
#   就能自动调度编译器、链接器把整座工厂搭起来。
#
# 关键技术点（初学者重点理解）：
#   1. C++20 标准：项目大量使用协程（std::coroutine_handle）、concept 等
#      C++20 特性，必须强制要求 C++20 且关闭编译器扩展。
#   2. 核心库分离（webserver_core）：业务逻辑全部收敛进静态库，主程序和
#      测试程序都链接它，避免源码重复。
#   3. Sanitizer 可选开关：ASan/UBSan/TSan 是内存与线程安全检查工具，
#      INTERFACE 库统一承载编译/链接选项，按需启用。
#   4. 三层测试：GTest 单元测试 + Python 黑盒测试 + libFuzzer 模糊测试，
#      从单元到协议到漏洞挖掘全覆盖。
#   5. WebSocket 模块：握手 / 编解码 / 单帧解析 / 消息组装 / 会话 / 会话工厂 / 管理器 /
#      分发器分层；出站体系使用 OutboundTask + OutboundQueue + TransportWriter，
#      HTTP->WS 协议升级经 SessionFactory 依赖倒置。
#      webserver_core；后续又加入 HTTP/2 与可选 TLS/ALPN 传输层。
# ============================================================

# ==============================================================================
# CMake 最低版本约束
# 项目中用到的 CMake 特性（INTERFACE 库、生成器表达式、gtest_discover_tests 等）要求至少3.16
# ==============================================================================
cmake_minimum_required(VERSION 3.16)

# 定义项目名称 webserver，指定编程语言仅使用 C++
project(webserver LANGUAGES CXX)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

# ==============================================================================
# C++ 标准配置
# 项目基于 C++20，大量使用协程（std::coroutine_handle）、新范围for、concept等C++20特性
# ==============================================================================
# 指定C++标准为C++20
set(CMAKE_CXX_STANDARD 20)
# 强制要求编译器必须支持指定C++标准，不自动回退到低版本
set(CMAKE_CXX_STANDARD_REQUIRED ON)
# 关闭编译器私有扩展（如GNU扩展 -std=c++20 vs -std=gnu++20）
# 保证代码严格遵循ISO C++标准，提升跨编译器可移植性，防止无意间依赖GCC拓展语法
set(CMAKE_CXX_EXTENSIONS OFF)

# 启用CTest测试框架（后续 enable_testing() 由 include(CTest) 自动引入）
include(CTest)
# 查找系统线程库，Linux下封装pthread，必须依赖
find_package(Threads REQUIRED)
find_package(OpenSSL REQUIRED COMPONENTS SSL Crypto)

# TLS 传输层依赖 SSL_read_ex / SSL_write_ex（OpenSSL 1.1.1+）。仅仅找到名为
# libssl 的库还不够：用户目录可能同时残留旧 OpenSSL 或 BoringSSL，CMake 随后
# 会把不匹配的头文件和库拼在一起，直到编译 TlsTransport.cpp 才出现难懂的报错。
# 在配置阶段检查实际选中的头文件和库，让依赖选错时立即给出可操作的诊断。
include(CheckCXXSymbolExists)
unset(WEBSERVER_HAS_SSL_READ_EX CACHE)
unset(WEBSERVER_HAS_SSL_WRITE_EX CACHE)
set(CMAKE_REQUIRED_INCLUDES "${OPENSSL_INCLUDE_DIR}")
set(CMAKE_REQUIRED_LIBRARIES OpenSSL::SSL OpenSSL::Crypto)
check_cxx_symbol_exists(SSL_read_ex "openssl/ssl.h" WEBSERVER_HAS_SSL_READ_EX)
check_cxx_symbol_exists(SSL_write_ex "openssl/ssl.h" WEBSERVER_HAS_SSL_WRITE_EX)
unset(CMAKE_REQUIRED_INCLUDES)
unset(CMAKE_REQUIRED_LIBRARIES)
if(NOT WEBSERVER_HAS_SSL_READ_EX OR NOT WEBSERVER_HAS_SSL_WRITE_EX)
    message(FATAL_ERROR
        "The selected OpenSSL does not provide SSL_read_ex/SSL_write_ex. "
        "OPENSSL_INCLUDE_DIR='${OPENSSL_INCLUDE_DIR}', "
        "OPENSSL_SSL_LIBRARY='${OPENSSL_SSL_LIBRARY}', "
        "OPENSSL_CRYPTO_LIBRARY='${OPENSSL_CRYPTO_LIBRARY}'. "
        "Use one OpenSSL 1.1.1+ installation for both headers and libraries. "
        "If ~/.local shadows the system installation, set OPENSSL_ROOT_DIR, "
        "OPENSSL_INCLUDE_DIR, OPENSSL_SSL_LIBRARY and OPENSSL_CRYPTO_LIBRARY explicitly.")
endif()

find_path(NGHTTP2_INCLUDE_DIR nghttp2/nghttp2.h)
find_library(NGHTTP2_LIBRARY NAMES nghttp2)
if(NOT NGHTTP2_INCLUDE_DIR OR NOT NGHTTP2_LIBRARY)
    message(FATAL_ERROR "Native HTTP/2 requires libnghttp2-dev (Debian/Ubuntu: sudo apt install libnghttp2-dev).")
endif()

# ==============================================================================
# 可选编译选项：各类Sanitizer内存/线程检查工具
# ASan：内存越界、野指针、内存泄漏
# UBSan：未定义行为（整数溢出、空指针解引用、类型转换错误）
# TSan：线程竞争、数据竞争（多线程竞态条件）
# fuzzer：libFuzzer模糊测试，仅Clang支持
# option(变量名 提示文本 默认值)，编译时可通过 -Dxxx=ON/OFF 控制开关
# ==============================================================================
option(WEBSERVER_ENABLE_ASAN "Enable AddressSanitizer" OFF)
option(WEBSERVER_ENABLE_UBSAN "Enable UndefinedBehaviorSanitizer" OFF)
option(WEBSERVER_ENABLE_TSAN "Enable ThreadSanitizer" OFF)
option(WEBSERVER_BUILD_FUZZER "Build the libFuzzer HttpParser harness (Clang only)" OFF)
option(WEBSERVER_ENABLE_GRPC "Build the optional gRPC service on a separate listener" OFF)
option(WEBSERVER_BUILD_BENCHMARKS "Build repeatable Phase 10 benchmark clients" OFF)
option(WEBSERVER_ENABLE_PHASE11 "Build the dependency-free Phase 11 domain/application core" ON)
option(WEBSERVER_ENABLE_POSTGRES "Enable the Phase 11 PostgreSQL adapter (never auto-downloads)" OFF)
option(WEBSERVER_ENABLE_SODIUM "Enable the Phase 11 libsodium credential adapter (never auto-downloads)" OFF)
option(WEBSERVER_ENABLE_CURL_CLIENT "Enable the Phase 11 libcurl model client (never auto-downloads)" OFF)
option(WEBSERVER_ENABLE_ONNX_GENAI "Enable the Phase 11 ONNX Runtime GenAI provider (never auto-downloads)" OFF)

if((WEBSERVER_ENABLE_POSTGRES OR WEBSERVER_ENABLE_SODIUM OR
    WEBSERVER_ENABLE_CURL_CLIENT OR WEBSERVER_ENABLE_ONNX_GENAI) AND
   NOT WEBSERVER_ENABLE_PHASE11)
    message(FATAL_ERROR "Phase 11 dependency adapters require WEBSERVER_ENABLE_PHASE11=ON")
endif()

if(WEBSERVER_BUILD_BENCHMARKS AND NOT WEBSERVER_ENABLE_GRPC)
    message(FATAL_ERROR "WEBSERVER_BUILD_BENCHMARKS requires WEBSERVER_ENABLE_GRPC=ON")
endif()

# TSan 和 ASan/UBSan 运行时库冲突，无法同时启用，直接报错终止构建
if(WEBSERVER_ENABLE_TSAN AND (WEBSERVER_ENABLE_ASAN OR WEBSERVER_ENABLE_UBSAN))
    message(FATAL_ERROR "TSan cannot be combined with ASan or UBSan; use separate build directories.")
endif()

# 创建INTERFACE接口库：webserver_sanitizers
# INTERFACE库不生成目标文件，仅统一承载编译选项、链接选项，供其他target链接复用
add_library(webserver_sanitizers INTERFACE)

# 启用AddressSanitizer配置
if(WEBSERVER_ENABLE_ASAN)
    # 编译参数：INTERFACE 开启asan，保留调用栈信息,方便定位崩溃位置
    target_compile_options(webserver_sanitizers INTERFACE -fsanitize=address -fno-omit-frame-pointer)
    # 链接参数：链接asan运行时库
    target_link_options(webserver_sanitizers INTERFACE -fsanitize=address)
endif()

# 启用未定义行为检查UBSan
if(WEBSERVER_ENABLE_UBSAN)
    target_compile_options(webserver_sanitizers INTERFACE -fsanitize=undefined -fno-omit-frame-pointer)
    target_link_options(webserver_sanitizers INTERFACE -fsanitize=undefined)
endif()

# 启用线程竞争检查TSan
if(WEBSERVER_ENABLE_TSAN)
    target_compile_options(webserver_sanitizers INTERFACE -fsanitize=thread -fno-omit-frame-pointer)
    target_link_options(webserver_sanitizers INTERFACE -fsanitize=thread)
endif()

add_subdirectory(backend/systems)

# 跨 HTTP/SSE/WebSocket/gRPC 共用的安全基础层。独立成库后，gRPC 组件测试
# 不必为了复用令牌校验而链接 Linux epoll 网络核心。
add_library(webserver_security
    backend/server/security/AuthToken.cpp)
target_include_directories(webserver_security PUBLIC ${PROJECT_SOURCE_DIR})
target_link_libraries(webserver_security PUBLIC OpenSSL::Crypto webserver_sanitizers)

# ==============================================================================
# Phase 11 业务核心
#
# 默认目标只有标准 C++ 依赖，因此在 PostgreSQL/libsodium/libcurl/ONNX 尚未安装时也能
# 构建和验证领域规则。四个外部适配器必须由用户显式打开；CMake 只查找指定环境中
# 已存在的库，绝不使用 FetchContent 或在配置时联网下载。
# ==============================================================================
add_library(webserver_telemetry
    backend/application/observability/tracing/Telemetry.cpp
    backend/application/observability/operations/BusinessOperation.cpp
    backend/application/observability/tracing/DetachedSpan.cpp
    backend/application/observability/logging/BusinessLog.cpp)
target_include_directories(webserver_telemetry PUBLIC ${PROJECT_SOURCE_DIR})
target_link_libraries(webserver_telemetry PUBLIC Threads::Threads OpenSSL::Crypto webserver_sanitizers)
if(WEBSERVER_ENABLE_PHASE11)
    # 可移植任务队列与 JSON 工具不依赖 Reactor；AI Worker 和业务共享这两个小组件。
    add_library(webserver_application_support
        backend/application/runtime/BoundedExecutor/BoundedExecutor.cpp
        backend/application/modules/shared/transport/FlatJson/FlatJson.cpp)
    target_include_directories(webserver_application_support PUBLIC ${PROJECT_SOURCE_DIR})
    target_link_libraries(webserver_application_support PUBLIC Threads::Threads webserver_sanitizers webserver_telemetry)

    # AI 核心可独立构建；只依赖领域/Repository 契约，不链接网络核心。
    add_library(webserver_ai
        backend/ai/registry/DeterministicExactScorer/DeterministicExactScorer.cpp
        backend/ai/rag/DeterministicKnowledgeIndex/DeterministicKnowledgeIndex.cpp
        backend/ai/registry/ModelEvaluationService/ModelEvaluationService.cpp
        backend/ai/registry/ModelRegistryService/ModelRegistryService.cpp
        backend/ai/rag/RagService/RagService.cpp
        backend/ai/inference/resilience/ResilientModelProvider/ResilientModelProvider.cpp
        backend/ai/private/application/PrivateGenerationService/PrivateGenerationService.cpp
        backend/ai/private/infrastructure/PrivateModelRouter/PrivateModelRouter.cpp
        backend/ai/training/data/JsonlTrainingDataExporter/JsonlTrainingDataExporter.cpp
        backend/ai/training/data/TrainingDataService/TrainingDataService.cpp)
    target_include_directories(webserver_ai PUBLIC ${PROJECT_SOURCE_DIR})
    target_link_libraries(webserver_ai PUBLIC webserver_application_support OpenSSL::Crypto)
    # Chat use cases depend on ports only; a driver is selected at assembly time.
    add_library(webserver_chat_workspace
        backend/application/modules/chat/application/ChatWorkspaceService/ChatWorkspaceService.cpp
        backend/application/modules/contacts/application/UserDirectoryService/UserDirectoryService.cpp)
    target_include_directories(webserver_chat_workspace PUBLIC ${PROJECT_SOURCE_DIR})
    target_link_libraries(webserver_chat_workspace PUBLIC webserver_sanitizers)
    add_library(webserver_phase11
        backend/application/storage/InMemoryStore/InMemoryStore.cpp
        backend/application/storage/memory/MemoryAccountRepository/MemoryAccountRepository.cpp
        backend/application/storage/memory/MemoryContactsRepository/MemoryContactsRepository.cpp
        backend/application/storage/memory/MemoryConversationRepository/MemoryConversationRepository.cpp
        backend/application/storage/memory/MemoryEvaluationRepository/MemoryEvaluationRepository.cpp
        backend/application/storage/memory/MemoryFileRepository/MemoryFileRepository.cpp
        backend/application/storage/memory/MemoryGenerationAuditRepository/MemoryGenerationAuditRepository.cpp
        backend/application/storage/memory/MemoryKnowledgeRepository/MemoryKnowledgeRepository.cpp
        backend/application/storage/memory/MemoryMessageWriteRepository/MemoryMessageWriteRepository.cpp
        backend/application/storage/memory/MemoryModelRepository/MemoryModelRepository.cpp
        backend/application/storage/memory/MemoryOutboxRepository/MemoryOutboxRepository.cpp
        backend/application/storage/memory/MemoryTrainingRepository/MemoryTrainingRepository.cpp
        backend/application/storage/memory/MemoryWorkspaceRepository/MemoryWorkspaceRepository.cpp
        backend/application/runtime/UserRecoveryBudget/UserRecoveryBudget.cpp
        backend/application/modules/accounts/infrastructure/InMemoryLoginRateLimiter/InMemoryLoginRateLimiter.cpp
        backend/application/modules/accounts/application/AuthService/AuthService.cpp
        backend/application/modules/contacts/application/SocialService/SocialService.cpp
        backend/application/modules/chat/application/ChatService/ChatService.cpp
        backend/application/modules/files/application/FileService/FileService.cpp
        backend/application/modules/ai/application/AiChatService/AiChatService.cpp
        backend/application/modules/ai/application/AiGenerationAudit/AiGenerationAudit.cpp
        backend/application/modules/ai/application/AiGenerationCompletion/AiGenerationCompletion.cpp
        backend/application/modules/ai/application/AiGenerationPreparation/AiGenerationPreparation.cpp
        backend/application/modules/assistant/application/AiTriggerPolicy/AiTriggerPolicy.cpp
        backend/application/modules/messaging/application/OutboxDispatcher/OutboxDispatcher.cpp
        backend/application/modules/chat/application/RealtimeRelay/RealtimeRelay.cpp
        backend/application/storage/files/LocalFileStorage/LocalFileStorage.cpp)
    target_include_directories(webserver_phase11 PUBLIC ${PROJECT_SOURCE_DIR})
    target_link_libraries(webserver_phase11 PUBLIC Threads::Threads
        webserver_sanitizers OpenSSL::Crypto webserver_ai webserver_application_support webserver_chat_workspace)

    if(WEBSERVER_ENABLE_POSTGRES)
        # 只接受用户已经安装好的 PostgreSQL。WEBSERVER_POSTGRES_ROOT 可以指向
        # 自定义依赖前缀；这里不会下载源码、运行包管理器或修改系统搜索路径。
        set(WEBSERVER_POSTGRES_ROOT "" CACHE PATH
            "User-approved PostgreSQL installation prefix")
        if(WEBSERVER_POSTGRES_ROOT)
            list(PREPEND CMAKE_PREFIX_PATH "${WEBSERVER_POSTGRES_ROOT}")
            set(PostgreSQL_ROOT "${WEBSERVER_POSTGRES_ROOT}")
        endif()
        find_package(PostgreSQL REQUIRED)
        target_sources(webserver_phase11 PRIVATE
            backend/application/storage/postgres/PostgresConnectionPool/PostgresConnectionPool.cpp
            backend/application/storage/postgres/PostgresStore/PostgresStore.cpp
            backend/application/storage/postgres/PostgresUnitOfWork/PostgresUnitOfWork.cpp
            backend/application/storage/postgres/PostgresAccountRepository/PostgresAccountRepository.cpp
            backend/application/storage/postgres/PostgresContactsRepository/PostgresContactsRepository.cpp
            backend/application/storage/postgres/PostgresConversationRepository/PostgresConversationRepository.cpp
            backend/application/storage/postgres/PostgresEvaluationRepository/PostgresEvaluationRepository.cpp
            backend/application/storage/postgres/PostgresFileRepository/PostgresFileRepository.cpp
            backend/application/storage/postgres/PostgresGenerationAuditRepository/PostgresGenerationAuditRepository.cpp
            backend/application/storage/postgres/PostgresKnowledgeRepository/PostgresKnowledgeRepository.cpp
            backend/application/storage/postgres/PostgresMessageWriteRepository/PostgresMessageWriteRepository.cpp
            backend/application/storage/postgres/PostgresModelRepository/PostgresModelRepository.cpp
            backend/application/storage/postgres/PostgresOutboxRepository/PostgresOutboxRepository.cpp
            backend/application/storage/postgres/PostgresTrainingRepository/PostgresTrainingRepository.cpp
            backend/application/storage/postgres/PostgresMessageRepository/PostgresMessageRepository.cpp
            backend/application/storage/postgres/PostgresWorkspaceRepository/PostgresWorkspaceRepository.cpp)
        target_link_libraries(webserver_phase11 PUBLIC PostgreSQL::PostgreSQL)
        target_compile_definitions(webserver_phase11 PUBLIC WEBSERVER_HAS_POSTGRES=1)

        # 本地运维入口：审核用户明确授权的样本并导出不可变 JSONL。它只读环境中的
        # 数据库连接串，不启动网络端口，也不会下载模型或依赖。
        add_executable(phase11-training-admin
            tools/ai/TrainingAdmin/TrainingAdmin.cpp)
        target_link_libraries(phase11-training-admin PRIVATE webserver_phase11)
    endif()

    if(WEBSERVER_ENABLE_SODIUM)
        set(WEBSERVER_SODIUM_ROOT "" CACHE PATH
            "User-approved libsodium installation prefix")
        find_path(WEBSERVER_SODIUM_INCLUDE_DIR sodium.h
            HINTS "${WEBSERVER_SODIUM_ROOT}"
            PATH_SUFFIXES include
            NO_DEFAULT_PATH)
        find_library(WEBSERVER_SODIUM_LIBRARY NAMES sodium libsodium
            HINTS "${WEBSERVER_SODIUM_ROOT}"
            PATH_SUFFIXES "lib/${CMAKE_LIBRARY_ARCHITECTURE}" lib lib64
            NO_DEFAULT_PATH)
        if(NOT WEBSERVER_SODIUM_INCLUDE_DIR OR NOT WEBSERVER_SODIUM_LIBRARY)
            message(FATAL_ERROR
                "WEBSERVER_ENABLE_SODIUM=ON requires an already installed libsodium. "
                "Choose its location first, then set WEBSERVER_SODIUM_ROOT. "
                "This project will not download or install it automatically.")
        endif()
        target_sources(webserver_phase11 PRIVATE
            backend/application/modules/accounts/infrastructure/SodiumCredentialCodec/SodiumCredentialCodec.cpp)
        target_include_directories(webserver_phase11 PUBLIC ${WEBSERVER_SODIUM_INCLUDE_DIR})
        target_link_libraries(webserver_phase11 PUBLIC ${WEBSERVER_SODIUM_LIBRARY})
        target_compile_definitions(webserver_phase11 PUBLIC WEBSERVER_HAS_SODIUM=1)
    endif()

    if(WEBSERVER_ENABLE_CURL_CLIENT)
        # libcurl 与数据库/密码库一样只从用户已批准的前缀查找。显式 Root 既避免
        # 误连系统旧版本，也不会修改全局 PATH 或 LD_LIBRARY_PATH。
        set(WEBSERVER_CURL_ROOT "" CACHE PATH
            "User-approved curl/libcurl installation prefix")
        if(WEBSERVER_CURL_ROOT)
            list(PREPEND CMAKE_PREFIX_PATH "${WEBSERVER_CURL_ROOT}")
            set(CURL_ROOT "${WEBSERVER_CURL_ROOT}")
        endif()
        find_package(CURL 8.0 REQUIRED)
        target_sources(webserver_ai PRIVATE
            backend/ai/inference/remote/OllamaStreamDecoder/OllamaStreamDecoder.cpp
            backend/ai/inference/remote/OllamaModelProvider/OllamaModelProvider.cpp)
        target_link_libraries(webserver_ai PUBLIC CURL::libcurl)
        target_link_libraries(webserver_telemetry PRIVATE CURL::libcurl)
        target_compile_definitions(webserver_telemetry PRIVATE NEBULA_HAS_OTLP_CURL=1)
        target_compile_definitions(webserver_ai PUBLIC WEBSERVER_HAS_CURL_CLIENT=1)
    endif()

    if(WEBSERVER_ENABLE_ONNX_GENAI)
        set(WEBSERVER_ONNX_RUNTIME_ROOT "" CACHE PATH
            "User-approved ONNX Runtime installation prefix")
        set(WEBSERVER_ONNX_GENAI_ROOT "" CACHE PATH
            "User-approved ONNX Runtime GenAI installation prefix")
        find_path(WEBSERVER_ONNX_RUNTIME_INCLUDE_DIR onnxruntime_c_api.h
            HINTS "${WEBSERVER_ONNX_RUNTIME_ROOT}"
            PATH_SUFFIXES include
            NO_DEFAULT_PATH)
        find_library(WEBSERVER_ONNX_RUNTIME_LIBRARY
            NAMES onnxruntime
            HINTS "${WEBSERVER_ONNX_RUNTIME_ROOT}"
            PATH_SUFFIXES lib lib64
            NO_DEFAULT_PATH)
        find_path(WEBSERVER_ONNX_GENAI_INCLUDE_DIR ort_genai.h
            HINTS "${WEBSERVER_ONNX_GENAI_ROOT}"
            PATH_SUFFIXES include
            NO_DEFAULT_PATH)
        find_library(WEBSERVER_ONNX_GENAI_LIBRARY
            NAMES onnxruntime-genai onnxruntime_genai
            HINTS "${WEBSERVER_ONNX_GENAI_ROOT}"
            PATH_SUFFIXES lib lib64
            NO_DEFAULT_PATH)
        if(NOT WEBSERVER_ONNX_RUNTIME_INCLUDE_DIR OR
           NOT WEBSERVER_ONNX_RUNTIME_LIBRARY OR
           NOT WEBSERVER_ONNX_GENAI_INCLUDE_DIR OR
           NOT WEBSERVER_ONNX_GENAI_LIBRARY)
            message(FATAL_ERROR
                "WEBSERVER_ENABLE_ONNX_GENAI=ON requires already installed ONNX Runtime and GenAI. "
                "Choose their locations first, then set WEBSERVER_ONNX_RUNTIME_ROOT and "
                "WEBSERVER_ONNX_GENAI_ROOT. "
                "This project will not download or install it automatically.")
        endif()
        if(EXISTS "${WEBSERVER_ONNX_RUNTIME_ROOT}/VERSION_NUMBER")
            file(STRINGS "${WEBSERVER_ONNX_RUNTIME_ROOT}/VERSION_NUMBER"
                WEBSERVER_ONNX_RUNTIME_VERSION LIMIT_COUNT 1)
            if(NOT WEBSERVER_ONNX_RUNTIME_VERSION STREQUAL "1.28.0")
                message(FATAL_ERROR
                    "Phase 11 ONNX provider is validated with ONNX Runtime 1.28.0; "
                    "found ${WEBSERVER_ONNX_RUNTIME_VERSION}.")
            endif()
        endif()
        target_sources(webserver_ai PRIVATE
            backend/ai/inference/inprocess/InProcessOnnxModelProvider/InProcessOnnxModelProvider.cpp)
        target_include_directories(webserver_ai PUBLIC
            ${WEBSERVER_ONNX_RUNTIME_INCLUDE_DIR}
            ${WEBSERVER_ONNX_GENAI_INCLUDE_DIR})
        set(onnx_runtime_link ${WEBSERVER_ONNX_RUNTIME_LIBRARY})
        if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
            # GenAI loads ORT via dlopen. Retain the approved runtime as a direct
            # ELF dependency so the loader and offline packaging both see it.
            set(onnx_runtime_link
                "-Wl,--push-state,--no-as-needed"
                ${WEBSERVER_ONNX_RUNTIME_LIBRARY}
                "-Wl,--pop-state")
        endif()
        target_link_libraries(webserver_ai PUBLIC
            ${WEBSERVER_ONNX_GENAI_LIBRARY}
            ${onnx_runtime_link}
            OpenSSL::Crypto)
        target_compile_definitions(webserver_ai PUBLIC WEBSERVER_HAS_ONNX_GENAI=1)

        # 候选版本登记、真实逐题生成、固定评分与人工激活入口。只有数据库和
        # ONNX Runtime 都已显式启用时才构建，不下载任何模型或依赖。
        if(WEBSERVER_ENABLE_POSTGRES)
            add_executable(phase11-model-admin
                tools/ai/ModelAdmin/ModelAdmin.cpp)
            target_link_libraries(phase11-model-admin PRIVATE webserver_phase11)
        endif()
    endif()
endif()

# ==============================================================================
# 核心业务静态库 webserver_core
# 架构设计分离：业务逻辑全部收敛进库，main.cpp只负责组装逻辑、启动服务
# 优势：单元测试、模糊测试、主程序可以复用同一套源码，避免代码重复；便于模块化拆分
# ==============================================================================
add_library(webserver_core)

target_sources(webserver_core PRIVATE
    # core：调度、Reactor、内存与基础设施
    backend/server/ObjectPool/ObjectPool.cpp
    backend/server/Route/Router.cpp
    backend/server/Buffer/Buffer.cpp
    backend/server/buffer_pool/BufferPoll.cpp
    backend/server/thread_pool/thread_pool.cpp
    backend/server/observability/logger/logger.cpp
    backend/server/SubReactor/SubReactor.cpp
    backend/server/Reactor/ReactorGroup.cpp
    backend/server/Runtime/ServerRuntime.cpp
    backend/server/timer/TimeWheel.cpp
    backend/server/SegmentPool/SegmentPool.cpp
    backend/server/CoroutineScheduler/CoroutineScheduler.cpp
    backend/server/CoroutineScheduler/AWaiter.cpp
)

target_sources(webserver_core PRIVATE
    # transport：协议无关出站队列与唯一 socket 写入口
    backend/server/transport/OutboundTask.cpp
    backend/server/transport/OutboundAdmission.cpp
    backend/server/transport/TransportWriter.cpp
    backend/server/transport/OutboundQueue.cpp
)

target_sources(webserver_core PRIVATE
    # http：协议、会话和响应体
    backend/server/http/http.cpp
    backend/server/http/HttpCodec/HttpCodec.cpp
    backend/server/http/HttpParser/HttpParser.cpp
    backend/server/http/HttpSession/HttpSession.cpp
    backend/server/http2/Http2Codec.cpp
    backend/server/http2/Http2Session.cpp
    backend/server/tls/TlsContext.cpp
    backend/server/tls/TlsTransport.cpp
    backend/server/tls/TlsSession.cpp
    backend/server/http/RequestContext/RequestContext.cpp
    backend/server/response/ChunkedBody.cpp
    backend/server/response/FileBody.cpp
    backend/server/response/StringBody.cpp
    backend/server/response/HeaderBody.cpp
    # sse：事件编码、长会话和跨 Reactor 订阅目录
    backend/server/sse/SseCodec.cpp
    backend/server/sse/SseReplayBuffer.cpp
    backend/server/sse/SseSession.cpp
    backend/server/sse/SseSessionManager.cpp
    backend/server/session/ProtocolSessionFactory.cpp
)

target_sources(webserver_core PRIVATE
    # websocket：握手、编解码、分发、会话、会话工厂与跨 Reactor 定位
    backend/server/websocket/WebSocketHandshake/WebSocketHandshake.cpp
    backend/server/websocket/WebSocketCodec/WebSocketCodec.cpp
    backend/server/websocket/WebSocketParser/WebSocketParser.cpp
    backend/server/websocket/WebSocketMessageAssembler/WebSocketMessageAssembler.cpp
    backend/server/websocket/WebSocketValidation/WebSocketValidation.cpp
    backend/server/websocket/WebSocketDelivery/WebSocketDeliveryTracker.cpp
    backend/server/websocket/WebSocketDelivery/WebSocketDeliveryService.cpp
    backend/server/websocket/WebSocketSession/WebSocketSession.cpp
    backend/server/websocket/WebSocketSessionManager/WebSocketSessionManager.cpp
    backend/server/websocket/WebSocketDispatcher/WebSocketDispatcher.cpp
)

# 设置头文件搜索路径：项目根目录对外暴露
# PUBLIC：链接这个库的可执行文件，也会继承该头文件路径
target_include_directories(webserver_core PUBLIC ${PROJECT_SOURCE_DIR})
target_include_directories(webserver_core PUBLIC ${NGHTTP2_INCLUDE_DIR})

# 链接依赖：系统线程库 + sanitizer编译选项接口库
target_link_libraries(webserver_core PUBLIC Threads::Threads webserver_sanitizers webserver_security ${NGHTTP2_LIBRARY} OpenSSL::SSL OpenSSL::Crypto)

if(WEBSERVER_ENABLE_PHASE11)
    # HTTP 适配层同时依赖协议核心与 Phase 11 业务核心，因此在两个底层库都定义后
    # 单独组装，避免让领域模型反向依赖 HttpRequest/Router。
    add_library(webserver_phase11_http
        backend/application/modules/accounts/transport/Phase11AuthHttp/Phase11AuthHttp.cpp
        backend/application/modules/chat/transport/Phase11SocialChatHttp/Phase11SocialChatHttp.cpp
        backend/application/modules/chat/transport/ChatWorkspaceHttp/ChatWorkspaceHttp.cpp
        backend/application/modules/chat/transport/DirectCallSignals/DirectCallSignals.cpp
        backend/application/modules/files/transport/Phase11FileHttp/Phase11FileHttp.cpp
        backend/application/modules/ai/transport/Phase11KnowledgeHttp/Phase11KnowledgeHttp.cpp
        backend/application/modules/ai/transport/Phase11TrainingHttp/Phase11TrainingHttp.cpp
        backend/application/modules/chat/transport/MessageJson/MessageJson.cpp
        backend/application/modules/chat/transport/Phase11Realtime/Phase11Realtime.cpp)
    target_include_directories(webserver_phase11_http PUBLIC ${PROJECT_SOURCE_DIR})
    target_link_libraries(webserver_phase11_http PUBLIC
        webserver_core webserver_phase11)
    add_library(webserver_private_http backend/ai/private/transport/PrivateGenerationHttp/PrivateGenerationHttp.cpp)
    target_include_directories(webserver_private_http PUBLIC ${PROJECT_SOURCE_DIR})
    target_link_libraries(webserver_private_http PUBLIC webserver_phase11_http webserver_ai)
    add_subdirectory(backend/application/modules)
endif()

# ==============================================================================
# 主程序可执行文件 webserver
# 服务入口，main.cpp，只负责初始化组件、启动Reactor
# ==============================================================================
add_library(function3_assets backend/application/modules/shared/transport/FrontendAssets/FrontendAssets.cpp)
target_link_libraries(function3_assets PUBLIC webserver_core)
add_library(webserver_runtime_config backend/application/config/RuntimeConfig/RuntimeConfig.cpp)
target_include_directories(webserver_runtime_config PUBLIC ${PROJECT_SOURCE_DIR})
target_link_libraries(webserver_runtime_config PUBLIC webserver_sanitizers)
add_executable(webserver main.cpp)
target_link_libraries(webserver PRIVATE webserver_runtime_config)
if(BUILD_TESTING)
    add_executable(function3_generation_metrics tests/function3/unit/generation_metrics.cpp)
    target_include_directories(function3_generation_metrics PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
    add_test(NAME function3_generation_metrics COMMAND function3_generation_metrics)
    add_executable(business_log_contract tests/observability/BusinessLogContract/BusinessLogContract.cpp)
    target_link_libraries(business_log_contract PRIVATE webserver_telemetry)
    add_test(NAME business_log_contract COMMAND business_log_contract)
    add_executable(function3_business_observability_contract tests/observability/BusinessOperationContract/BusinessOperationContract.cpp)
    target_link_libraries(function3_business_observability_contract PRIVATE webserver_telemetry webserver_core)
    add_test(NAME function3_business_observability_contract COMMAND function3_business_observability_contract)
    add_test(NAME function3_business_observability_disabled_contract COMMAND function3_business_observability_contract --disabled)
 add_executable(function3_runtime_config tests/function3/unit/runtime_config.cpp)
 target_link_libraries(function3_runtime_config PRIVATE webserver_runtime_config)
 add_test(NAME function3_runtime_config COMMAND function3_runtime_config)
 add_executable(function3_business_shutdown tests/function3/unit/business_shutdown.cpp)
 target_link_libraries(function3_business_shutdown PRIVATE webserver_runtime_config)
 add_test(NAME function3_business_shutdown COMMAND function3_business_shutdown)
endif()
# 链接核心业务库
target_link_libraries(webserver PRIVATE webserver_core function3_assets)
find_package(Python3 COMPONENTS Interpreter REQUIRED)
add_custom_target(project_build_stamp
    COMMAND ${Python3_EXECUTABLE} ${PROJECT_SOURCE_DIR}/scripts/project/build_stamp.py
            --header ${PROJECT_BINARY_DIR}/generated/ProjectBuild.h
    BYPRODUCTS ${PROJECT_BINARY_DIR}/generated/ProjectBuild.h
    COMMENT "Stamping public source fingerprint (no runtime secrets)")
add_dependencies(webserver project_build_stamp)
target_include_directories(webserver PRIVATE ${PROJECT_BINARY_DIR}/generated)
if(WEBSERVER_ENABLE_PHASE11)
    target_link_libraries(webserver PRIVATE webserver_phase11_http)
    target_link_libraries(webserver PRIVATE webserver_private_http)
    target_link_libraries(webserver PRIVATE function3_assets)
    if(WEBSERVER_ENABLE_POSTGRES)
        target_link_libraries(webserver PRIVATE function3_http)
    endif()

    # Web 可执行文件通常从 build 目录启动。每次构建都同步前端资源，避免二进制能启动，
    # 但相对路径找不到 CSS/JavaScript，最终退化成浏览器默认样式。
    add_custom_target(phase11_frontend_assets ALL
        COMMAND ${CMAKE_COMMAND}
                "-DSOURCE=${PROJECT_SOURCE_DIR}/frontend/phase11"
                "-DDESTINATION=${PROJECT_BINARY_DIR}/frontend/phase11"
                "-DRUN_DIRECTORY=${PROJECT_BINARY_DIR}"
                -P "${PROJECT_SOURCE_DIR}/scripts/project/sync_frontend.cmake"
        COMMENT "Syncing Phase 11 frontend assets"
        VERBATIM)
    add_dependencies(webserver phase11_frontend_assets)
endif()

# ==============================================================================
# 可选 gRPC 服务：官方 gRPC C++ 负责它自己的 HTTP/2、HPACK、stream 与 trailers。
# 现有 webserver_core 不链接 gRPC，避免把两套 HTTP/2 状态机耦合在一起。
# ==============================================================================
if(WEBSERVER_ENABLE_GRPC)
    # 与 gRPC 官方 C++ 示例一致，要求已安装的 CMake package，并使用 protoc
    # 与 grpc_cpp_plugin 在构建目录生成代码，不提交生成文件。
    set(protobuf_MODULE_COMPATIBLE TRUE)
    find_package(Protobuf CONFIG QUIET)
    if(NOT Protobuf_FOUND)
        find_package(Protobuf MODULE REQUIRED)
    endif()
    find_package(gRPC CONFIG REQUIRED)
    include("${PROJECT_SOURCE_DIR}/cmake/GrpcTlsCompatibility.cmake")
    webserver_require_compatible_grpc_tls()

    if(CMAKE_CROSSCOMPILING)
        find_program(WEBSERVER_PROTOC protoc REQUIRED)
        find_program(WEBSERVER_GRPC_CPP_PLUGIN grpc_cpp_plugin REQUIRED)
    else()
        set(WEBSERVER_PROTOC $<TARGET_FILE:protobuf::protoc>)
        set(WEBSERVER_GRPC_CPP_PLUGIN $<TARGET_FILE:gRPC::grpc_cpp_plugin>)
    endif()

    set(WEBSERVER_GRPC_PROTO
        "${PROJECT_SOURCE_DIR}/backend/server/grpc/proto/web_learning.proto")
    set(WEBSERVER_GRPC_GENERATED_DIR
        "${CMAKE_CURRENT_BINARY_DIR}/generated/grpc")
    file(MAKE_DIRECTORY "${WEBSERVER_GRPC_GENERATED_DIR}")

    set(WEBSERVER_GRPC_PROTO_SRCS
        "${WEBSERVER_GRPC_GENERATED_DIR}/web_learning.pb.cc")
    set(WEBSERVER_GRPC_PROTO_HDRS
        "${WEBSERVER_GRPC_GENERATED_DIR}/web_learning.pb.h")
    set(WEBSERVER_GRPC_SERVICE_SRCS
        "${WEBSERVER_GRPC_GENERATED_DIR}/web_learning.grpc.pb.cc")
    set(WEBSERVER_GRPC_SERVICE_HDRS
        "${WEBSERVER_GRPC_GENERATED_DIR}/web_learning.grpc.pb.h")

    add_custom_command(
        OUTPUT
            "${WEBSERVER_GRPC_PROTO_SRCS}"
            "${WEBSERVER_GRPC_PROTO_HDRS}"
            "${WEBSERVER_GRPC_SERVICE_SRCS}"
            "${WEBSERVER_GRPC_SERVICE_HDRS}"
        COMMAND ${WEBSERVER_PROTOC}
        ARGS
            --grpc_out "${WEBSERVER_GRPC_GENERATED_DIR}"
            --cpp_out "${WEBSERVER_GRPC_GENERATED_DIR}"
            -I "${PROJECT_SOURCE_DIR}/backend/server/grpc/proto"
            "--plugin=protoc-gen-grpc=${WEBSERVER_GRPC_CPP_PLUGIN}"
            "${WEBSERVER_GRPC_PROTO}"
        DEPENDS "${WEBSERVER_GRPC_PROTO}"
        COMMENT "Generating C++ and gRPC sources for web_learning.proto"
        VERBATIM)

    add_library(webserver_grpc
        backend/server/grpc/GrpcServer.cpp
        ${WEBSERVER_GRPC_PROTO_SRCS}
        ${WEBSERVER_GRPC_PROTO_HDRS}
        ${WEBSERVER_GRPC_SERVICE_SRCS}
        ${WEBSERVER_GRPC_SERVICE_HDRS})
    target_include_directories(webserver_grpc PUBLIC
        ${PROJECT_SOURCE_DIR}
        ${WEBSERVER_GRPC_GENERATED_DIR})
    target_link_libraries(webserver_grpc PUBLIC
        gRPC::grpc++
        protobuf::libprotobuf
        Threads::Threads
        webserver_security)
    target_link_libraries(webserver_grpc PRIVATE webserver_sanitizers)

    target_compile_definitions(webserver PRIVATE WEBSERVER_HAS_GRPC=1)
    target_link_libraries(webserver PRIVATE webserver_grpc)

    # 可独立部署/压测的 gRPC 进程。集成 webserver 仍保留，便于对比同进程资源竞争。
    add_executable(webserver-grpc backend/server/grpc/GrpcMain.cpp)
    target_link_libraries(webserver-grpc PRIVATE webserver_grpc)

    if(WEBSERVER_ENABLE_PHASE11 AND WEBSERVER_ENABLE_ONNX_GENAI)
        # 独立推理进程与聊天进程的客户端适配器共用同一份生成协议。模型仍只在
        # webserver-onnx-worker 内加载，聊天主进程链接此库不会创建 OgaModel。
        add_library(webserver_phase11_grpc_onnx
            backend/ai/inference/remote/GrpcOnnxModelProvider/GrpcOnnxModelProvider.cpp
            backend/ai/inference/remote/GrpcOnnxWorker/GrpcOnnxWorkerService.cpp)
        target_include_directories(webserver_phase11_grpc_onnx PUBLIC
            ${PROJECT_SOURCE_DIR}
            ${WEBSERVER_GRPC_GENERATED_DIR})
        target_link_libraries(webserver_phase11_grpc_onnx PUBLIC
            webserver_phase11
            webserver_grpc)
        target_link_libraries(webserver_phase11_grpc_onnx PRIVATE
            webserver_sanitizers)

        add_executable(webserver-onnx-worker
            backend/ai/inference/remote/GrpcOnnxWorker/GrpcOnnxWorkerMain.cpp)
        target_link_libraries(webserver-onnx-worker PRIVATE
            webserver_phase11_grpc_onnx)

        if(BUILD_TESTING)
            add_executable(nebula_onnx_worker_probe
                tests/function3/integration/OnnxWorkerProbe/OnnxWorkerProbe.cpp)
            target_link_libraries(nebula_onnx_worker_probe PRIVATE webserver_grpc)
        endif()

        target_compile_definitions(webserver PRIVATE
            WEBSERVER_HAS_PHASE11_GRPC_ONNX=1)
        target_link_libraries(webserver PRIVATE
            webserver_phase11_grpc_onnx)
    endif()

    if(WEBSERVER_BUILD_BENCHMARKS)
        add_executable(grpc_benchmark benchmarks/grpc_benchmark.cpp)
        target_link_libraries(grpc_benchmark PRIVATE webserver_grpc)
    endif()
endif()

# 构建完成后自动复制静态资源目录static到程序输出目录
# $<TARGET_FILE_DIR:webserver> 生成器表达式：自动获取webserver可执行文件所在目录
add_custom_command(
    TARGET webserver POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_directory
            ${PROJECT_SOURCE_DIR}/static
            $<TARGET_FILE_DIR:webserver>/static
    COMMENT "Copying static assets next to webserver"
)

# ==============================================================================
# 单元测试配置 BUILD_TESTING=ON 生效（cmake -DBUILD_TESTING=ON）
# 使用GoogleTest单元测试框架
# 策略：只寻找系统预装GTest，不自动下载源码编译，保证构建环境可控、支持离线编译
# ==============================================================================
if(BUILD_TESTING)
    if(WEBSERVER_ENABLE_PHASE11)
        # Include the shared HTTP codec first, without accidental umbrella dependencies.
        add_executable(phase11_business_http_codec_tests
            tests/phase11/unit/business_http_codec.cpp)
        target_link_libraries(phase11_business_http_codec_tests PRIVATE
            webserver_application_support)
        add_test(NAME phase11_business_http_codec_tests
            COMMAND phase11_business_http_codec_tests)
        add_executable(phase11_core_tests tests/phase11/unit/core.cpp)
        target_link_libraries(phase11_core_tests PRIVATE webserver_phase11)
        add_test(NAME phase11_core_tests COMMAND phase11_core_tests)
        add_executable(phase11_login_rate_limiter_tests tests/phase11/unit/login_rate_limiter.cpp)
        target_link_libraries(phase11_login_rate_limiter_tests PRIVATE webserver_phase11)
        add_test(NAME phase11_login_rate_limiter_tests COMMAND phase11_login_rate_limiter_tests)
        set_tests_properties(phase11_login_rate_limiter_tests PROPERTIES TIMEOUT 15)
        add_executable(function3_workspace_contract tests/function3/unit/workspace.cpp)
        target_link_libraries(function3_workspace_contract PRIVATE webserver_phase11)
        add_test(NAME function3_workspace_contract COMMAND function3_workspace_contract)
        add_executable(function3_commit_wakeup tests/function3/unit/commit_wakeup.cpp)
        target_include_directories(function3_commit_wakeup PRIVATE ${PROJECT_SOURCE_DIR})
        target_link_libraries(function3_commit_wakeup PRIVATE webserver_sanitizers)
        add_test(NAME function3_commit_wakeup COMMAND function3_commit_wakeup)
        add_executable(function3_chat_ack_trace tests/function3/unit/chat_ack_trace.cpp)
        target_include_directories(function3_chat_ack_trace PRIVATE ${PROJECT_SOURCE_DIR})
        target_link_libraries(function3_chat_ack_trace PRIVATE webserver_sanitizers Threads::Threads)
        add_test(NAME function3_chat_ack_trace_sampled
            COMMAND ${CMAKE_COMMAND} -E env WEB_CHAT_ACK_TRACE_LIMIT=8 $<TARGET_FILE:function3_chat_ack_trace> sampled)
        add_test(NAME function3_chat_ack_trace_disabled
            COMMAND ${CMAKE_COMMAND} -E env WEB_CHAT_ACK_TRACE_LIMIT=0 $<TARGET_FILE:function3_chat_ack_trace> disabled)
        add_executable(function3_realtime_relay tests/function3/unit/realtime_relay.cpp)
        target_link_libraries(function3_realtime_relay PRIVATE webserver_phase11)
        add_test(NAME function3_realtime_relay COMMAND function3_realtime_relay)
        add_executable(phase39_private_generation_tests tests/function3/unit/private_generation.cpp)
        target_link_libraries(phase39_private_generation_tests PRIVATE webserver_ai)
        add_test(NAME phase39_private_generation_tests COMMAND phase39_private_generation_tests)
        add_executable(phase11_chat_reliability_tests tests/phase11/unit/chat_reliability.cpp)
        target_link_libraries(phase11_chat_reliability_tests PRIVATE webserver_phase11)
        add_test(NAME phase11_chat_reliability_tests COMMAND phase11_chat_reliability_tests)

        add_executable(phase11_http_auth_tests tests/phase11/unit/http_auth.cpp)
        target_link_libraries(phase11_http_auth_tests PRIVATE
            webserver_phase11_http webserver_private_http)
        add_test(NAME phase11_http_auth_tests COMMAND phase11_http_auth_tests)
        set_tests_properties(phase11_http_auth_tests PROPERTIES TIMEOUT 30)

        add_executable(phase11_ai_chat_tests tests/phase11/unit/ai_chat.cpp)
        target_link_libraries(phase11_ai_chat_tests PRIVATE
            webserver_phase11_http)
        add_test(NAME phase11_ai_chat_tests COMMAND phase11_ai_chat_tests)
        set_tests_properties(phase11_ai_chat_tests PROPERTIES TIMEOUT 30)

        add_executable(phase11_ai_resilience_tests
            tests/phase11/unit/ai_resilience.cpp)
        target_link_libraries(phase11_ai_resilience_tests PRIVATE
            webserver_phase11)
        add_test(NAME phase11_ai_resilience_tests
            COMMAND phase11_ai_resilience_tests)
        set_tests_properties(phase11_ai_resilience_tests PROPERTIES TIMEOUT 30)

        add_executable(phase11_rag_tests tests/phase11/unit/rag.cpp)
        target_link_libraries(phase11_rag_tests PRIVATE webserver_phase11)
        add_test(NAME phase11_rag_tests COMMAND phase11_rag_tests)
        set_tests_properties(phase11_rag_tests PROPERTIES TIMEOUT 30)

        add_executable(phase11_training_tests tests/phase11/unit/training.cpp)
        target_link_libraries(phase11_training_tests PRIVATE webserver_phase11)
        add_test(NAME phase11_training_tests COMMAND phase11_training_tests)
        set_tests_properties(phase11_training_tests PROPERTIES TIMEOUT 30)

        # 文件正文在独立目录、元数据在 Repository。这个契约测试同时覆盖分片游标、
        # SHA-256 封存、附件权限、头像公开读取与伪装文件拒绝。
        add_executable(phase11_file_tests tests/phase11/unit/files.cpp)
        target_link_libraries(phase11_file_tests PRIVATE webserver_phase11)
        add_test(NAME phase11_file_tests COMMAND phase11_file_tests)
        set_tests_properties(phase11_file_tests PROPERTIES TIMEOUT 30)

        if(WEBSERVER_ENABLE_POSTGRES)
            add_executable(phase11_postgres_contract_tests
                tests/phase11/unit/postgres_contract.cpp)
            target_link_libraries(phase11_postgres_contract_tests PRIVATE
                webserver_phase11)
            add_test(NAME phase11_postgres_contract_tests
                COMMAND phase11_postgres_contract_tests)
            set_tests_properties(phase11_postgres_contract_tests PROPERTIES
                TIMEOUT 60 RUN_SERIAL TRUE)
        endif()

        if(WEBSERVER_ENABLE_SODIUM)
            add_executable(phase11_sodium_credentials_tests
                tests/phase11/unit/sodium_credentials.cpp)
            target_link_libraries(phase11_sodium_credentials_tests PRIVATE
                webserver_phase11)
            add_test(NAME phase11_sodium_credentials_tests
                COMMAND phase11_sodium_credentials_tests)
            set_tests_properties(phase11_sodium_credentials_tests PROPERTIES
                TIMEOUT 60)
        endif()

        if(WEBSERVER_ENABLE_CURL_CLIENT)
            add_executable(phase11_ollama_provider_tests
                tests/phase11/unit/ollama_provider.cpp)
            target_link_libraries(phase11_ollama_provider_tests PRIVATE
                webserver_phase11)
            add_test(NAME phase11_ollama_provider_tests
                COMMAND phase11_ollama_provider_tests)
            set_tests_properties(phase11_ollama_provider_tests PROPERTIES
                TIMEOUT 30)
        endif()

        add_executable(phase11_onnx_benchmark_contract tests/phase11/unit/onnx_benchmark.cpp)
        target_link_libraries(phase11_onnx_benchmark_contract PRIVATE webserver_phase11)
        add_test(NAME phase11_onnx_benchmark_contract COMMAND phase11_onnx_benchmark_contract)
        set_tests_properties(phase11_onnx_benchmark_contract PROPERTIES TIMEOUT 15)

        if(WEBSERVER_ENABLE_ONNX_GENAI)
            add_executable(phase11_onnx_provider_tests
                tests/phase11/unit/onnx_provider.cpp)
            target_link_libraries(phase11_onnx_provider_tests PRIVATE
                webserver_phase11)
            add_test(NAME phase11_onnx_provider_tests
                COMMAND phase11_onnx_provider_tests)
            set_tests_properties(phase11_onnx_provider_tests PROPERTIES
                TIMEOUT 60)

            # 真实模型体积较大且必须单独获得下载许可，因此 smoke 工具只参与编译，
            # 不自动注册进 CTest。模型准备好后由操作者显式传入根目录和相对目录。
            add_executable(phase11_onnx_model_smoke
                tests/phase11/smoke/onnx_model_smoke.cpp)
            target_link_libraries(phase11_onnx_model_smoke PRIVATE
                webserver_phase11)

            # Explicit offline synthetic benchmark only; never automatically runs models in CTest.
            add_executable(phase11_onnx_model_benchmark tests/phase11/smoke/onnx_model_benchmark.cpp)
            target_link_libraries(phase11_onnx_model_benchmark PRIVATE webserver_phase11)

            if(WEBSERVER_ENABLE_GRPC)
                add_executable(phase11_grpc_onnx_provider_tests
                    tests/phase11/unit/grpc_onnx_provider.cpp)
                target_link_libraries(phase11_grpc_onnx_provider_tests PRIVATE
                    webserver_phase11_grpc_onnx)
                add_test(NAME phase11_grpc_onnx_provider_tests
                    COMMAND phase11_grpc_onnx_provider_tests)
                set_tests_properties(phase11_grpc_onnx_provider_tests PROPERTIES
                    TIMEOUT 30)
            endif()
        endif()
    endif()

    add_executable(phase9_foundation_tests
        tests/phase9_foundation.cpp
        backend/server/sse/SseReplayBuffer.cpp)
    target_include_directories(phase9_foundation_tests PRIVATE ${PROJECT_SOURCE_DIR})
    target_link_libraries(phase9_foundation_tests PRIVATE webserver_security)
    add_test(NAME phase9_foundation_tests COMMAND phase9_foundation_tests)

    add_executable(grpc_message_codec_tests
        tests/grpc_message_codec.cpp
        backend/server/grpc/learn/GrpcMessageCodec.cpp)
    target_include_directories(grpc_message_codec_tests PRIVATE
        ${PROJECT_SOURCE_DIR}
        ${PROJECT_SOURCE_DIR}/backend/server/grpc/learn)
    add_test(NAME grpc_message_codec_tests COMMAND grpc_message_codec_tests)

    if(WEBSERVER_ENABLE_GRPC)
        add_executable(grpc_integration tests/grpc_integration.cpp)
        target_link_libraries(grpc_integration PRIVATE webserver_grpc)
        # Windows 的 gRPC 包通常是 DLL；把传递依赖复制到测试程序旁边，
        # 让 CTest 不依赖用户手工修改 PATH。该生成器表达式要求 CMake 3.21。
        if(WIN32 AND CMAKE_VERSION VERSION_GREATER_EQUAL "3.21")
            add_custom_command(TARGET grpc_integration POST_BUILD
                COMMAND ${CMAKE_COMMAND} -E copy_if_different
                        $<TARGET_RUNTIME_DLLS:grpc_integration>
                        $<TARGET_FILE_DIR:grpc_integration>
                COMMAND_EXPAND_LISTS)
        endif()
        add_test(NAME grpc_integration COMMAND grpc_integration)
        set_tests_properties(grpc_integration PROPERTIES TIMEOUT 30)
    endif()

    add_executable(http2_stream_coroutine_lifecycle
        tests/http2_stream_coroutine_lifecycle.cpp)
    target_include_directories(http2_stream_coroutine_lifecycle PRIVATE
        ${PROJECT_SOURCE_DIR})
    add_test(NAME http2_stream_coroutine_lifecycle
        COMMAND http2_stream_coroutine_lifecycle)

    add_executable(http2_codec_roundtrip
        tests/http2_codec_roundtrip.cpp backend/server/http2/Http2Codec.cpp)
    target_include_directories(http2_codec_roundtrip PRIVATE
        ${PROJECT_SOURCE_DIR} ${NGHTTP2_INCLUDE_DIR})
    target_link_libraries(http2_codec_roundtrip PRIVATE ${NGHTTP2_LIBRARY})
    add_test(NAME http2_codec_roundtrip COMMAND http2_codec_roundtrip)

    # 优先寻找CONFIG模式GTest（现代系统cmake包），找不到再使用旧版模块模式查找
    find_package(GTest CONFIG QUIET)
    if(NOT GTest_FOUND)
        find_package(GTest QUIET)
    endif()

    # 未找到GTest直接抛出致命错误，提示用户安装库或者关闭测试
    if(NOT GTest_FOUND)
        message(FATAL_ERROR
            "BUILD_TESTING=ON requires a system-installed GoogleTest. "
            "Install it, for example:\n"
            "  Debian/Ubuntu: sudo apt install libgtest-dev\n"
            "  CentOS/RHEL:   sudo dnf install gtest-devel\n"
            "Or configure with -DBUILD_TESTING=OFF. "
            "This project never downloads test dependencies.")
    endif()

    # 兼容不同系统GTest导出target名称差异：部分环境目标名为GTest::Main而非gtest_main
    if(NOT TARGET GTest::gtest_main)
        if(TARGET GTest::Main)
            add_library(GTest::gtest_main ALIAS GTest::Main)
        else()
            message(FATAL_ERROR "GoogleTest was found, but no gtest_main CMake target is available.")
        endif()
    endif()
    if(NOT TARGET GTest::gtest AND TARGET GTest::GTest)
        add_library(GTest::gtest ALIAS GTest::GTest)
    endif()

    # 单元测试可执行程序
    add_executable(
        webserver_unit_tests
        tests/unit_tests.cpp
        tests/transport_tests.cpp
        tests/coroutine_lifecycle_tests.cpp
    )
    # 部分发行版的 gtest_main 不会自动带上 gtest 本体，显式链接更稳妥。
    if(TARGET GTest::gtest)
        target_link_libraries(webserver_unit_tests PRIVATE webserver_core GTest::gtest GTest::gtest_main)
    else()
        target_link_libraries(webserver_unit_tests PRIVATE webserver_core GTest::gtest_main)
    endif()
    # 自动扫描所有TEST宏，注册测试用例，不需要手动add_test
    include(GoogleTest)
    # PRE_TEST：避免在构建阶段执行测试二进制做用例发现（全局线程等可能导致 POST_BUILD 失败）。
    if(CMAKE_VERSION VERSION_GREATER_EQUAL "3.18")
        gtest_discover_tests(webserver_unit_tests DISCOVERY_MODE PRE_TEST)
    else()
        gtest_discover_tests(webserver_unit_tests)
    endif()

    # ==========================================================================
    # 集成黑盒测试：Python脚本启动真实服务，发送网络请求测试完整链路
    # 限制：仅Linux平台启用，依赖Python3解释器
    # ==========================================================================
    find_package(Python3 COMPONENTS Interpreter QUIET)
    if(Python3_Interpreter_FOUND)
        add_test(
            NAME reliable_inbox_unit
            COMMAND ${Python3_EXECUTABLE}
                    ${PROJECT_SOURCE_DIR}/tests/python/reliable_websocket_consumer_test.py
        )
        add_test(
            NAME phase15_business_benchmark_tools
            COMMAND ${Python3_EXECUTABLE}
                    ${PROJECT_SOURCE_DIR}/tests/phase11/integration/business_benchmark_tools.py
        )
    endif()
    if(Python3_Interpreter_FOUND AND CMAKE_SYSTEM_NAME STREQUAL "Linux")
        find_program(OPENSSL_COMMAND openssl)
        if(OPENSSL_COMMAND)
            add_test(
                NAME tls_blackbox
                COMMAND ${Python3_EXECUTABLE}
                        ${PROJECT_SOURCE_DIR}/tests/integration/tls_blackbox.py
                        --server $<TARGET_FILE:webserver>
            )
            set_tests_properties(tls_blackbox PROPERTIES TIMEOUT 90 RUN_SERIAL TRUE)
        endif()
        add_test(
            NAME http_blackbox
            COMMAND ${Python3_EXECUTABLE}
                    ${PROJECT_SOURCE_DIR}/tests/integration/http_blackbox.py
                    --server $<TARGET_FILE:webserver>
        )
        add_test(
            NAME websocket_blackbox
            COMMAND ${Python3_EXECUTABLE}
                    ${PROJECT_SOURCE_DIR}/tests/integration/websocket_blackbox.py
                    --server $<TARGET_FILE:webserver>
        )
        add_test(
            NAME sse_blackbox
            COMMAND ${Python3_EXECUTABLE}
                    ${PROJECT_SOURCE_DIR}/tests/integration/sse_blackbox.py
                    --server $<TARGET_FILE:webserver>
        )
        add_test(
            NAME phase9_security_blackbox
            COMMAND ${Python3_EXECUTABLE}
                    ${PROJECT_SOURCE_DIR}/tests/integration/phase9_security_blackbox.py
                    --server $<TARGET_FILE:webserver>
        )
        add_test(
            NAME phase9_shutdown_blackbox
            COMMAND ${Python3_EXECUTABLE}
                    ${PROJECT_SOURCE_DIR}/tests/integration/phase9_shutdown_blackbox.py
                    --server $<TARGET_FILE:webserver>
        )
        add_test(
            NAME phase11_supervisor_recovery
            COMMAND ${Python3_EXECUTABLE}
                    ${PROJECT_SOURCE_DIR}/tests/phase11/integration/supervisor_recovery.py
                    --supervisor
                    ${PROJECT_SOURCE_DIR}/scripts/function3/runtime/webserver/supervisor.sh
        )
        # 设置测试超时时间90秒，防止测试卡死阻塞CI
        set_tests_properties(
            http_blackbox websocket_blackbox sse_blackbox
            phase9_security_blackbox phase9_shutdown_blackbox
            phase11_supervisor_recovery
            PROPERTIES TIMEOUT 90 RUN_SERIAL TRUE
        )
    else()
        message(STATUS "HTTP/WebSocket/SSE blackbox tests disabled (require Linux and Python 3)")
    endif()
endif()

# ==============================================================================
# libFuzzer 模糊测试目标：HTTP解析器压力测试，挖掘解析器漏洞
# 限制：仅Clang编译器支持libFuzzer，GCC不支持
# ==============================================================================
if(WEBSERVER_BUILD_FUZZER)
    # 校验编译器类型，非Clang直接报错
    if(NOT CMAKE_CXX_COMPILER_ID MATCHES "Clang")
        message(FATAL_ERROR "WEBSERVER_BUILD_FUZZER requires Clang with libFuzzer support.")
    endif()
    # 模糊测试程序
    add_executable(http_parser_fuzz tests/fuzz/http_parser_fuzz.cpp)
    target_link_libraries(http_parser_fuzz PRIVATE webserver_core)
    # 开启libFuzzer编译与链接标志
    target_compile_options(http_parser_fuzz PRIVATE -fsanitize=fuzzer)
    target_link_options(http_parser_fuzz PRIVATE -fsanitize=fuzzer)

    add_executable(websocket_parser_fuzz tests/fuzz/websocket_parser_fuzz.cpp)
    target_link_libraries(websocket_parser_fuzz PRIVATE webserver_core)
    target_compile_options(websocket_parser_fuzz PRIVATE -fsanitize=fuzzer)
    target_link_options(websocket_parser_fuzz PRIVATE -fsanitize=fuzzer)
endif()

# Root composition helpers retain the executable's existing feature definitions.
if(TARGET webserver_phase11_http)
    target_sources(webserver_phase11_http PRIVATE
        backend/application/modules/contacts/transport/ContactsHttp/ContactsHttp.cpp
        backend/application/modules/contacts/transport/UserDirectoryHttp/UserDirectoryHttp.cpp
        backend/application/modules/chat/transport/ConversationsHttp/ConversationsHttp.cpp
        backend/application/modules/chat/transport/MessageHistoryHttp/MessageHistoryHttp.cpp
        backend/application/modules/chat/transport/GroupGovernanceHttp/GroupGovernanceHttp.cpp
    )
endif()

# Application composition is independently linkable; the frozen transport core
# has no dependency on domain runtimes or optional model providers.
add_library(webserver_application_runtime
    backend/application/bootstrap/ApplicationRuntime/ApplicationRuntime.cpp
    backend/application/bootstrap/NetworkSetup/NetworkSetup.cpp
    backend/application/bootstrap/OperationalRuntime/OperationalRuntime.cpp
    backend/application/bootstrap/GrpcRuntime/GrpcRuntime.cpp
    backend/application/bootstrap/BusinessRuntime/BusinessRuntime.cpp
    backend/application/modules/learning/transport/LearningRoutes/LearningRoutes.cpp)
target_include_directories(webserver_application_runtime PUBLIC ${PROJECT_SOURCE_DIR} PRIVATE ${PROJECT_BINARY_DIR}/generated)
add_dependencies(webserver_application_runtime project_build_stamp)
target_link_libraries(webserver_application_runtime PUBLIC webserver_core webserver_runtime_config function3_assets webserver_telemetry)
if(WEBSERVER_ENABLE_PHASE11)
    target_link_libraries(webserver_application_runtime PUBLIC webserver_phase11_http webserver_private_http)
endif()
if(WEBSERVER_ENABLE_PHASE11 AND WEBSERVER_ENABLE_POSTGRES AND WEBSERVER_ENABLE_SODIUM)
    target_sources(webserver_application_runtime PRIVATE
        backend/application/bootstrap/StorageRuntime/StorageRuntime.cpp
        backend/application/modules/accounts/bootstrap/IdentityRuntime/IdentityRuntime.cpp
        backend/application/modules/contacts/bootstrap/ContactsRuntime/ContactsRuntime.cpp
        backend/application/modules/chat/bootstrap/ChatRuntime/ChatRuntime.cpp
        backend/application/modules/files/bootstrap/FileRuntime/FileRuntime.cpp
        backend/application/modules/chat/bootstrap/RealtimeRuntime/RealtimeRuntime.cpp
        backend/ai/rag/KnowledgeRuntime/KnowledgeRuntime.cpp
        backend/ai/bootstrap/AiRuntime/AiRuntime.cpp
        backend/ai/bootstrap/ModelProviderAssembly/ModelProviderAssembly.cpp
        backend/application/observability/metrics/BusinessMetricsFormatter.cpp)
    target_link_libraries(webserver_application_runtime PUBLIC function3_http)
endif()
if(WEBSERVER_ENABLE_GRPC)
    target_compile_definitions(webserver_application_runtime PRIVATE WEBSERVER_HAS_GRPC=1)
    target_link_libraries(webserver_application_runtime PUBLIC webserver_grpc)
    if(TARGET webserver_phase11_grpc_onnx)
        target_compile_definitions(webserver_application_runtime PRIVATE WEBSERVER_HAS_PHASE11_GRPC_ONNX=1)
        target_link_libraries(webserver_application_runtime PUBLIC webserver_phase11_grpc_onnx)
    endif()
endif()
target_link_libraries(webserver PRIVATE webserver_application_runtime)
