"""Evaluate a bounded polynomial with MATLAB Engine; never eval user code.

Input JSON: {"coefficients": [1, -3, 2], "x_min": -5, "x_max": 5,
             "samples": 101}. Optional --png writes a new image only.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import json
import math
from pathlib import Path
import shutil
import tempfile


class WorksheetError(ValueError):
    """Input, environment or output contract failure."""


@dataclass(frozen=True)
class Worksheet:
    coefficients: tuple[float, ...]
    x_min: float
    x_max: float
    samples: int


def _number(value, name):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise WorksheetError(f'{name} 必须是有限数值')
    number = float(value)
    if abs(number) > 1_000_000:
        raise WorksheetError(f'{name} 超过数值上限')
    return number


def validate_worksheet(data):
    if not isinstance(data, dict) or set(data) - {'coefficients', 'x_min', 'x_max', 'samples'}:
        raise WorksheetError('只接受多项式系数和有限取样范围')
    raw = data.get('coefficients')
    if not isinstance(raw, list) or not 2 <= len(raw) <= 8:
        raise WorksheetError('系数必须是 2–8 个数值')
    coefficients = tuple(_number(value, '系数') for value in raw)
    if coefficients[0] == 0:
        raise WorksheetError('最高次系数不可为零')
    x_min = _number(data.get('x_min', -5), 'x_min')
    x_max = _number(data.get('x_max', 5), 'x_max')
    if x_min >= x_max or x_max - x_min > 10_000:
        raise WorksheetError('取样范围无效或过大')
    samples = data.get('samples', 101)
    if isinstance(samples, bool) or not isinstance(samples, int) or not 2 <= samples <= 501:
        raise WorksheetError('取样点数必须是 2–501 的整数')
    return Worksheet(coefficients, x_min, x_max, samples)


def _flat(value):
    if isinstance(value, (int, float, complex)):
        return [value]
    try:
        return [number for row in value for number in _flat(row)]
    except TypeError as error:
        raise WorksheetError('MATLAB 返回了非数值结果') from error


def _finite_complex(value):
    try:
        real, imag = float(value.real), float(value.imag)
    except (AttributeError, TypeError, ValueError) as error:
        raise WorksheetError('MATLAB 返回了非数值结果') from error
    if not math.isfinite(real) or not math.isfinite(imag):
        raise WorksheetError('MATLAB 返回了非有限结果')
    return {'real': real, 'imag': imag}


def calculate(spec, engine, double, *, png=None):
    worksheet = validate_worksheet(spec)
    xs = [worksheet.x_min + (worksheet.x_max - worksheet.x_min) * i / (worksheet.samples - 1)
          for i in range(worksheet.samples)]
    coefficients = double(list(worksheet.coefficients))
    y_values = _flat(engine.polyval(coefficients, double(xs)))
    roots = _flat(engine.roots(coefficients))
    if len(y_values) != len(xs) or len(roots) != len(worksheet.coefficients) - 1:
        raise WorksheetError('MATLAB 返回的点数或根数不匹配')
    ys = [_finite_complex(value) for value in y_values]
    if any(abs(value['imag']) > 1e-9 for value in ys):
        raise WorksheetError('实数取样返回了复数结果')
    result = {'operation': 'polynomial', 'coefficients': list(worksheet.coefficients),
              'roots': [_finite_complex(value) for value in roots],
              'points': [{'x': x, 'y': value['real']} for x, value in zip(xs, ys)],
              'engine': 'matlab', 'plot': None}
    if png is not None:
        path = Path(png)
        if path.suffix.lower() != '.png' or path.exists() or not path.parent.is_dir():
            raise WorksheetError('PNG 输出必须是尚不存在的 .png 文件，且父目录已存在')
        # Publish with create-only semantics; a competing file is never overwritten.
        with tempfile.TemporaryDirectory(prefix='nebula-matlab-', dir=path.parent) as folder:
            staged = Path(folder) / 'plot.png'
            figure = engine.figure('Visible', 'off')
            try:
                engine.plot(double(xs), double([value['real'] for value in ys]), nargout=0)
                engine.grid('on', nargout=0)
                engine.xlabel('x', nargout=0)
                engine.ylabel('y', nargout=0)
                engine.saveas(figure, str(staged), 'png', nargout=0)
            finally:
                engine.close(figure, nargout=0)
            if not staged.is_file():
                raise WorksheetError('MATLAB 未生成 PNG 文件')
            if staged.stat().st_size > 5_000_000 or staged.read_bytes()[:8] != b'\x89PNG\r\n\x1a\n':
                raise WorksheetError('MATLAB 生成的图片无效或超过 5 MB')
            try:
                with path.open('xb') as output, staged.open('rb') as source:
                    shutil.copyfileobj(source, output, length=64 * 1024)
            except FileExistsError as error:
                raise WorksheetError('PNG 输出文件已存在，拒绝覆盖') from error
            except OSError:
                if path.exists():
                    path.unlink()
                raise
        result['plot'] = str(path.resolve())
    return result


def matlab_script(worksheet):
    coefficients = ' '.join(format(value, '.17g') for value in worksheet.coefficients)
    return (
        f'coefficients = [{coefficients}];\n'
        f'x = linspace({worksheet.x_min:.17g}, {worksheet.x_max:.17g}, {worksheet.samples});\n'
        'y = polyval(coefficients, x);\n'
        'disp(roots(coefficients));\n'
        'figure; plot(x, y); grid on; xlabel("x"); ylabel("y");\n'
    )


def _output_path(path, extension):
    if path and (path.suffix.lower() != extension or path.exists() or not path.parent.is_dir()):
        raise WorksheetError(f'输出必须是尚不存在的 {extension} 文件，且父目录已存在')


def _write_text(path, data):
    if path:
        with path.open('x', encoding='utf-8') as output:
            output.write(data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path, help='本机 JSON 题目文件')
    parser.add_argument('--png', type=Path, help='可选的曲线 PNG 输出；拒绝覆盖已有文件')
    parser.add_argument('--result', type=Path, help='保存 JSON 计算结果，供工具页导入')
    parser.add_argument('--script', type=Path, help='保存使用同一参数的 .m 演示脚本')
    args = parser.parse_args()
    engine = None
    try:
        if args.input.stat().st_size > 16_384:
            raise WorksheetError('题目文件超过 16 KiB')
        _output_path(args.png,'.png')
        _output_path(args.result,'.json')
        _output_path(args.script,'.m')
        spec = json.loads(args.input.read_text(encoding='utf-8'))
        worksheet=validate_worksheet(spec)
        try:
            import matlab
            import matlab.engine
        except ImportError as error:
            raise WorksheetError('未找到 MATLAB Engine for Python；请安装与本机 MATLAB 版本相符的引擎') from error
        engine = matlab.engine.start_matlab()
        result = calculate(spec, engine, matlab.double, png=args.png)
        _write_text(args.script, matlab_script(worksheet))
        rendered=json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)
        _write_text(args.result, rendered + '\n')
        print(rendered)
    except (OSError, ValueError, TypeError) as error:
        parser.exit(2, f'已停止：{error}\n')
    finally:
        if engine is not None:
            engine.quit()


if __name__ == '__main__':
    main()
