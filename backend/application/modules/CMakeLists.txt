# 新模块独立编译，业务实现只依赖自己的领域与端口，不链接协议核心或驱动库。
add_library(function3_tree
    tree/application/TreeService/TreeService.cpp
    tree/application/TreeTrainingService/TreeTrainingService.cpp)
target_include_directories(function3_tree PUBLIC "${PROJECT_SOURCE_DIR}")
target_link_libraries(function3_tree PUBLIC Threads::Threads webserver_sanitizers webserver_telemetry)
add_library(function3_activities activities/application/ActivityService/ActivityService.cpp)
add_library(function3_private_archive assistant/application/PrivateArchiveService/PrivateArchiveService.cpp)
target_sources(function3_private_archive PRIVATE assistant/application/PrivateModelDirectory/PrivateModelDirectory.cpp)
target_include_directories(function3_private_archive PUBLIC "${PROJECT_SOURCE_DIR}")
target_link_libraries(function3_private_archive PUBLIC OpenSSL::Crypto webserver_sanitizers)
target_include_directories(function3_activities PUBLIC "${PROJECT_SOURCE_DIR}")
target_link_libraries(function3_activities PUBLIC Threads::Threads webserver_sanitizers)

add_library(function3_tree_memory
    tree/infrastructure/InMemoryTreeRepository/InMemoryTreeRepository.cpp)
target_link_libraries(function3_tree_memory PUBLIC function3_tree)

add_library(function3_ranking ranking/application/RankingService/RankingService.cpp)
target_link_libraries(function3_ranking PUBLIC function3_tree)
add_library(function3_announcement announcement/application/AnnouncementService/AnnouncementService.cpp)
target_link_libraries(function3_announcement PUBLIC function3_ranking)
add_library(function3_admin admin/application/AdminService/AdminService.cpp admin/application/ModelAdminService/ModelAdminService.cpp)
target_link_libraries(function3_admin PUBLIC function3_tree)
add_library(function3_moderation moderation/application/ModerationService/ModerationService.cpp)
target_link_libraries(function3_moderation PUBLIC function3_tree)
add_library(function3_media tree/application/TreeMediaService/TreeMediaService.cpp)
target_link_libraries(function3_media PUBLIC function3_tree webserver_phase11)
add_library(function3_messaging messaging/application/MessagingService/MessagingService.cpp)
target_link_libraries(function3_messaging PUBLIC function3_tree)
add_library(function3_speech ${PROJECT_SOURCE_DIR}/backend/ai/speech/application/SpeechService/SpeechService.cpp)
add_library(nebula_speech_core
    ${PROJECT_SOURCE_DIR}/backend/ai/speech/application/SpeechText/SpeechText.cpp
    ${PROJECT_SOURCE_DIR}/backend/ai/speech/application/WaveCodec/WaveCodec.cpp
    ${PROJECT_SOURCE_DIR}/backend/ai/speech/application/SpeechWire/SpeechWire.cpp
    ${PROJECT_SOURCE_DIR}/backend/ai/speech/application/CloudSpeechPolicy/CloudSpeechPolicy.cpp)
target_include_directories(nebula_speech_core PUBLIC "${PROJECT_SOURCE_DIR}")
target_link_libraries(nebula_speech_core PUBLIC Threads::Threads webserver_sanitizers)
target_link_libraries(function3_speech PUBLIC function3_tree nebula_speech_core)
if(BUILD_TESTING)
    add_executable(function3_speech_policy ${PROJECT_SOURCE_DIR}/tests/function3/unit/speech_policy.cpp)
    target_link_libraries(function3_speech_policy PRIVATE nebula_speech_core)
    add_test(NAME function3_speech_policy COMMAND function3_speech_policy)
    if(UNIX)
        add_executable(function3_speech_credentials
            ${PROJECT_SOURCE_DIR}/tests/function3/unit/speech_credentials.cpp
            ${PROJECT_SOURCE_DIR}/backend/ai/speech/infrastructure/SpeechCredentialStore/SpeechCredentialStore.cpp)
        target_include_directories(function3_speech_credentials PRIVATE "${PROJECT_SOURCE_DIR}")
        target_link_libraries(function3_speech_credentials PRIVATE webserver_sanitizers)
        add_test(NAME function3_speech_credentials COMMAND function3_speech_credentials)
        set_tests_properties(function3_speech_credentials PROPERTIES TIMEOUT 10)
    endif()
