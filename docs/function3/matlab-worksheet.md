# 本机 MATLAB 多项式演示

工具箱 `/phase11/tools/` 现在可生成一个 `matlab-worksheet.json`，以及运行 `tools/matlab/worksheet.py` 的本机命令。功能只处理 1–7 次实系数多项式：调用固定的 `polyval` 求取样点、`roots` 求根；可选择生成曲线 PNG。输入采用严格数值 JSON，不接收 MATLAB 表达式、函数名、脚本或任意命令，不把题目发送到服务器。

```powershell
python -m tools.matlab.worksheet .\matlab-worksheet.json --png .\plot.png
```

`--png` 可省略。PNG 只创建新文件，已有文件不覆盖；JSON 结果输出到终端。运行环境必须先安装 MATLAB 和匹配的 MATLAB Engine for Python。本机未检测到这些组件，因此当前只通过假引擎契约测试，没有真实 MATLAB 计算/图像质量验收。后续如需解方程组、符号运算或远程算力，须分别增加受限操作类型和独立测试，不能开放任意 `eval`。

本轮工具详情位于 `/tools/matlab`。同时传入 `--result matlab-result.json --script worksheet.m` 会写入新的结果和演示脚本。工具详情可在本机读取结果 JSON 和曲线 PNG。导入结果不会把文档或图片传到服务器。
