#include "ProcessRunner.h"

#include <windows.h>
#include <algorithm>
#include <stdexcept>

namespace nebula::client {
namespace {

class Handle final {
public:
    explicit Handle(HANDLE value):value_(value) {}
    ~Handle() { if(value_) CloseHandle(value_); }
    Handle(const Handle&)=delete;
    Handle& operator=(const Handle&)=delete;
    HANDLE get() const { return value_; }
    explicit operator bool() const { return value_!=nullptr; }
private:
    HANDLE value_;
};

std::wstring quote(std::wstring_view argument) {
    std::wstring result=L"\"";
    std::size_t backslashes=0;
    for(const wchar_t character:argument) {
        if(character==L'\\') { ++backslashes; continue; }
        result.append(character==L'"' ? backslashes*2+1 : backslashes,L'\\');
        backslashes=0;
        result+=character;
    }
    result.append(backslashes*2,L'\\');
    return result+L'"';
}
}

int runLocalProcess(const std::filesystem::path& executable,std::span<const std::wstring> arguments,
                    const std::filesystem::path& directory, ProcessOptions options,
                    const std::function<bool()>& cancelled) {
    if(!executable.is_absolute() || !std::filesystem::is_regular_file(executable) || !directory.is_absolute() ||
       !std::filesystem::is_directory(directory) || options.timeout.count()<=0 ||
       options.memoryLimit==0 || options.processLimit==0)
        throw std::runtime_error("本机工具的程序或运行目录未配置。");
    if(cancelled && cancelled()) throw std::runtime_error("操作已取消。");
    std::wstring command=quote(executable.native());
    for(const auto& argument:arguments) command+=L" "+quote(argument);
    Handle job(CreateJobObjectW(nullptr,nullptr));
    if(!job) throw std::runtime_error("无法创建本机工具进程组。");
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit{};
    limit.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE |
        JOB_OBJECT_LIMIT_JOB_MEMORY | JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
    limit.BasicLimitInformation.ActiveProcessLimit=options.processLimit;
    limit.JobMemoryLimit=options.memoryLimit;
    if(!SetInformationJobObject(job.get(),JobObjectExtendedLimitInformation,&limit,sizeof(limit)))
        throw std::runtime_error("无法设置本机工具的资源限制。");

    STARTUPINFOW startup{};
    startup.cb=sizeof(startup);
    PROCESS_INFORMATION processInformation{};
    if(!CreateProcessW(executable.c_str(),command.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW | CREATE_SUSPENDED,
                       nullptr,directory.c_str(),&startup,&processInformation))
        throw std::runtime_error("无法启动本机工具。");
    Handle process(processInformation.hProcess), thread(processInformation.hThread);
    if(!AssignProcessToJobObject(job.get(),process.get())) {
        TerminateProcess(process.get(),1);
        WaitForSingleObject(process.get(),1000);
        throw std::runtime_error("无法将本机工具放入受限进程组。");
    }
    if(ResumeThread(thread.get())==static_cast<DWORD>(-1))
        throw std::runtime_error("无法运行本机工具。");

    const auto terminate=[&] {
        TerminateJobObject(job.get(),1);
        WaitForSingleObject(process.get(),1000);
    };
    const auto deadline=std::chrono::steady_clock::now()+options.timeout;
    for(;;) {
        if(cancelled && cancelled()) { terminate(); throw std::runtime_error("操作已取消。"); }
        const auto now=std::chrono::steady_clock::now();
        if(now>=deadline) { terminate(); throw std::runtime_error("本机工具执行超时，进程已停止。"); }
        const auto remaining=std::chrono::duration_cast<std::chrono::milliseconds>(deadline-now).count();
        const auto wait=WaitForSingleObject(process.get(),static_cast<DWORD>(std::clamp<long long>(remaining,1,100)));
        if(wait==WAIT_OBJECT_0) {
            DWORD code=1;
            return GetExitCodeProcess(process.get(),&code) ? static_cast<int>(code) : 1;
        }
        if(wait!=WAIT_TIMEOUT) throw std::runtime_error("无法读取本机工具的运行状态。");
    }
}
}
