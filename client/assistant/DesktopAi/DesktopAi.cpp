#include "DesktopAi.h"
#include "client/companion/BoundedPool/BoundedPool.h"

#include <windows.h>
#include <winhttp.h>
#include <boost/json.hpp>
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <mutex>
#include <string>
#include <type_traits>
#include <vector>

namespace nebula::client {
namespace {
namespace j = boost::json;
namespace http = boost::beast::http;
using Clock = std::chrono::steady_clock;

struct Provider {
    const char* id;
    const char* name;
    INTERNET_PORT port;
    const wchar_t* modelPath;
    const wchar_t* chatPath;
    const char* list;
    const char* modelKey;
};

constexpr std::array providers{
    Provider{"ollama", "Ollama", 11434, L"/api/tags", L"/api/chat", "models", "name"},
    Provider{"lmstudio", "LM Studio", 1234, L"/v1/models", L"/v1/chat/completions", "data", "id"},
};
constexpr std::array apps{L"Ollama", L"LM Studio", L"ChatGPT", L"Claude", L"豆包", L"DeepSeek"};
constexpr std::array appNames{"Ollama", "LM Studio", "ChatGPT", "Claude", "豆包", "DeepSeek"};

struct CloseHttp { void operator()(void* handle) const { WinHttpCloseHandle(handle); } };
using HttpHandle = std::unique_ptr<void, CloseHttp>;
struct CloseKey { void operator()(HKEY key) const { RegCloseKey(key); } };
using RegistryKey = std::unique_ptr<std::remove_pointer_t<HKEY>, CloseKey>;

std::string value(const j::object& object, const char* key) {
    const auto* entry = object.if_contains(key);
    return entry && entry->is_string() ? std::string(entry->as_string()) : std::string{};
}

auto installedApps() {
    std::array<bool, apps.size()> installed{};
    constexpr auto uninstall = L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
    for (auto hive : {HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE}) {
        for (auto view : {KEY_WOW64_32KEY, KEY_WOW64_64KEY}) {
            HKEY root{};
            if (RegOpenKeyExW(hive, uninstall, 0, KEY_ENUMERATE_SUB_KEYS | view, &root) != ERROR_SUCCESS) continue;
            RegistryKey rootGuard(root);
            for (DWORD i = 0; i < 2048; ++i) {
                wchar_t child[256];
                DWORD size = static_cast<DWORD>(std::size(child));
                const auto status = RegEnumKeyExW(root, i, child, &size, nullptr, nullptr, nullptr, nullptr);
                if (status == ERROR_NO_MORE_ITEMS) break;
                if (status != ERROR_SUCCESS) continue;
                wchar_t name[256]{};
                DWORD bytes = sizeof(name);
                if (RegGetValueW(root, child, L"DisplayName", RRF_RT_REG_SZ, nullptr, name, &bytes) != ERROR_SUCCESS) continue;
                for (std::size_t n = 0; n < apps.size(); ++n) {
                    const std::wstring_view label(apps[n]);
                    if (_wcsnicmp(name, label.data(), label.size()) == 0 &&
                        (name[label.size()] == L'\0' || name[label.size()] == L' ')) installed[n] = true;
                }
            }
        }
    }
    return installed;
}

// 固定本机地址、端口和路径。禁用代理、跳转、Cookie 和 Windows 自动凭据。
bool exchange(const Provider& provider, std::string body, DWORD waitMs, Clock::time_point deadline,
              const auto& cancelled, const auto& consume) {
    const bool chat = !body.empty();
    HttpHandle session(WinHttpOpen(L"NebulaDesktopAi", WINHTTP_ACCESS_TYPE_NO_PROXY,
                                 WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0));
    if (!session || !WinHttpSetTimeouts(session.get(), 600, 600, 2000, waitMs)) return false;
    HttpHandle connection(WinHttpConnect(session.get(), L"127.0.0.1", provider.port, 0));
    if (!connection) return false;
    HttpHandle request(WinHttpOpenRequest(connection.get(), chat ? L"POST" : L"GET",
                                        chat ? provider.chatPath : provider.modelPath, nullptr,
                                        WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, 0));
    DWORD disabled = WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_AUTHENTICATION;
    if (!request || !WinHttpSetOption(request.get(), WINHTTP_OPTION_DISABLE_FEATURE, &disabled, sizeof(disabled))) return false;
    const auto size = static_cast<DWORD>(body.size());
    const wchar_t* headers = chat ? L"Content-Type: application/json\r\n" : WINHTTP_NO_ADDITIONAL_HEADERS;
    if (cancelled() || !WinHttpSendRequest(request.get(), headers, chat ? static_cast<DWORD>(-1) : 0,
                                          chat ? body.data() : WINHTTP_NO_REQUEST_DATA, size, size, 0) ||
        !WinHttpReceiveResponse(request.get(), nullptr)) return false;
    DWORD status{}, bytes = sizeof(status);
    if (!WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                             WINHTTP_HEADER_NAME_BY_INDEX, &status, &bytes, WINHTTP_NO_HEADER_INDEX) || status != 200)
        return false;
    std::size_t total = 0;
    while (!cancelled() && Clock::now() < deadline) {
        char buffer[8192];
        DWORD available{};
        if (!WinHttpQueryDataAvailable(request.get(), &available)) return false;
        if (!available) return true;
        DWORD received{};
        if (!WinHttpReadData(request.get(), buffer, std::min<DWORD>(sizeof(buffer), available), &received)) return false;
        if (!received) return true;
        total += received;
        if (total > 4 * 1024 * 1024) return false;
        if (!consume(std::string_view(buffer, received))) return true;
    }
    return false;
}

std::vector<std::string> probe(const Provider& provider) {
    std::string body;
    if (!exchange(provider, {}, 700, Clock::now() + std::chrono::seconds(2), [] { return false; },
                  [&](std::string_view bytes) { body += bytes; return body.size() <= 65536; }) || body.size() > 65536)
        return {};
    boost::system::error_code error;
    const auto result = j::parse(body, error);
    if (error || !result.is_object()) return {};
    const auto* models = result.as_object().if_contains(provider.list);
    if (!models || !models->is_array()) return {};
    std::vector<std::string> found;
    for (const auto& model : models->as_array()) {
        if (!model.is_object()) continue;
        auto id = value(model.as_object(), provider.modelKey);
        if (id.empty() || id.size() > 160 || id.find_first_of("\r\n\t") != std::string::npos) continue;
        found.push_back(std::move(id));
        if (found.size() == 24) break;
    }
    return found;
}
}

