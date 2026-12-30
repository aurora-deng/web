cmake_minimum_required(VERSION 3.20)
project(nebula_companion LANGUAGES CXX)
if(NOT WIN32)
    message(FATAL_ERROR "This companion uses Windows Schannel, SQLite and DPAPI. Build the server from the repository root on Linux.")
endif()
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
include(CTest)
find_package(Threads REQUIRED)
set(NEBULA_BOOST_ROOT "" CACHE PATH "Explicitly approved Boost 1.92.0 headers; no downloads")
find_path(NEBULA_BOOST_INCLUDE boost/beast.hpp HINTS "${NEBULA_BOOST_ROOT}" NO_DEFAULT_PATH)
if(NOT NEBULA_BOOST_INCLUDE)
    message(FATAL_ERROR "Point NEBULA_BOOST_ROOT to the approved Boost headers. CMake never downloads dependencies.")
endif()
add_library(companion_json companion/JsonRuntime/JsonRuntime.cpp)
target_include_directories(companion_json PUBLIC "${NEBULA_BOOST_INCLUDE}" "${CMAKE_CURRENT_SOURCE_DIR}/..")
target_compile_definitions(companion_json PUBLIC WIN32_LEAN_AND_MEAN NOMINMAX _WIN32_WINNT=0x0A00 BOOST_ASIO_NO_DEPRECATED)
target_link_libraries(companion_json PUBLIC Threads::Threads ws2_32 mswsock)
add_library(companion_storage storage/SqliteStore/SqliteStore.cpp storage/WindowsProtection/WindowsProtection.cpp
    storage/StorageDefaults/StorageDefaults.cpp storage/StoragePointer/StoragePointer.cpp)
target_link_libraries(companion_storage PUBLIC companion_json crypt32 bcrypt advapi32 shell32 ole32 uuid)
add_library(companion_private_data assistant/LocalKnowledge/LocalKnowledge.cpp assistant/PrivateHistory/PrivateHistory.cpp)
target_sources(companion_private_data PRIVATE assistant/DocumentImport/DocumentImport.cpp)
target_sources(companion_private_data PRIVATE assistant/ActionService/ActionService.cpp assistant/LocalSkills/LocalSkills.cpp)
target_link_libraries(companion_private_data PUBLIC companion_storage)
add_library(companion_tls companion/SChannelStream/SChannelStream.cpp)
target_sources(companion_tls PRIVATE companion/BoundedPool/BoundedPool.cpp)
target_link_libraries(companion_tls PUBLIC companion_storage secur32)
add_library(companion_upstream companion/UpstreamTransport/UpstreamTransport.cpp)
target_sources(companion_upstream PRIVATE companion/HttpConnectionPool/HttpConnectionPool.cpp)
target_link_libraries(companion_upstream PUBLIC companion_tls)
add_library(companion_proxy companion/ProxyServer/ProxyServer.cpp companion/LoopbackPolicy/LoopbackPolicy.cpp companion/EmbeddedBrowser/BrowserPolicy.cpp)
target_link_libraries(companion_proxy PUBLIC companion_upstream)
add_library(companion_assistant assistant/LocalAssistantService/LocalAssistantService.cpp storage/CredentialVault/CredentialVault.cpp)
target_sources(companion_assistant PRIVATE assistant/BrowserAiSites/BrowserAiSites.cpp)
target_sources(companion_assistant PRIVATE assistant/DesktopAi/DesktopAi.cpp assistant/StudyOcr/StudyOcr.cpp
    companion/ProcessRunner/ProcessRunner.cpp companion/McpRuntime/McpRegistry.cpp companion/McpRuntime/McpService.cpp)
target_sources(companion_assistant PRIVATE assistant/PrivateMigration/PrivateMigration.cpp)
target_sources(companion_assistant PRIVATE assistant/PreferenceInference/PreferenceInference.cpp)
target_sources(companion_assistant PRIVATE assistant/PersonalSpeech/PersonalSpeech.cpp assistant/WindowsCloudSpeech/WindowsCloudSpeech.cpp assistant/WindowsDictation/WindowsDictation.cpp
    ../backend/ai/speech/application/SpeechText/SpeechText.cpp
    ../backend/ai/speech/application/WaveCodec/WaveCodec.cpp
    ../backend/ai/speech/application/SpeechWire/SpeechWire.cpp
    ../backend/ai/speech/application/CloudSpeechPolicy/CloudSpeechPolicy.cpp)
target_link_libraries(companion_assistant PRIVATE winhttp shell32 ole32 sapi)
target_link_libraries(companion_assistant PUBLIC companion_proxy companion_private_data)
enable_language(RC)
add_executable(nebula_companion companion/CompanionMain/CompanionMain.cpp
    companion/ClientOptions/ClientOptions.cpp companion/ClientRuntime/ClientRuntime.cpp
    companion/SingleInstance/SingleInstance.cpp companion/DesktopShell/DesktopShell.cpp
    companion/TrayShell/TrayShell.cpp companion/ClientVersion/CompanionVersion.rc)
