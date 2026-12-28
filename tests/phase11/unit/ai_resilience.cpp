#include "backend/ai/inference/resilience/ResilientModelProvider/ResilientModelProvider.h"

#include <atomic>
#include <chrono>
#include <cstdlib>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

using namespace webserver::phase11;

#define CHECK(expression)                                                       \
    do                                                                          \
    {                                                                           \
        if (!(expression))                                                      \
        {                                                                       \
            std::cerr << "CHECK failed: " #expression << " at " << __FILE__    \
                      << ':' << __LINE__ << '\n';                               \
            std::abort();                                                       \
        }                                                                       \
    } while (false)

namespace
{

enum class ProviderMode
{
    Success,
    Failure,
    TokenThenFailure,
    Hang,
    Deferred
};

class ScriptedProvider final : public IModelProvider
{
public:
    explicit ScriptedProvider(ProviderMode value) : mode(value) {}

    std::string name() const override { return "ollama"; }
    bool ready() const noexcept override { return true; }

    GenerationHandle generate(const GenerationRequest &request,
                              TokenSink onToken,
                              CompletionSink onComplete,
                              CancellationToken cancellation) override
    {
        ++calls;
        switch (mode.load())
        {
        case ProviderMode::Success:
            onToken("answer");
            onComplete({true, false, {}, {}});
            break;
        case ProviderMode::Failure:
            onComplete({false, false, "endpoint failed", {}});
            break;
        case ProviderMode::TokenThenFailure:
            onToken("partial");
            onComplete({false, false, "stream interrupted", {}});
            break;
        case ProviderMode::Hang:
            break;
        case ProviderMode::Deferred:
        {
            std::lock_guard lock(pendingMutex);
            CHECK(!pendingCompletion);
            pendingCompletion = std::move(onComplete);
            break;
        }
        }
        return {request.requestId, std::move(cancellation)};
    }

    void completePending(GenerationCompletion result)
    {
        CompletionSink completion;
        {
            std::lock_guard lock(pendingMutex);
            completion = std::move(pendingCompletion);
        }
        CHECK(completion);
        completion(std::move(result));
    }

    std::optional<ModelProviderQueueSnapshot> queueSnapshot() const noexcept override
    {
        return queue;
    }
    std::optional<ModelProviderQueueSnapshot> queue;
    std::atomic<ProviderMode> mode;
    std::atomic_size_t calls{0};

private:
    std::mutex pendingMutex;
    CompletionSink pendingCompletion;
};

class CircuitClock final
{
public:
    std::chrono::steady_clock::time_point now() const noexcept
    {
        return std::chrono::steady_clock::time_point{} +
               std::chrono::milliseconds(ticks.load());
    }
    void advance(std::chrono::milliseconds elapsed) noexcept
    {
        ticks.fetch_add(elapsed.count());
    }

private:
    std::atomic<std::int64_t> ticks{0};
};

class DelayedProvider final : public IModelProvider
{
public:
    ~DelayedProvider() override
    {
        for (auto &worker : workers)
            if (worker.joinable())
                worker.join();
    }

    std::string name() const override { return "ollama"; }
    bool ready() const noexcept override { return true; }

    GenerationHandle generate(const GenerationRequest &request,
                              TokenSink,
                              CompletionSink onComplete,
                              CancellationToken cancellation) override
    {
        std::lock_guard lock(mutex);
        workers.emplace_back(
            [completion = std::move(onComplete), cancellation]() mutable
            {
                std::this_thread::sleep_for(std::chrono::milliseconds(5));
                completion({!cancellation.cancelled(), cancellation.cancelled(),
                            cancellation.cancelled() ? "cancelled" : "", {}});
            });
        return {request.requestId, std::move(cancellation)};
    }

private:
    std::mutex mutex;
    std::vector<std::thread> workers;
};

GenerationRequest request(std::string id)
{
    GenerationRequest value;
    value.requestId = std::move(id);
    value.requester = 1;
    value.messages.push_back({"user", "hello"});
    value.modelArtifact = "qwen";
    return value;
}

} // namespace

