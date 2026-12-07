#include "WindowsDictation.h"
#include <windows.h>
#include <sapi.h>
#include <sphelper.h>
#include <chrono>
#include <cstring>
#include <memory>
#include <stdexcept>
namespace nebula::client {
namespace {
template<class T>struct Release {void operator()(T*value)const {if(value)value->Release();}};
template<class T>using ComPtr=std::unique_ptr<T,Release<T>>;
struct Apartment {
    HRESULT state=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    Apartment(){if(FAILED(state)&&state!=RPC_E_CHANGED_MODE)throw std::runtime_error("无法初始化本机听写");}
    ~Apartment(){if(SUCCEEDED(state))CoUninitialize();}
};
void checked(HRESULT result,const char*message){if(FAILED(result))throw std::runtime_error(message);}
ComPtr<ISpObjectToken> chineseEngine() {
    IEnumSpObjectTokens*enumerator=nullptr;
    checked(SpEnumTokens(SPCAT_RECOGNIZERS,L"Language=804;Vendor=Microsoft",nullptr,&enumerator),"无法读取已安装的本机中文听写引擎");
    ComPtr<IEnumSpObjectTokens> tokens(enumerator);ISpObjectToken*token=nullptr;ULONG count=0;
    if(tokens->Next(1,&token,&count)!=S_OK||!count)throw std::runtime_error("没有已安装的 Microsoft 本机中文听写引擎；不会自动下载或改用联网识别");
    return ComPtr<ISpObjectToken>(token);
}
std::string utf8(const wchar_t*text) {
    if(!text)return {};
    const auto size=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,text,-1,nullptr,0,nullptr,nullptr);
    if(size<1||size>32001)throw std::runtime_error("听写文字过长或无效");
    std::string result(static_cast<std::size_t>(size),'\0');
    checked(WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,text,-1,result.data(),size,nullptr,nullptr)?S_OK:E_FAIL,"听写文字无法转换");
    result.pop_back();return result;
}
unsigned little(std::span<const char>wave,std::size_t offset,unsigned bytes) {
    unsigned result=0;for(unsigned i=0;i<bytes;++i)result|=static_cast<unsigned>(static_cast<unsigned char>(wave[offset+i]))<<(i*8);return result;
}
struct EventGuard {
    SPEVENT event{};
    ~EventGuard(){if(event.elParamType==SPET_LPARAM_IS_OBJECT||event.elParamType==SPET_LPARAM_IS_TOKEN){if(event.lParam)reinterpret_cast<IUnknown*>(event.lParam)->Release();}
        else if(event.elParamType==SPET_LPARAM_IS_POINTER||event.elParamType==SPET_LPARAM_IS_STRING)CoTaskMemFree(reinterpret_cast<void*>(event.lParam));}
};
}
DictationCapability windowsDictationCapability() {
    try {Apartment apartment;auto token=chineseEngine();WCHAR*name=nullptr;
        if(SUCCEEDED(SpGetDescription(token.get(),&name))&&name){std::unique_ptr<WCHAR,decltype(&CoTaskMemFree)> text(name,CoTaskMemFree);return {true,utf8(name),{}};}
        return {true,"Microsoft SAPI 中文本机听写",{}};
    }catch(const std::exception&error){return {false,{},error.what()};}
}
std::string transcribeWindowsWave(std::span<const char>wave,const std::function<bool()>&cancelled) {
    if(wave.size()<46||wave.size()>44+16000*2*60||std::memcmp(wave.data(),"RIFF",4)||std::memcmp(wave.data()+8,"WAVEfmt ",8)||
       little(wave,4,4)!=wave.size()-8||little(wave,16,4)!=16||little(wave,20,2)!=1||little(wave,22,2)!=1||little(wave,24,4)!=16000||
       little(wave,28,4)!=32000||little(wave,32,2)!=2||little(wave,34,2)!=16||std::memcmp(wave.data()+36,"data",4)||
       little(wave,40,4)!=wave.size()-44||(wave.size()-44)%2)
        throw std::runtime_error("听写只接受最长 60 秒的 16 kHz 单声道 PCM16 WAV");
    if(cancelled&&cancelled())throw std::runtime_error("录音已取消");
    Apartment apartment;auto token=chineseEngine();ISpRecognizer*recognizerRaw=nullptr;
    checked(CoCreateInstance(CLSID_SpInprocRecognizer,nullptr,CLSCTX_INPROC_SERVER,IID_ISpRecognizer,reinterpret_cast<void**>(&recognizerRaw)),"无法启动本机听写引擎");
    ComPtr<ISpRecognizer> recognizer(recognizerRaw);checked(recognizer->SetRecognizer(token.get()),"本机中文引擎不可用");
    IStream*memoryRaw=nullptr;checked(CreateStreamOnHGlobal(nullptr,TRUE,&memoryRaw),"无法创建录音内存流");ComPtr<IStream> memory(memoryRaw);
    ULONG written=0;checked(memory->Write(wave.data()+44,static_cast<ULONG>(wave.size()-44),&written),"无法准备录音");
    if(written!=wave.size()-44)throw std::runtime_error("录音内存流不完整");
    LARGE_INTEGER zero{};checked(memory->Seek(zero,STREAM_SEEK_SET,nullptr),"无法读取录音内存流");
    ISpStream*streamRaw=nullptr;checked(CoCreateInstance(CLSID_SpStream,nullptr,CLSCTX_INPROC_SERVER,IID_ISpStream,reinterpret_cast<void**>(&streamRaw)),"无法创建本机音频流");ComPtr<ISpStream> stream(streamRaw);
    WAVEFORMATEX format{};format.wFormatTag=WAVE_FORMAT_PCM;format.nChannels=1;format.nSamplesPerSec=16000;format.nAvgBytesPerSec=32000;format.nBlockAlign=2;format.wBitsPerSample=16;
    // SAPI's documented WAVEFORMATEX format identifier; some MinGW import
    // libraries omit the external SPDFID_WaveFormatEx symbol.
    constexpr GUID waveFormat{0xc31adbae,0x527f,0x4ff5,{0xa2,0x30,0xf6,0x2b,0xb6,0x1f,0xf7,0x0c}};
    checked(stream->SetBaseStream(memory.get(),waveFormat,&format),"录音格式不受本机引擎支持");
    checked(recognizer->SetInput(stream.get(),TRUE),"无法将录音交给本机引擎");
    ISpRecoContext*contextRaw=nullptr;checked(recognizer->CreateRecoContext(&contextRaw),"无法创建听写会话");ComPtr<ISpRecoContext> context(contextRaw);
    checked(context->SetNotifyWin32Event(),"无法等待本机听写事件");
    const ULONGLONG interest=SPFEI(SPEI_RECOGNITION)|SPFEI(SPEI_END_SR_STREAM);
    checked(context->SetInterest(interest,interest),"无法监听听写结果");
    ISpRecoGrammar*grammarRaw=nullptr;checked(context->CreateGrammar(1,&grammarRaw),"无法创建听写语法");ComPtr<ISpRecoGrammar> grammar(grammarRaw);
    checked(grammar->LoadDictation(nullptr,SPLO_STATIC),"已安装引擎不支持自由中文听写");
    checked(grammar->SetDictationState(SPRS_ACTIVE),"无法启用听写");
    checked(recognizer->SetRecoState(SPRST_ACTIVE_ALWAYS),"无法开始转写");
    struct Stop {ISpRecognizer*value;~Stop(){value->SetRecoState(SPRST_INACTIVE_WITH_PURGE);}} stop{recognizer.get()};
    const auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(30);std::string result;
    for(;;) {
        if(cancelled&&cancelled())throw std::runtime_error("录音已取消");
        if(std::chrono::steady_clock::now()>=deadline)throw std::runtime_error("本机转写超时，录音未外发");
        const auto wait=WaitForSingleObject(context->GetNotifyEventHandle(),100);
        if(wait==WAIT_TIMEOUT)continue;if(wait!=WAIT_OBJECT_0)throw std::runtime_error("本机听写事件中断");
        for(;;) {
            EventGuard guard;ULONG count=0;checked(context->GetEvents(1,&guard.event,&count),"无法取得听写结果");if(!count)break;
            if(guard.event.eEventId==SPEI_END_SR_STREAM)return result;
            if(guard.event.eEventId==SPEI_RECOGNITION){
                auto*recognition=reinterpret_cast<ISpRecoResult*>(guard.event.lParam);WCHAR*textRaw=nullptr;
                checked(recognition->GetText(SP_GETWHOLEPHRASE,SP_GETWHOLEPHRASE,TRUE,&textRaw,nullptr),"无法读取听写文字");
                std::unique_ptr<WCHAR,decltype(&CoTaskMemFree)> text(textRaw,CoTaskMemFree);auto part=utf8(textRaw);
                if(result.size()+part.size()>32000)throw std::runtime_error("听写结果超过上限，原草稿保留");
                result+=part;
            }
        }
    }
}
}
