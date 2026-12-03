#include "StudyOcr.h"
#include "client/companion/ProcessRunner/ProcessRunner.h"
#include "client/storage/WindowsProtection/WindowsProtection.h"

#include <windows.h>
#include <array>
#include <fstream>
#include <stdexcept>

namespace nebula::client {
namespace {
namespace j=boost::json;

std::filesystem::path powershell() {
    std::array<wchar_t,MAX_PATH> buffer{};
    const auto length=GetSystemDirectoryW(buffer.data(),static_cast<UINT>(buffer.size()));
    if(!length || length>=buffer.size()) return {};
    return std::filesystem::path(std::wstring(buffer.data(),length)) /
        L"WindowsPowerShell" / L"v1.0" / L"powershell.exe";
}

std::wstring imageExtension(std::string_view type,std::string_view bytes) {
    if(type=="image/png" && bytes.starts_with("\x89PNG\r\n\x1a\n")) return L".png";
    if(type=="image/jpeg" && bytes.starts_with("\xff\xd8\xff")) return L".jpg";
    if(type=="image/webp" && bytes.size()>=12 && bytes.starts_with("RIFF") && bytes.substr(8,4)=="WEBP")
        return L".webp";
    throw std::runtime_error("图片格式无效，请使用 PNG、JPEG 或 WebP。");
}
}

bool StudyOcr::available() const {
    std::error_code error;
    if(!script_.is_absolute() || !std::filesystem::is_regular_file(script_,error)) return false;
    const auto executable=powershell();
    return executable.is_absolute() && std::filesystem::is_regular_file(executable,error);
}

boost::json::object StudyOcr::read(const std::filesystem::path& account,std::string_view type,
                                   std::string_view bytes,const std::function<bool()>& cancelled) {
    if(!available()) throw std::runtime_error("本机客户端没有配套的 Windows 识字组件。");
    if(bytes.empty() || bytes.size()>6*1024*1024) throw std::runtime_error("请使用不超过 6 MiB 的图片。");
    const auto extension=imageExtension(type,bytes);
    std::unique_lock lock(worker_,std::try_to_lock);
    if(!lock) throw std::runtime_error("本机正在识别另一张图片，请稍后重试。");

    const auto directory=account/L"ocr";
    createPrivateDirectory(directory);
    const auto id=randomToken();
    const auto image=directory/(std::filesystem::path(id).wstring()+extension);
    const auto result=directory/(id+".json");
    struct Cleanup {
        std::filesystem::path image,result;
        ~Cleanup() {
            std::error_code ignored;
            std::filesystem::remove(image,ignored);
            std::filesystem::remove(result,ignored);
        }
    } cleanup{image,result};
    {
        std::ofstream output(image,std::ios::binary);
        output.write(bytes.data(),static_cast<std::streamsize>(bytes.size()));
        output.close();
        if(!output) throw std::runtime_error("无法建立本机识字临时文件。");
    }
    const std::array<std::wstring,8> arguments{
        L"-NoProfile",L"-NonInteractive",L"-File",script_.native(),L"-Path",image.native(),
        L"-OutputPath",result.native()
    };
    if(runLocalProcess(powershell(),arguments,directory,{std::chrono::seconds(40),512*1024*1024,1},cancelled)!=0)
        throw std::runtime_error("Windows 识字失败。请确认系统已安装对应语言的文字识别组件。");
    if(cancelled && cancelled()) throw std::runtime_error("识字已取消或账号已切换。");
    if(!std::filesystem::is_regular_file(result) || std::filesystem::file_size(result)>256*1024)
        throw std::runtime_error("Windows 识字没有返回有效结果。");
    std::ifstream input(result,std::ios::binary);
    auto value=j::parse(std::string(std::istreambuf_iterator<char>(input),{}));
    const auto* recognized=value.is_object()?value.as_object().if_contains("text"):nullptr;
    if(!recognized || !recognized->is_string() || recognized->as_string().size()>120000)
        throw std::runtime_error("识字结果格式错误或过大。");
    return {{"text",recognized->as_string()}};
}
}