void resilienceContract()
{
    {
        auto one = std::make_shared<ScriptedProvider>(ProviderMode::Success);
        auto two = std::make_shared<ScriptedProvider>(ProviderMode::Success);
        ResilientModelProvider unsupported(one);
        CHECK(!unsupported.queueSnapshot());
        one->queue = ModelProviderQueueSnapshot{1, 2, 8, 2, 3, 1};
        two->queue = ModelProviderQueueSnapshot{2, 3, 16, 4, 5, 1};
        ResilientModelProvider combined(one, two);
        const auto queue = combined.queueSnapshot();
        CHECK(queue && queue->active == 3 && queue->queued == 5);
        CHECK(queue->capacity == 24 && queue->workers == 6);
        CHECK(queue->queueHighWatermark == 8 && queue->pools == 2);
        ResilientModelProvider duplicate(one, one);
        CHECK(duplicate.queueSnapshot()->capacity == 8);
        CHECK(duplicate.queueSnapshot()->pools == 1);
    }
    auto primary = std::make_shared<ScriptedProvider>(ProviderMode::Failure);
    auto fallback = std::make_shared<ScriptedProvider>(ProviderMode::Success);
    ModelProviderResilienceConfig config;
    auto circuitClock = std::make_shared<CircuitClock>();
    config.circuitNow = [circuitClock]() noexcept { return circuitClock->now(); };
    config.failureThreshold = 1;
    config.circuitOpenFor = std::chrono::milliseconds(25);
    // 熔断测试不应同时依赖一个极短的请求超时；Sanitizer 并行运行时，线程可能
    // 在真正调用同步 Provider 前被抢占。超时行为在下方使用独立配置测试。
    config.attemptTimeout = std::chrono::milliseconds(500);
    ResilientModelProvider provider(primary, fallback, config);

    std::vector<std::string> tokens;
    GenerationCompletion first;
    provider.generate(request("fallback-1"),
                      [&](std::string_view token) { tokens.emplace_back(token); },
                      [&](GenerationCompletion result) { first = std::move(result); },
                      {});
    CHECK(first.success);
    CHECK(tokens == std::vector<std::string>{"answer"});
    CHECK(primary->calls == 1 && fallback->calls == 1);

    // 明确停在窗口到期前 1 ms，结果不受 Runner 抢占或真实时间流逝影响。
    circuitClock->advance(std::chrono::milliseconds(24));
    GenerationCompletion second;
    provider.generate(request("fallback-2"), [](std::string_view) {},
                      [&](GenerationCompletion result) { second = std::move(result); },
                      {});
    CHECK(second.success);
    CHECK(primary->calls == 1 && fallback->calls == 2);

    // 窗口结束后只放一个探针；成功会关闭熔断器。
    primary->mode = ProviderMode::Success;
    circuitClock->advance(std::chrono::milliseconds(1));
    GenerationCompletion recovered;
    provider.generate(request("recovered"), [](std::string_view) {},
                      [&](GenerationCompletion result)
                      { recovered = std::move(result); },
                      {});
    CHECK(recovered.success);
    if (primary->calls != 2 || fallback->calls != 2)
    {
        const auto failure = provider.snapshot();
        std::cerr << "circuit recovery: primary=" << primary->calls
                  << " fallback=" << fallback->calls
                  << " timeouts=" << failure.timedOut
                  << " failures=" << failure.primaryFailures
                  << " rejected=" << failure.circuitRejected << '\n';
    }
    CHECK(primary->calls == 2 && fallback->calls == 2);
    const auto metrics = provider.snapshot();
    CHECK(metrics.requests == 3);
    CHECK(metrics.primaryFailures == 1);
    CHECK(metrics.primarySuccesses == 1);
    CHECK(metrics.fallbackAttempts == 2);
    CHECK(metrics.fallbackSuccesses == 2);
    CHECK(metrics.circuitOpened == 1);
    CHECK(metrics.circuitRejected == 1);
    CHECK(metrics.timedOut == 0);
    CHECK(metrics.active == 0);

    // ready、窗口边界与半开探针共享同一单调时钟；探针未结束时不放第二个。
    {
        auto onlyPrimary = std::make_shared<ScriptedProvider>(ProviderMode::Failure);
        auto clock = std::make_shared<CircuitClock>();
        auto boundaryConfig = config;
        boundaryConfig.circuitNow = [clock]() noexcept { return clock->now(); };
        boundaryConfig.attemptTimeout = std::chrono::seconds(30);
        ResilientModelProvider boundary(onlyPrimary, nullptr, boundaryConfig);
        GenerationCompletion failed;
        std::size_t completions = 0;
        boundary.generate(request("boundary-open"), [](std::string_view) {},
                          [&](GenerationCompletion value)
                          { failed = std::move(value); ++completions; }, {});
        CHECK(completions == 1 && !failed.success && onlyPrimary->calls == 1);
        CHECK(!boundary.ready());
        clock->advance(std::chrono::milliseconds(24));
        CHECK(!boundary.ready());
        GenerationCompletion rejected;
        boundary.generate(request("boundary-before"), [](std::string_view) {},
                          [&](GenerationCompletion value)
                          { rejected = std::move(value); ++completions; }, {});
        CHECK(completions == 2 && !rejected.success && onlyPrimary->calls == 1);
        clock->advance(std::chrono::milliseconds(1));
        CHECK(boundary.ready());
        onlyPrimary->mode = ProviderMode::Deferred;
        bool probeCompleted = false;
        GenerationCompletion probe;
        boundary.generate(request("boundary-probe"), [](std::string_view) {},
                          [&](GenerationCompletion value)
                          { probe = std::move(value); probeCompleted = true; }, {});
        CHECK(!probeCompleted && onlyPrimary->calls == 2);
        boundary.generate(request("boundary-second-probe"), [](std::string_view) {},
                          [&](GenerationCompletion value)
                          { rejected = std::move(value); ++completions; }, {});
        CHECK(completions == 3 && !rejected.success && onlyPrimary->calls == 2);
        onlyPrimary->completePending({true, false, {}, {}});
        CHECK(probeCompleted && probe.success && boundary.ready());
        CHECK(boundary.snapshot().circuitRejected == 2);
        CHECK(boundary.snapshot().primarySuccesses == 1);
        CHECK(boundary.snapshot().timedOut == 0);
        CHECK(boundary.snapshot().active == 0);
    }

    // 尚未启动的阶段不计时，也不能丢失已发生的取消或实际调用端点。
    {
        auto neverCalled = std::make_shared<ScriptedProvider>(ProviderMode::Success);
        ResilientModelProvider pending(neverCalled, nullptr, config);
        CancellationToken alreadyCancelled;
        alreadyCancelled.cancel();
        std::size_t completions = 0;
        GenerationCompletion result;
        pending.generate(request("cancel-before-start"), [](std::string_view) {},
                         [&](GenerationCompletion value)
                         { result = std::move(value); ++completions; }, alreadyCancelled);
        CHECK(completions == 1 && result.cancelled && !result.success);
        CHECK(neverCalled->calls == 0);
        CHECK(pending.snapshot().timedOut == 0);
        CHECK(pending.snapshot().active == 0);
    }

    // 主模型已吐出 partial 后失败时不能换模型，否则用户会收到拼接答案。
    auto streamingPrimary =
        std::make_shared<ScriptedProvider>(ProviderMode::TokenThenFailure);
    auto unusedFallback =
        std::make_shared<ScriptedProvider>(ProviderMode::Success);
    ResilientModelProvider streaming(streamingPrimary, unusedFallback, config);
    std::vector<std::string> partial;
    GenerationCompletion interrupted;
    streaming.generate(
        request("partial"),
        [&](std::string_view token) { partial.emplace_back(token); },
        [&](GenerationCompletion result) { interrupted = std::move(result); }, {});
    CHECK(!interrupted.success && !interrupted.cancelled);
    CHECK(partial == std::vector<std::string>{"partial"});
    CHECK(unusedFallback->calls == 0);

    // 一个不回调的主端点由共享看门线程判定超时，然后才安全切到备用端点。
    auto hangingPrimary = std::make_shared<ScriptedProvider>(ProviderMode::Hang);
    auto timeoutFallback = std::make_shared<ScriptedProvider>(ProviderMode::Success);
    auto timeoutConfig = config;
    timeoutConfig.attemptTimeout = std::chrono::milliseconds(30);
    ResilientModelProvider timeoutProvider(hangingPrimary, timeoutFallback,
                                           timeoutConfig);
    std::atomic_bool timeoutCompleted{false};
    GenerationCompletion timeoutResult;
    timeoutProvider.generate(
        request("timeout-fallback"), [](std::string_view) {},
        [&](GenerationCompletion result)
        {
            timeoutResult = std::move(result);
            timeoutCompleted = true;
        }, {});
    for (int attempt = 0; attempt < 100 && !timeoutCompleted; ++attempt)
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
    CHECK(timeoutCompleted && timeoutResult.success);
    CHECK(hangingPrimary->calls == 1 && timeoutFallback->calls == 1);
    CHECK(timeoutProvider.snapshot().timedOut == 1);
    CHECK(timeoutProvider.snapshot().active == 0);

    // 外部取消也由同一个看门线程清理，不要求底层 Provider 配合回调。
    auto cancelledPrimary = std::make_shared<ScriptedProvider>(ProviderMode::Hang);
    ResilientModelProvider cancelledProvider(cancelledPrimary, nullptr,
                                             timeoutConfig);
    CancellationToken cancellation;
    std::atomic_bool cancellationCompleted{false};
    GenerationCompletion cancellationResult;
    cancelledProvider.generate(
        request("external-cancel"), [](std::string_view) {},
        [&](GenerationCompletion result)
        {
            cancellationResult = std::move(result);
            cancellationCompleted = true;
        }, cancellation);
    cancellation.cancel();
    for (int attempt = 0; attempt < 100 && !cancellationCompleted; ++attempt)
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
    CHECK(cancellationCompleted && cancellationResult.cancelled);
    CHECK(cancelledProvider.snapshot().active == 0);

    // 完成回调与 5 ms 看门期限故意撞在一起；每个请求仍只能得到一个终态。
    auto delayed = std::make_shared<DelayedProvider>();
    auto raceConfig = config;
    raceConfig.failureThreshold = 100;
    raceConfig.attemptTimeout = std::chrono::milliseconds(5);
    ResilientModelProvider racing(delayed, nullptr, raceConfig);
    std::atomic_size_t raceCompletions{0};
    for (std::size_t index = 0; index < 50; ++index)
        racing.generate(
            request("race-" + std::to_string(index)), [](std::string_view) {},
            [&](GenerationCompletion) { ++raceCompletions; }, {});
    for (int attempt = 0; attempt < 200 && raceCompletions != 50; ++attempt)
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
    CHECK(raceCompletions == 50);
    CHECK(racing.snapshot().active == 0);
}

int main()
{
    // 同一进程重复经历发布、观测初始化及看门线程竞争，不能用单次偶然成功放行。
    for (std::size_t round = 0; round < 20; ++round)
        resilienceContract();
    std::cout << "PASS 20 circuit, cancellation and watchdog lifecycle rounds\n";
    return 0;
}