endif()

if(WEBSERVER_ENABLE_POSTGRES)
    add_library(function3_cache cache/infrastructure/RedisReadCache/RedisReadCache.cpp)
    target_include_directories(function3_cache PUBLIC "${PROJECT_SOURCE_DIR}")
    target_link_libraries(function3_cache PUBLIC Threads::Threads webserver_sanitizers)
    # 每个基础设施与 HTTP 模块单独编译；聚合 target 只供装配根/集成测试使用。
    add_library(function3_shared_driver
        shared/infrastructure/SqlContext/SqlContext.cpp
        shared/infrastructure/Phase11Bridge/Phase11Bridge.cpp
        shared/infrastructure/ProcessRunner/ProcessRunner.cpp)
    target_link_libraries(function3_shared_driver PUBLIC function3_tree webserver_phase11 OpenSSL::Crypto)
    add_library(function3_activity_views activities/infrastructure/ActivityPostgresViews/ActivityPostgresViews.cpp)
    add_library(function3_private_archive_driver assistant/infrastructure/LegacyArchivePostgres/LegacyArchivePostgres.cpp)
    target_sources(function3_private_archive_driver PRIVATE assistant/infrastructure/AssistantModelsPostgres/AssistantModelsPostgres.cpp)
    target_link_libraries(function3_private_archive_driver PUBLIC function3_private_archive function3_shared_driver function3_messaging_driver)
    add_library(function3_private_archive_http assistant/transport/PrivateArchiveHttp/PrivateArchiveHttp.cpp)
    target_sources(function3_private_archive_http PRIVATE assistant/transport/AssistantModelsHttp/AssistantModelsHttp.cpp)
    target_link_libraries(function3_private_archive_http PUBLIC function3_private_archive_driver webserver_phase11_http)
    target_link_libraries(function3_activity_views PUBLIC function3_activities function3_shared_driver)
    add_library(function3_tree_driver
        tree/infrastructure/FfmpegMediaProcessor/FfmpegMediaProcessor.cpp
        tree/infrastructure/TreeMediaPostgresRepository/TreeMediaPostgresRepository.cpp
        tree/infrastructure/TreePostgresRepository/TreePostgresRepository.cpp
        tree/infrastructure/TreeRankingSource/TreeRankingSource.cpp
        tree/infrastructure/TreeTrainingPostgres/TreeTrainingPostgres.cpp)
    target_link_libraries(function3_tree_driver PUBLIC function3_shared_driver function3_media)
    add_library(function3_rank_driver
        ranking/infrastructure/RankingPostgresRepository/RankingPostgresRepository.cpp
        ranking/infrastructure/HotTopicPostgres/HotTopicPostgres.cpp)
    target_link_libraries(function3_rank_driver PUBLIC function3_shared_driver function3_ranking)
    add_library(function3_announcement_driver announcement/infrastructure/AnnouncementPostgresRepository/AnnouncementPostgresRepository.cpp)
    target_link_libraries(function3_announcement_driver PUBLIC function3_shared_driver function3_announcement)
    add_library(function3_admin_driver
        admin/infrastructure/AdminPostgresRepository/AdminPostgresRepository.cpp
        admin/infrastructure/Phase11ModelAdministration/Phase11ModelAdministration.cpp)
    target_link_libraries(function3_admin_driver PUBLIC function3_shared_driver function3_admin)
    add_library(function3_moderation_driver moderation/infrastructure/ReportPostgresRepository/ReportPostgresRepository.cpp)
    target_link_libraries(function3_moderation_driver PUBLIC function3_shared_driver function3_moderation)
    add_library(function3_messaging_driver
        messaging/infrastructure/ChatOutboxWriter/ChatOutboxWriter.cpp
        messaging/infrastructure/PostgresEventPipeline/PostgresEventPipeline.cpp
        messaging/infrastructure/PostgresEventWriter/PostgresEventWriter.cpp)
    target_link_libraries(function3_messaging_driver PUBLIC function3_shared_driver function3_messaging)
    add_library(function3_speech_driver
        ${PROJECT_SOURCE_DIR}/backend/ai/speech/infrastructure/SpeechPostgresTasks/SpeechPostgresTasks.cpp
        ${PROJECT_SOURCE_DIR}/backend/ai/speech/infrastructure/SpeechProcessRenderer/SpeechProcessRenderer.cpp
        ${PROJECT_SOURCE_DIR}/backend/ai/speech/infrastructure/SpeechRuntime/SpeechRuntime.cpp)
    target_link_libraries(function3_speech_driver PUBLIC function3_shared_driver function3_speech)
    if(WEBSERVER_ENABLE_CURL_CLIENT)
        find_package(Protobuf CONFIG QUIET)
        if(TARGET protobuf::libprotobuf)
            target_sources(function3_speech_driver PRIVATE
                ${PROJECT_SOURCE_DIR}/backend/ai/speech/infrastructure/CurlCloudSpeech/CurlCloudSpeech.cpp
                ${PROJECT_SOURCE_DIR}/backend/ai/speech/infrastructure/SiteSpeechRenderer/SiteSpeechRenderer.cpp
                ${PROJECT_SOURCE_DIR}/backend/ai/speech/infrastructure/SpeechCredentialStore/SpeechCredentialStore.cpp)
            target_link_libraries(function3_speech_driver PRIVATE CURL::libcurl protobuf::libprotobuf)
            target_compile_definitions(function3_speech_driver PRIVATE NEBULA_HAS_CLOUD_SPEECH=1)
        else()
            message(STATUS "Cloud speech disabled: existing Protobuf package not found; local TTS remains available. No downloads.")
        endif()
    endif()
    add_library(function3_postgres INTERFACE)
    target_link_libraries(function3_postgres INTERFACE function3_tree_driver function3_rank_driver
        function3_announcement_driver function3_admin_driver function3_moderation_driver
        function3_messaging_driver function3_speech_driver function3_activity_views)
    add_executable(function3-site-admin "${PROJECT_SOURCE_DIR}/tools/function3/SiteAdmin/SiteAdmin.cpp")
    target_link_libraries(function3-site-admin PRIVATE function3_postgres)
    add_library(function3_tree_http tree/transport/TreeHttp/TreeHttp.cpp tree/transport/TreeMediaHttp/TreeMediaHttp.cpp
        tree/transport/TreeTrainingHttp/TreeTrainingHttp.cpp)
    target_link_libraries(function3_tree_http PUBLIC function3_tree function3_media function3_moderation webserver_phase11_http)
    add_library(function3_activity_json activities/transport/ActivityJson/ActivityJson.cpp)
    target_link_libraries(function3_activity_json PUBLIC webserver_phase11_http)
    add_library(function3_activity_http activities/transport/ActivityHttp/ActivityHttp.cpp)
    target_link_libraries(function3_activity_http PUBLIC function3_activities function3_activity_json webserver_phase11_http)
    target_link_libraries(function3_tree_http PUBLIC function3_activity_json)
    add_library(function3_speech_http ${PROJECT_SOURCE_DIR}/backend/ai/speech/transport/SpeechHttp/SpeechHttp.cpp ${PROJECT_SOURCE_DIR}/backend/ai/speech/transport/SpeechAdminHttp/SpeechAdminHttp.cpp)
    target_link_libraries(function3_speech_http PUBLIC function3_speech function3_announcement webserver_phase11_http)
    if(BUILD_TESTING)
        add_executable(function3_speech_audio_response "${PROJECT_SOURCE_DIR}/tests/function3/unit/speech_audio_response.cpp")
        target_link_libraries(function3_speech_audio_response PRIVATE function3_speech_http)
        add_test(NAME function3_speech_audio_response COMMAND function3_speech_audio_response)
    endif()
    add_library(function3_messaging_http messaging/transport/MessagingHttp/MessagingHttp.cpp)
    target_link_libraries(function3_messaging_http PUBLIC function3_messaging webserver_phase11_http)
    add_library(function3_admin_http admin/transport/AdminHttp/AdminHttp.cpp admin/transport/ModelAdminHttp/ModelAdminHttp.cpp)
    target_link_libraries(function3_admin_http PUBLIC function3_admin function3_tree function3_moderation webserver_phase11_http)
    add_library(function3_announcement_http announcement/transport/AnnouncementHttp/AnnouncementHttp.cpp)
    target_link_libraries(function3_announcement_http PUBLIC function3_announcement function3_ranking webserver_phase11_http)
    add_library(function3_community_content bootstrap/CommunityContentRuntime/CommunityContentRuntime.cpp
        wishes/infrastructure/PersonalWishPostgres/PersonalWishPostgres.cpp
        wishes/transport/PersonalWishHttp/PersonalWishHttp.cpp)
    target_link_libraries(function3_community_content PRIVATE function3_tree_driver function3_tree_http
        function3_moderation_driver function3_activity_views function3_activity_http)
    add_library(function3_community_delivery
        messaging/bootstrap/CommunityDeliveryRuntime/CommunityDeliveryRuntime.cpp
        messaging/infrastructure/LocalEventBroker/LocalEventBroker.cpp)
    target_link_libraries(function3_community_delivery PRIVATE function3_messaging_driver function3_messaging_http)
    add_library(function3_http bootstrap/Function3Runtime/Function3Runtime.cpp
        client/transport/ClientReleasesHttp/ClientReleasesHttp.cpp
        client/infrastructure/ClientReleasesPostgres/ClientReleasesPostgres.cpp
        accounts/infrastructure/AccountDevicePostgres/AccountDevicePostgres.cpp
        accounts/infrastructure/AccountPreferencesPostgres/AccountPreferencesPostgres.cpp
        accounts/transport/AccountPreferencesHttp/AccountPreferencesHttp.cpp
        agentcontrol/transport/AgentControlHttp/AgentControlHttp.cpp
        ranking/transport/HotTopicHttp/HotTopicHttp.cpp
        reading/transport/ReadingProgressHttp/ReadingProgressHttp.cpp
        chat/transport/ConversationViewHttp/ConversationViewHttp.cpp
        tasks/transport/TaskReceiptsHttp/TaskReceiptsHttp.cpp)
    target_link_libraries(function3_http PUBLIC function3_postgres function3_tree_http function3_speech_http
        function3_messaging_http function3_admin_http function3_announcement_http function3_activity_http function3_private_archive_http)
    target_link_libraries(function3_http PRIVATE function3_community_content function3_community_delivery function3_cache)
    option(WEBSERVER_ENABLE_ROCKETMQ "Use a separately installed RocketMQ C++ SDK; never downloads" OFF)
    set(WEBSERVER_ROCKETMQ_ROOT "" CACHE PATH "Approved RocketMQ SDK install prefix")
    if(WEBSERVER_ENABLE_ROCKETMQ)
        if(NOT EXISTS "${WEBSERVER_ROCKETMQ_ROOT}/share/function3-sdk-policy.json")
            message(FATAL_ERROR "Function3 requires the documented bounded FIFO callback policy. Run scripts/function3/dependencies/bound_sdk_fifo.py against the approved private SDK; no automatic patch or download is performed.")
        endif()
        file(READ "${WEBSERVER_ROCKETMQ_ROOT}/share/function3-sdk-policy.json" FUNCTION3_SDK_POLICY)
        string(JSON FUNCTION3_SDK_POLICY_HASH GET "${FUNCTION3_SDK_POLICY}" sha256)
        file(SHA256 "${PROJECT_SOURCE_DIR}/scripts/function3/dependencies/patches/FifoProducerPartition/FifoProducerPartition.cpp" FUNCTION3_EXPECTED_POLICY_HASH)
        if(NOT FUNCTION3_SDK_POLICY_HASH STREQUAL FUNCTION3_EXPECTED_POLICY_HASH)
            message(FATAL_ERROR "Private SDK FIFO policy does not match the reviewed project patch; verify the existing installation explicitly.")
        endif()
        find_path(FUNCTION3_ROCKETMQ_INCLUDE rocketmq/Producer.h PATHS "${WEBSERVER_ROCKETMQ_ROOT}/include" NO_DEFAULT_PATH REQUIRED)
        find_library(FUNCTION3_ROCKETMQ_LIBRARY NAMES rocketmq PATHS "${WEBSERVER_ROCKETMQ_ROOT}/lib" "${WEBSERVER_ROCKETMQ_ROOT}/lib64" NO_DEFAULT_PATH REQUIRED)
        add_library(function3_rocketmq messaging/infrastructure/RocketMqBroker/RocketMqBroker.cpp)
        target_include_directories(function3_rocketmq PRIVATE "${FUNCTION3_ROCKETMQ_INCLUDE}")
        target_link_libraries(function3_rocketmq PUBLIC function3_tree "${FUNCTION3_ROCKETMQ_LIBRARY}")
        target_compile_definitions(function3_community_delivery PRIVATE WEBSERVER_HAS_ROCKETMQ=1)
        target_link_libraries(function3_community_delivery PRIVATE function3_rocketmq)
        if(BUILD_TESTING)
            add_executable(function3_rocketmq_roundtrip "${PROJECT_SOURCE_DIR}/tests/function3/integration/rocketmq_roundtrip.cpp")
            target_link_libraries(function3_rocketmq_roundtrip PRIVATE function3_rocketmq)
            # 需要明确启动隔离 Broker，不能作为无环境的普通 CTest 自动运行。
        endif()
    endif()
    if(BUILD_TESTING)
        add_executable(function3_process_contract "${PROJECT_SOURCE_DIR}/tests/function3/unit/process_runner.cpp")
        target_link_libraries(function3_process_contract PRIVATE function3_shared_driver)
        add_test(NAME function3_process_contract COMMAND function3_process_contract)
        set_tests_properties(function3_process_contract PROPERTIES TIMEOUT 10)
        add_executable(function3_postgres_contract "${PROJECT_SOURCE_DIR}/tests/function3/integration/postgres_modules.cpp")
        add_executable(function3_capacity "${PROJECT_SOURCE_DIR}/tests/function3/integration/capacity.cpp")
        target_link_libraries(function3_capacity PRIVATE function3_postgres)
        target_link_libraries(function3_postgres_contract PRIVATE function3_postgres)
        add_test(NAME function3_postgres_contract COMMAND function3_postgres_contract)
        set_tests_properties(function3_postgres_contract PROPERTIES TIMEOUT 45 RUN_SERIAL TRUE)
    endif()
