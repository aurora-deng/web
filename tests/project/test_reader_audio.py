from argparse import Namespace
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
import wave

from tools.voice.reader_audio import render


def write_wave(file):
    with wave.open(str(file), 'wb') as wav:
        wav.setparams((1, 2, 8000, 0, 'NONE', ''))
        wav.writeframes(bytes(48_000))


class ReaderAudioTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for name in ('infer/cli.py', 'GPT_SoVITS/inference_cli.py', 'voice.pth', 'voice.ckpt', 'note.txt'):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('fixture', encoding='utf-8')
        self.audio = self.root / 'input.wav'
        self.output = self.root / 'result.wav'
        write_wave(self.audio)

    def args(self, engine):
        model = self.root / 'voice.pth'
        note = self.root / 'note.txt'
        return Namespace(engine=engine, consent=True, engine_root=self.root, engine_python=Path(sys.executable),
                         output=self.output, audio=self.audio, model=model, gpt_model=self.root / 'voice.ckpt',
                         sovits_model=model, reference_text=note, text=note, reference_language='中文', language='英文')

    def test_rvc_and_gpt_produce_valid_wav_via_their_own_command_contracts(self):
        for engine in ('rvc', 'gpt-sovits'):
            with self.subTest(engine=engine):
                args = self.args(engine)
                args.output = self.root / f'{engine}.wav'

                def fake_run(command, **options):
                    self.assertEqual(options['cwd'], self.root.resolve())
                    self.assertEqual(options['env']['HF_HUB_OFFLINE'], '1')
                    self.assertEqual(options['timeout'], 180)
                    if engine == 'rvc':
                        self.assertEqual(command[1:3], [str(self.root.resolve() / 'infer/cli.py'), '--model'])
                        self.assertIn('--input', command)
                        self.assertEqual(command[-2], '--output')
                        output = Path(command[-1])
                    else:
                        self.assertEqual(command[1:3], ['-m', 'GPT_SoVITS.inference_cli'])
                        self.assertIn('--ref_audio', command)
                        self.assertEqual(command[-2], '--output_path')
                        output = Path(command[-1]) / 'output.wav'
                    write_wave(output)

                self.assertEqual(render(args, run=fake_run), args.output.resolve())
                self.assertEqual(args.output.read_bytes(), self.audio.read_bytes())
                self.assertFalse(any(self.root.glob('.reader-audio-*')))

    def test_requires_consent_and_leaves_existing_output_intact(self):
        args = self.args('rvc')
        args.consent = False
        unexpected = lambda *_args, **_kwargs: self.fail('engine must not be invoked')
        with self.assertRaisesRegex(ValueError, '授权'):
            render(args, run=unexpected)
        args.consent = True
        self.output.write_bytes(b'existing')
        with self.assertRaisesRegex(ValueError, '输出'):
            render(args, run=unexpected)
        self.assertEqual(self.output.read_bytes(), b'existing')

    def test_failure_leaves_no_wav_or_temporary_input(self):
        def fake_run(command, **_options):
            Path(command[-1]).write_bytes(b'partial fixture')
            raise subprocess.TimeoutExpired(command, 180)

        with self.assertRaises(subprocess.TimeoutExpired):
            render(self.args('rvc'), run=fake_run)
        self.assertFalse(self.output.exists())
        self.assertFalse(any(self.root.glob('.reader-audio-*')))


if __name__ == '__main__':
    unittest.main()