struct DesktopAi::Impl {
    struct Job {
        std::string id, answer, state = "running", finish;
        std::uint64_t epoch;
        std::atomic_bool cancelled{};
        Job(std::string jobId, std::uint64_t owner) : id(std::move(jobId)), epoch(owner) {}
    };

    UpstreamTransport& upstream;
    std::mutex mutex;
    std::array<std::vector<std::string>, providers.size()> models;
    Clock::time_point scanExpires{};
    std::uint64_t scanEpoch{};
    std::shared_ptr<Job> job;
    BoundedPool worker{1, 1};

    explicit Impl(UpstreamTransport& transport) : upstream(transport) {}

    auto snapshot(const Job& j) const {
        const auto state = j.cancelled && j.state == "running" ? "stopped" : j.state;
        return boost::json::object{{"id",j.id},{"state",state},{"answer",j.answer},{"finish",j.finish}};
    }

    void generate(const std::shared_ptr<Job>& task, const Provider& provider, const std::string& model,
                  const std::string& prompt) {
        bool done = false;
        std::string pending, finish;
        const bool ollama = std::string_view(provider.id) == "ollama";
        const auto cancelled = [&] { return task->cancelled || upstream.session().epoch != task->epoch; };
        auto pastLine = [&](std::string line) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (line.empty() || (!ollama && !line.starts_with("data:"))) return;
            if (!ollama) line.erase(0, line.starts_with("data: ") ? 6 : 5);
            if (line == "[DONE]") { done = true; return; }
            const auto response = j::parse(line).as_object();
            if (response.contains("error")) throw std::runtime_error("local model refused");
            std::string piece;
            if (ollama) {
                const auto* message = response.if_contains("message");
                if (message && message->is_object()) piece = value(message->as_object(), "content");
                const auto* final = response.if_contains("done");
                done = final && final->is_bool() && final->as_bool();
                if (done) finish = value(response, "done_reason");
            } else if (const auto* choices = response.if_contains("choices");
                       choices && choices->is_array() && !choices->as_array().empty()) {
                const auto& choice = choices->as_array().front().as_object();
                const auto* delta = choice.if_contains("delta");
                if (delta && delta->is_object()) piece = value(delta->as_object(), "content");
                if (auto reason = value(choice, "finish_reason"); !reason.empty()) finish = std::move(reason);
            }
            if (!piece.empty()) {
                std::lock_guard lock(mutex);
                if (task->cancelled) return;
                if (task->answer.size() + piece.size() > 65536) throw std::runtime_error("text limit");
                task->answer += piece;
            }
        };
        try {
            j::object body{{"model",model},{"stream",true},
                {"messages",j::array{j::object{{"role","user"},{"content",prompt}}}}};
            if (ollama) { body["think"] = false; body["options"] = j::object{{"num_predict",2048}}; }
            else body["max_tokens"] = 2048;
            const auto ok = exchange(provider, j::serialize(body), 20000, Clock::now() + std::chrono::minutes(2),
                cancelled, [&](std::string_view fragment) {
                    pending += fragment;
                    std::size_t first = 0;
                    for (auto next = pending.find('\n'); next != std::string::npos && !done;
                         next = pending.find('\n', first)) {
                        pastLine(pending.substr(first, next - first));
                        first = next + 1;
                    }
                    pending.erase(0, first);
                    if (pending.size() > 262144) throw std::runtime_error("event limit");
                    return !done;
                });
            if (ok && !done && !pending.empty()) pastLine(std::move(pending));
        } catch (...) { done = false; }
        std::lock_guard lock(mutex);
        const auto stopped = cancelled();
        task->finish = finish == "length" ? "length" : "";
        task->state = stopped ? "stopped" : (done && finish != "error" && !task->answer.empty() ? "completed" : "failed");
    }
};

