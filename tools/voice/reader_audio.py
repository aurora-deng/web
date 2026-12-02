"""Local bridge from pre-installed voice engines to the reader's WAV input."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import subprocess
import tempfile
import wave


MAX_WAV_BYTES = 48 * 1024 * 1024
MAX_TEXT_CHARS = 2000
TIMEOUT_SECONDS = 180


def input_file(path: Path, extensions: tuple[str, ...]) -> Path:
    result = path.resolve(strict=True)
    if not result.is_file() or result.suffix.lower() not in extensions:
        raise ValueError(f'请选择允许的本机文件（{", ".join(extensions)}）')
    return result


def check_wav(path: Path, max_seconds: int) -> None:
    if path.stat().st_size > MAX_WAV_BYTES:
        raise ValueError('音频超过 48 MiB')
    try:
        with wave.open(str(path), 'rb') as audio:
            channels, width, rate, frames, *_ = audio.getparams()
            if not (1 <= channels <= 2 and 1 <= width <= 4 and 8000 <= rate <= 96000
                    and 0 < frames <= rate * max_seconds):
                raise ValueError('WAV 声道、采样率或时长超出范围')
            if len(audio.readframes(frames)) != frames * channels * width:
                raise ValueError('WAV 音频数据不完整')
    except (wave.Error, EOFError) as error:
        raise ValueError('请选择 PCM WAV 文件') from error


def check_text(path: Path) -> None:
    if path.stat().st_size > MAX_TEXT_CHARS * 4 + 3:
        raise ValueError('文本过长，请分段后重试')
    text = path.read_text(encoding='utf-8-sig').strip()
    if not text or len(text) > MAX_TEXT_CHARS:
        raise ValueError('请填写 1 至 2000 字符的 UTF-8 纯文本')


def render(args: argparse.Namespace, *, run=subprocess.run) -> Path:
    if not args.consent:
        raise ValueError('请先确认音色、参考音频和正文均有使用授权')
    root = args.engine_root.resolve(strict=True)
    executable = args.engine_python.resolve(strict=True)
    if not root.is_dir() or not executable.is_file():
        raise ValueError('请选择已安装引擎目录及其 Python 解释器')
    output_parent = args.output.parent.resolve(strict=True)
    output = output_parent / args.output.name
    if output.suffix.lower() != '.wav' or output.exists() or output.is_symlink():
        raise ValueError('输出必须是尚不存在的本机 .wav 文件')

    audio = input_file(args.audio, ('.wav',))
    if args.engine == 'rvc':
        check_wav(audio, 120)
        entrypoint = input_file(root / 'infer/cli.py', ('.py',))
        model = input_file(args.model, ('.pth',))
        command = [str(executable), str(entrypoint), '--model', str(model), '--input', str(audio),
                   '--index-rate', '0', '--f0-method', 'pm', '--format', 'wav']
    else:
        check_wav(audio, 30)
        entrypoint = input_file(root / 'GPT_SoVITS/inference_cli.py', ('.py',))
        gpt_model = input_file(args.gpt_model, ('.ckpt',))
        sovits_model = input_file(args.sovits_model, ('.pth',))
        reference = input_file(args.reference_text, ('.txt',))
        target = input_file(args.text, ('.txt',))
        check_text(reference)
        check_text(target)
        command = [str(executable), '-m', 'GPT_SoVITS.inference_cli', '--gpt_model', str(gpt_model),
                   '--sovits_model', str(sovits_model), '--ref_audio', str(audio), '--ref_text', str(reference),
                   '--ref_language', args.reference_language, '--target_text', str(target),
                   '--target_language', args.language]
    if not entrypoint.is_relative_to(root):
        raise ValueError('推理入口必须位于所选引擎目录中')

    # These settings keep the standard model resolvers in offline mode.
    environment = {name: os.environ[name] for name in ('PATH', 'SystemRoot', 'LANG', 'LC_ALL', 'CUDA_VISIBLE_DEVICES')
                   if name in os.environ}
    environment.update(HF_HUB_OFFLINE='1', HF_HUB_DISABLE_TELEMETRY='1', TRANSFORMERS_OFFLINE='1',
                       GRADIO_ANALYTICS_ENABLED='False', PYTHONNOUSERSITE='1')
    with tempfile.TemporaryDirectory(prefix='.reader-audio-', dir=output_parent) as temporary:
        environment.update(TEMP=temporary, TMP=temporary, TMPDIR=temporary)
        wav = Path(temporary) / 'output.wav'
        output_argument = ['--output', str(wav)] if args.engine == 'rvc' else ['--output_path', temporary]
        run(command + output_argument, cwd=root, env=environment, timeout=TIMEOUT_SECONDS, check=True,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if not wav.is_file() or wav.is_symlink():
            raise ValueError('引擎未返回有效的本机 WAV')
        check_wav(wav, 600)
        os.link(wav, output)
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description='调用已安装的语音推理引擎，生成可回到听书页播放的 WAV')
    engines = parser.add_subparsers(dest='engine', required=True)
    rvc = engines.add_parser('rvc', help='转换已有 WAV 的音色')
    gpt = engines.add_parser('gpt-sovits', help='用带参考音频的 GPT-SoVITS 生成朗读')
    for engine in (rvc, gpt):
        engine.add_argument('--engine-root', type=Path, required=True)
        engine.add_argument('--engine-python', type=Path, required=True)
        engine.add_argument('--audio', type=Path, required=True, help='RVC 的原录音或 GPT-SoVITS 的参考录音')
        engine.add_argument('--output', type=Path, required=True)
        engine.add_argument('--consent', action='store_true', help='确认声音、权重和文本的使用授权')
    rvc.add_argument('--model', type=Path, required=True)
    gpt.add_argument('--gpt-model', type=Path, required=True)
    gpt.add_argument('--sovits-model', type=Path, required=True)
    gpt.add_argument('--reference-text', type=Path, required=True)
    gpt.add_argument('--text', type=Path, required=True)
    gpt.add_argument('--reference-language', choices=('中文', '英文', '日文'), default='中文')
    gpt.add_argument('--language', choices=('中文', '英文', '日文', '中英混合', '日英混合', '多语种混合'), default='中文')
    try:
        render(parser.parse_args())
    except (subprocess.TimeoutExpired, subprocess.CalledProcessError):
        parser.exit(2, '引擎未能按时完成，请检查引擎版本、授权模型和离线资源。\n')
    except OSError:
        parser.exit(2, '无法读取所选文件或保存 WAV，请检查本机路径、文件系统及写入权限。\n')
    except ValueError as error:
        parser.exit(2, f'{error}\n')
    print('已生成 WAV。可回到本地阅读与听书选择该文件。')


if __name__ == '__main__':
    main()