target_link_libraries(nebula_companion PRIVATE companion_assistant user32 uuid)
target_include_directories(nebula_companion PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/companion/ClientVersion")
set_property(TARGET nebula_companion APPEND PROPERTY LINK_DEPENDS
    "${CMAKE_CURRENT_SOURCE_DIR}/companion/ClientVersion/Companion.manifest")
set(NEBULA_WEBVIEW2_ROOT "" CACHE PATH "Approved WebView2 SDK; never downloaded by CMake")
if(NEBULA_WEBVIEW2_ROOT)
    if(NOT EXISTS "${NEBULA_WEBVIEW2_ROOT}/build/native/include/WebView2.h" OR
       NOT EXISTS "${NEBULA_WEBVIEW2_ROOT}/build/native/x64/WebView2Loader.dll")
        message(FATAL_ERROR "Approved WebView2 SDK headers and x64 Loader required")
    endif()
    target_compile_definitions(nebula_companion PRIVATE NEBULA_HAS_WEBVIEW2=1)
    target_sources(nebula_companion PRIVATE companion/EmbeddedBrowser/EmbeddedBrowserHost.cpp)
    target_include_directories(nebula_companion PRIVATE "${NEBULA_WEBVIEW2_ROOT}/build/native/include")
    add_custom_command(TARGET nebula_companion POST_BUILD COMMAND ${CMAKE_COMMAND} -E copy_if_different
        "${NEBULA_WEBVIEW2_ROOT}/build/native/x64/WebView2Loader.dll" "$<TARGET_FILE_DIR:nebula_companion>"
        COMMAND ${CMAKE_COMMAND} -E copy_if_different "${NEBULA_WEBVIEW2_ROOT}/LICENSE.txt"
        "$<TARGET_FILE_DIR:nebula_companion>/WebView2-LICENSE.txt" VERBATIM)
    add_custom_command(TARGET nebula_companion POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E make_directory "$<TARGET_FILE_DIR:nebula_companion>/browser-runtime"
        COMMAND ${CMAKE_COMMAND} -E copy_if_different "${CMAKE_CURRENT_SOURCE_DIR}/../frontend/phase11/jobs/BossAdapter.js"
        "$<TARGET_FILE_DIR:nebula_companion>/browser-runtime/BossAdapter.js" VERBATIM)
endif()
set_property(TARGET nebula_companion APPEND PROPERTY LINK_DEPENDS
    "${CMAKE_CURRENT_SOURCE_DIR}/yantu/runtime/ocr_attachment.ps1"
    "${CMAKE_CURRENT_SOURCE_DIR}/companion/McpRuntime/mcp_client.py"
    "${CMAKE_CURRENT_SOURCE_DIR}/companion/McpRuntime/builtin_server.py"
    "${CMAKE_CURRENT_SOURCE_DIR}/companion/McpRuntime/browser_inspect.cjs"
    "${CMAKE_CURRENT_SOURCE_DIR}/companion/McpRuntime/approved_documents.py"
    "${CMAKE_CURRENT_SOURCE_DIR}/companion/McpRuntime/office_documents.py"
    "${CMAKE_CURRENT_SOURCE_DIR}/../tools/matlab/worksheet.py"
    "${CMAKE_CURRENT_SOURCE_DIR}/../tools/crawler/safe_fetch.py")
add_custom_command(TARGET nebula_companion POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_if_different
        "${CMAKE_CURRENT_SOURCE_DIR}/yantu/runtime/ocr_attachment.ps1"
        "$<TARGET_FILE_DIR:nebula_companion>/ocr_attachment.ps1"
    COMMAND ${CMAKE_COMMAND} -E make_directory "$<TARGET_FILE_DIR:nebula_companion>/mcp-runtime"
    COMMAND ${CMAKE_COMMAND} -E copy_if_different
        "${CMAKE_CURRENT_SOURCE_DIR}/companion/McpRuntime/mcp_client.py"
        "${CMAKE_CURRENT_SOURCE_DIR}/companion/McpRuntime/builtin_server.py"
        "${CMAKE_CURRENT_SOURCE_DIR}/companion/McpRuntime/browser_inspect.cjs"
        "${CMAKE_CURRENT_SOURCE_DIR}/companion/McpRuntime/approved_documents.py"
        "${CMAKE_CURRENT_SOURCE_DIR}/companion/McpRuntime/office_documents.py"
        "${CMAKE_CURRENT_SOURCE_DIR}/../tools/matlab/worksheet.py"
        "${CMAKE_CURRENT_SOURCE_DIR}/../tools/crawler/safe_fetch.py"
        "$<TARGET_FILE_DIR:nebula_companion>/mcp-runtime"
    VERBATIM)
if(MINGW)
    target_link_options(nebula_companion PRIVATE -municode)
endif()
add_executable(companion_tls_probe ../tests/client/tls_probe.cpp)
# The probe exercises the verified connection pool as well as the raw
# Schannel stream.  Link the pool-owning target so its implementation is
# present instead of relying on transitive archive ordering.
target_link_libraries(companion_tls_probe PRIVATE companion_upstream)
add_executable(companion_http_pool_probe ../tests/client/http_pool_probe.cpp)
target_link_libraries(companion_http_pool_probe PRIVATE companion_upstream)
add_executable(companion_http_pool_cancellation_probe ../tests/client/http_pool_cancellation_probe.cpp)
target_link_libraries(companion_http_pool_cancellation_probe PRIVATE companion_upstream)
if(BUILD_TESTING)
    add_executable(companion_browser_policy_contract ../tests/client/browser_policy_contract.cpp companion/EmbeddedBrowser/BrowserPolicy.cpp)
    target_include_directories(companion_browser_policy_contract PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/..")
    add_test(NAME companion_browser_policy_contract COMMAND companion_browser_policy_contract)
    add_executable(companion_speech_contract ../tests/function3/unit/speech_policy.cpp)
    target_link_libraries(companion_speech_contract PRIVATE companion_assistant)
    add_test(NAME companion_speech_contract COMMAND companion_speech_contract)
    add_executable(companion_action_contract ../tests/client/action_contract.cpp)
    target_link_libraries(companion_action_contract PRIVATE companion_private_data)
    add_test(NAME companion_action_contract COMMAND companion_action_contract)
    add_executable(companion_loopback_policy_contract ../tests/client/loopback_policy_contract.cpp)
    target_link_libraries(companion_loopback_policy_contract PRIVATE companion_proxy)
    add_test(NAME companion_loopback_policy_contract COMMAND companion_loopback_policy_contract)
    add_executable(companion_storage_contract ../tests/client/storage_contract.cpp)
    target_link_libraries(companion_storage_contract PRIVATE companion_storage)
    add_test(NAME companion_storage_contract COMMAND companion_storage_contract)
    add_executable(companion_storage_pointer_contract ../tests/client/storage_pointer_contract.cpp)
    target_link_libraries(companion_storage_pointer_contract PRIVATE companion_storage)
    add_test(NAME companion_storage_pointer_contract COMMAND companion_storage_pointer_contract)
    add_executable(companion_storage_view_contract ../tests/client/storage_view_contract.cpp)
    target_link_libraries(companion_storage_view_contract PRIVATE companion_assistant)
    add_test(NAME companion_storage_view_contract COMMAND companion_storage_view_contract)
    add_executable(companion_redaction_contract ../tests/client/redaction_contract.cpp)
    target_include_directories(companion_redaction_contract PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/..")
    add_test(NAME companion_redaction_contract COMMAND companion_redaction_contract)
    add_executable(companion_private_data_contract ../tests/client/private_data_contract.cpp)
    target_link_libraries(companion_private_data_contract PRIVATE companion_private_data)
    add_test(NAME companion_private_data_contract COMMAND companion_private_data_contract)
    find_package(Python3 COMPONENTS Interpreter QUIET)
    if(Python3_Interpreter_FOUND)
        add_executable(companion_mcp_governance_contract ../tests/client/mcp_governance_contract.cpp)
        target_link_libraries(companion_mcp_governance_contract PRIVATE companion_assistant)
        add_dependencies(companion_mcp_governance_contract nebula_companion)
        if(MINGW)
            target_link_options(companion_mcp_governance_contract PRIVATE -municode)
        endif()
        add_test(NAME companion_mcp_governance_contract COMMAND companion_mcp_governance_contract "${Python3_EXECUTABLE}")
        set_tests_properties(companion_mcp_governance_contract PROPERTIES WORKING_DIRECTORY "$<TARGET_FILE_DIR:nebula_companion>")
    else()
        message(STATUS "Existing Python not found: native MCP governance fixture is not registered; no installation attempted")
    endif()
    if(NEBULA_WEBVIEW2_ROOT AND Python3_Interpreter_FOUND)
        add_executable(companion_embedded_browser_contract ../tests/client/embedded_browser_native.cpp companion/EmbeddedBrowser/EmbeddedBrowserHost.cpp companion/EmbeddedBrowser/BrowserPolicy.cpp)
        target_include_directories(companion_embedded_browser_contract PRIVATE "${NEBULA_WEBVIEW2_ROOT}/build/native/include")
        target_link_libraries(companion_embedded_browser_contract PRIVATE companion_storage user32 uuid)
        if(MINGW)
            target_link_options(companion_embedded_browser_contract PRIVATE -municode)
        endif()
        add_test(NAME companion_embedded_browser_contract COMMAND "${Python3_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/../tests/client/embedded_browser_native.py"
            --binary "$<TARGET_FILE:companion_embedded_browser_contract>" --loader "${NEBULA_WEBVIEW2_ROOT}/build/native/x64/WebView2Loader.dll")
    endif()
endif()