DesktopAi::DesktopAi(UpstreamTransport& upstream) : impl_(std::make_unique<Impl>(upstream)) {}
DesktopAi::~DesktopAi() { stop(); }
void DesktopAi::stop() {
    { std::lock_guard lock(impl_->mutex); if (impl_->job) impl_->job->cancelled = true; }
    impl_->worker.shutdown();
}

ProxyResponse DesktopAi::handle(const ProxyRequest& r, std::string_view route, const BoundServerSession& identity) {
    if (r.target().find('?') != std::string_view::npos) return localJson(400, {{"message","无效的桌面 AI 请求"}});
    if (route.starts_with("/desktop-ai/tasks/") && (r.method() == http::verb::get || r.method() == http::verb::delete_)) {
        std::lock_guard lock(impl_->mutex);
        auto task = impl_->job;
        if (!task || task->epoch != identity.epoch || route.substr(18) != task->id)
            return localJson(404, {{"message","未找到本机协作任务"}});
        if (r.method() == http::verb::delete_ && task->state == "running") task->cancelled = true;
        return localJson(200, impl_->snapshot(*task));
    }
    if (r.method() != http::verb::post || !r[http::field::content_type].starts_with("application/json") || r.body().size() > 65536)
        return localJson(400, {{"message","无效的桌面 AI 请求"}});
    const auto payload = j::parse(r.body()).as_object();
    const auto* confirmed = payload.if_contains("confirmed");
    if (!confirmed || !confirmed->is_bool() || !confirmed->as_bool())
        return localJson(403, {{"message","请先确认本次桌面 AI 操作"}});
    if (route == "/desktop-ai/discover" && payload.size() == 1) {
        auto installed = installedApps();
        decltype(impl_->models) models;
        j::array result;
        for (std::size_t i = 0; i < providers.size(); ++i) {
            models[i] = probe(providers[i]);
            j::array list;
            for (const auto& model : models[i]) list.emplace_back(model);
            result.push_back(j::object{{"id",providers[i].id},{"name",providers[i].name},
                {"installed",installed[i]},{"models",std::move(list)}});
        }
        for (std::size_t i = providers.size(); i < apps.size(); ++i)
            if (installed[i]) result.push_back(j::object{{"name",appNames[i]},{"installed",true},{"models",j::array{}}});
        std::lock_guard lock(impl_->mutex);
        if (impl_->upstream.session().epoch != identity.epoch) return localJson(409, {{"message","账号已切换"}});
        impl_->models = std::move(models);
        impl_->scanEpoch = identity.epoch;
        impl_->scanExpires = Clock::now() + std::chrono::minutes(10);
        return localJson(200, {{"apps",std::move(result)}});
    }
    if (route == "/desktop-ai/tasks" && payload.size() == 5) {
        const auto id = value(payload,"id"), providerId = value(payload,"provider"), model = value(payload,"model"), prompt = value(payload,"prompt");
        if (id.size() != 36 || id.find_first_not_of("0123456789abcdef-") != std::string::npos || prompt.empty() || prompt.size() > 32000)
            return localJson(400, {{"message","无效的任务编号或任务正文"}});
        std::lock_guard lock(impl_->mutex);
        if (impl_->scanEpoch != identity.epoch || Clock::now() > impl_->scanExpires)
            return localJson(409, {{"message","本机应用列表已过期，请重新扫描"}});
        if (impl_->job && (impl_->job->state == "running" || impl_->job->id == id))
            return localJson(409, {{"message","前一个本机任务仍在处理，或此任务已提交"}});
        for (std::size_t i = 0; i < providers.size(); ++i) {
            const auto& provider = providers[i];
            if (providerId != provider.id || std::find(impl_->models[i].begin(), impl_->models[i].end(), model) == impl_->models[i].end()) continue;
            auto task = std::make_shared<Impl::Job>(id, identity.epoch);
            if (!impl_->worker.submit([impl=impl_.get(), task, provider, model, prompt] { impl->generate(task, provider, model, prompt); }))
                return localJson(503, {{"message","本机模型正在收尾，请稍后重新确认"}});
            impl_->job = task;
            return localJson(202, impl_->snapshot(*task));
        }
    }
    return localJson(400, {{"message","请选择扫描结果中可用的桌面 AI 和模型"}});
}
}