endif()

option(WEBSERVER_ENABLE_SHERPA_TTS "Build separate TTS worker using approved local sherpa-onnx; never downloads" OFF)
set(WEBSERVER_SHERPA_ROOT "" CACHE PATH "Approved sherpa-onnx prefix")
if(WEBSERVER_ENABLE_SHERPA_TTS)
    find_path(FUNCTION3_SHERPA_INCLUDE sherpa-onnx/c-api/c-api.h PATHS "${WEBSERVER_SHERPA_ROOT}/include" NO_DEFAULT_PATH REQUIRED)
    find_library(FUNCTION3_SHERPA_LIBRARY NAMES sherpa-onnx-c-api PATHS "${WEBSERVER_SHERPA_ROOT}/lib" NO_DEFAULT_PATH REQUIRED)
    add_executable(function3-tts-worker ${PROJECT_SOURCE_DIR}/backend/ai/speech/infrastructure/SherpaSpeechWorker/SherpaSpeechWorker.cpp)
    target_include_directories(function3-tts-worker PRIVATE "${FUNCTION3_SHERPA_INCLUDE}")
    target_link_libraries(function3-tts-worker PRIVATE "${FUNCTION3_SHERPA_LIBRARY}" nebula_speech_core webserver_sanitizers)
    # 不把 sherpa/其 ONNX Runtime 链进聊天主进程，避免不同 ORT 版本的符号冲突。
