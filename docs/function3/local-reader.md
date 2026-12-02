# 本地阅读与听书首版

工具箱 `/phase11/tools/` 支持临时导入不超过 1 MB、100 万字符、300 章的 TXT 或 Markdown，超限会拒绝。按标题或“第 N 章”分章，以纯文本显示。页面选择浏览器声明为本地的系统语音，支持 0.8 至 1.5 倍语速，朗读可随时停止。导入内容保留在页面内存。

「生成专题读物草稿」接受主题、目标读者和专业方向，通过浏览器请求本机 Ollama。已有阅读文件不会加入请求。结果经过章节格式检查后进入同一个阅读器，可下载 Markdown 或直接朗读。实际使用需要本机模型及浏览器来源许可。

## 本机生成音频

生成后的 PCM WAV 可在「本地阅读与听书 → 播放本机生成的音频」选择并播放。WAV 留在浏览器，切换到系统朗读时会暂停 WAV；开始 WAV 播放时会停下系统朗读。

- **GPT-SoVITS** 用已授权的参考 WAV、参考文字、待朗读文字和权重生成音频。命令入口为 `python -m tools.voice.reader_audio gpt-sovits --help`。需要支持 `GPT_SoVITS.inference_cli` 的完整安装。[GPT-SoVITS 官方命令入口](https://github.com/RVC-Boss/GPT-SoVITS/blob/main/GPT_SoVITS/inference_cli.py)
- **RVC** 输入已有 PCM WAV，用已授权的 RVC 权重转换音色。命令入口为 `python -m tools.voice.reader_audio rvc --help`。需要支持 `infer/cli.py` 的完整安装。[RVC 官方命令说明](https://github.com/RVC-Project/Retrieval-based-Voice-Conversion-WebUI/blob/main/docs/en/cli.md)

两种命令都要求明确指定本机引擎目录、已有解释器、素材和输出，并用 `--consent` 确认用途。工具设置常见模型解析器的离线选项，人声、权重和依赖由用户核对授权及来源。输出上限为 48 MiB，推理超时为 180 秒，指定的同名成品已有时会拒绝覆盖。

当前用合成 PCM WAV 验证了两个引擎的参数合同、失败清理及输出保护。真实引擎、权重、声音许可和音质仍需验收。

## Windows 真机验收准备

当前 Windows 识别到 AMD Radeon 780M。RVC 可从官方 `2.3.260718` 的 AMD/Intel 发行包开始，下载页标注 5.58 GB 并公布 SHA-256。RVC 还需要一份明确获准使用、与引擎匹配的音色权重。先在独立目录验证短 WAV，再记录输出时长、噪声和实时率（生成耗时除以成品时长）。[RVC 发行说明](https://github.com/RVC-Project/Retrieval-based-Voice-Conversion-WebUI/releases) · [AMD/Intel 包与摘要](https://huggingface.co/lj1995/VoiceConversionWebUI/blob/main/RVC20260718AMD_Intel.7z)

GPT-SoVITS 优先按官方 Windows CPU 路径选独立 Python 环境，只核对文本朗读所需的权重，另查参考音频许可。官方旧版 Windows 整合包为 6.75 GB。它与当前 CLI 的兼容性需要核对后才能选用。两个引擎分开验收，先运行一段获准短样本，再接回工具箱播放。下载前固定源码、依赖和每个模型的版本、许可证、位置与大小；整合包和解压目录并存时需分别计入占用。撤回时只移除各自的测试目录，保留用户的原始音频。[GPT-SoVITS Windows 安装](https://github.com/RVC-Boss/GPT-SoVITS#installation) · [Windows 包信息](https://huggingface.co/lj1995/GPT-SoVITS-windows-package/blob/main/GPT-SoVITS-v3lora-20250228.7z)
