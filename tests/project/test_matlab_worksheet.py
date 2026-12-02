import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from tools.matlab.worksheet import WorksheetError, calculate, validate_worksheet


class FakeEngine:
    def __init__(self):
        self.calls = []

    def polyval(self, coefficients, xs):
        self.calls.append('polyval')
        return [xs[0] ** 2 - 3 * xs[0] + 2, xs[1] ** 2 - 3 * xs[1] + 2]

    def roots(self, coefficients):
        self.calls.append('roots')
        return [1.0, 2.0]

    def figure(self, *args):
        self.calls.append('figure')
        return 'fig'

    def plot(self, *args, **kwargs):
        self.calls.append('plot')

    def grid(self, *args, **kwargs):
        self.calls.append('grid')

    def xlabel(self, *args, **kwargs):
        self.calls.append('xlabel')

    def ylabel(self, *args, **kwargs):
        self.calls.append('ylabel')

    def saveas(self, figure, path, kind, **kwargs):
        self.calls.append('saveas')
        Path(path).write_bytes(b'\x89PNG\r\n\x1a\n')

    def close(self, *args, **kwargs):
        self.calls.append('close')


class MatlabWorksheetTest(unittest.TestCase):
    def test_only_bounded_numeric_spec_is_accepted(self):
        for spec in ({'coefficients': [1, 'eval("delete")']},
                     {'coefficients': [1, 2], 'function': 'system'},
                     {'coefficients': [float('inf'), 2]},
                     {'coefficients': [0, 1]},
                     {'coefficients': [1, 2], 'samples': 10000}):
            with self.subTest(spec=spec), self.assertRaises(WorksheetError):
                validate_worksheet(spec)

    def test_matlab_engine_calls_are_fixed_and_result_is_bounded(self):
        engine = FakeEngine()
        result = calculate({'coefficients': [1, -3, 2], 'x_min': 0, 'x_max': 3, 'samples': 2},
                           engine, list)
        self.assertEqual(engine.calls, ['polyval', 'roots'])
        self.assertEqual(result['roots'], [{'real': 1.0, 'imag': 0.0}, {'real': 2.0, 'imag': 0.0}])
        self.assertEqual([point['y'] for point in result['points']], [2.0, 2.0])

    def test_plot_is_new_file_only(self):
        root = Path(__file__).resolve().parents[2] / 'build-function3'
        with TemporaryDirectory(dir=root) as folder:
            target = Path(folder) / 'plot.png'
            spec = {'coefficients': [1, -3, 2], 'samples': 2}
            result = calculate(spec, FakeEngine(), list, png=target)
            self.assertEqual(Path(result['plot']), target.resolve())
            self.assertEqual(target.read_bytes(), b'\x89PNG\r\n\x1a\n')
            with self.assertRaises(WorksheetError):
                calculate(spec, FakeEngine(), list, png=target)


if __name__ == '__main__':
    unittest.main()