endif()

if(BUILD_TESTING)
    add_executable(function3_speech_link_contract "${PROJECT_SOURCE_DIR}/tests/architecture/ModuleLinkContract/SpeechLink.cpp")
    target_link_libraries(function3_speech_link_contract PRIVATE function3_speech)
    add_test(NAME function3_speech_link_contract COMMAND function3_speech_link_contract)
    add_executable(function3_ai_link_contract "${PROJECT_SOURCE_DIR}/tests/architecture/ModuleLinkContract/AiLink.cpp")
    target_link_libraries(function3_ai_link_contract PRIVATE webserver_phase11)
    add_test(NAME function3_ai_link_contract COMMAND function3_ai_link_contract)
    set_tests_properties(function3_speech_link_contract function3_ai_link_contract PROPERTIES TIMEOUT 15 LABELS "domain-link")
    add_executable(function3_model_admin_contract "${PROJECT_SOURCE_DIR}/tests/function3/unit/model_admin.cpp")
    target_link_libraries(function3_model_admin_contract PRIVATE function3_admin function3_tree_memory webserver_phase11)
    add_test(NAME function3_model_admin_contract COMMAND function3_model_admin_contract)
    add_executable(function3_recovery_contract "${PROJECT_SOURCE_DIR}/tests/function3/unit/recovery_budget.cpp")
    target_link_libraries(function3_recovery_contract PRIVATE webserver_phase11)
    add_test(NAME function3_recovery_contract COMMAND function3_recovery_contract)
    find_package(Python3 QUIET COMPONENTS Interpreter)
    if(Python3_Interpreter_FOUND)
        add_test(NAME function3_architecture COMMAND "${Python3_EXECUTABLE}" "${PROJECT_SOURCE_DIR}/tests/function3/architecture/check_boundaries.py")
    endif()
    add_executable(function3_tree_contract "${PROJECT_SOURCE_DIR}/tests/function3/unit/tree_contract.cpp")
    target_link_libraries(function3_tree_contract PRIVATE function3_tree_memory)
    add_test(NAME function3_tree_contract COMMAND function3_tree_contract)
    add_executable(function3_tree_training_contract "${PROJECT_SOURCE_DIR}/tests/function3/unit/tree_training_contract.cpp")
    target_link_libraries(function3_tree_training_contract PRIVATE function3_tree_memory)
    add_test(NAME function3_tree_training_contract COMMAND function3_tree_training_contract)
    add_executable(function3_activities_contract "${PROJECT_SOURCE_DIR}/tests/function3/unit/activities_contract.cpp")
    target_link_libraries(function3_activities_contract PRIVATE function3_activities function3_tree_memory)
    add_test(NAME function3_activities_contract COMMAND function3_activities_contract)
    set_tests_properties(function3_tree_contract PROPERTIES TIMEOUT 30)
endif()

if(BUILD_TESTING AND TARGET function3_cache)
    add_executable(function3_redis_contract "${PROJECT_SOURCE_DIR}/tests/function3/integration/redis_cache.cpp")
    target_link_libraries(function3_redis_contract PRIVATE function3_cache)
    add_test(NAME function3_redis_contract COMMAND function3_redis_contract)
    set_tests_properties(function3_redis_contract PROPERTIES SKIP_RETURN_CODE 77)
endif()
