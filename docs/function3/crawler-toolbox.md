# 受限网页采集工具库

工具箱可选择标准解析器或 Scrapling `0.5.2`（BSD-3-Clause）。Scrapling 仅解析已通过统一采集策略取得的 HTML。选择它需要本机已有获准版本，缺失或版本不一致会在发出网络请求前停止。项目继续默认使用 Python 标准库解析器。[Scrapling 官方解析入口](https://github.com/D4Vinci/Scrapling/blob/v0.5.2/scrapling/parser.py)

`tools/crawler/safe_fetch.py` 是独立的本机单网址工具。在 `/tools` 的「数据」分类打开「合规单页采集」，也可直达 `/tools/crawler`。页面生成本机命令。实际采集必须逐一指定精确域名并确认已核对目标站点条款与采集权限，例如：

```powershell
python -m tools.crawler.safe_fetch 'https://已获准域名.example/public/page' --allow-host '已获准域名.example' --ack-policy
```

在命令末尾添加 `--engine scrapling` 可选择 Scrapling。输出默认只到终端。指定 `--output` 时已有文件会保留。结果包含来源网址、UTC 时间、标题、限长文本、原响应哈希、robots 地址和使用的解析器。训练授权默认关闭，结果由用户决定是否入库。

安全边界：只接受公开 HTTPS/443 与显式批准的精确域名；DNS 结果必须全为公网地址并固定本次连接地址；TLS 验证开启；先读取 robots，不能确认就停止；至少等待 2 秒并遵守更长的 Crawl-delay；只采一页、最多 2 MB、最多 2 万字符；不跟随跳转、不自动重试、不使用账号/Cookie/代理，也不绕过验证码或反爬。文本中的邮箱和中国大陆手机号做基础脱敏，但**不能保证识别所有个人信息**，入库前仍需人工审阅。

站点服务条款、内容许可、访问权限和适用法律须分别核对。工具只适用于已获准的公开页面。已在独立环境安装 Scrapling 0.5.2，用真实解析器与合成 HTTP 响应验证标题、正文、脚本和样式排除、脱敏、robots 及限流。真实站点测试按明确的单 URL 授权执行。

2026 年 12 月 2 日按授权读取 W3C 文档许可页，使用相同的固定 DNS、TLS 校验、robots 和两秒等待路径。实际解析得到 5994 个字符，未达到截断上限。验收只留健康检查数据与 SHA-256。[W3C 验收页面](https://www.w3.org/copyright/document-license-2023/) · [robots 规则](https://www.w3.org/robots.txt)

## 从获准来源准备 RAG 预览

人工整理一个 JSON 数组，每条填写 `source_url`、原材料的 `source_sha256`、含时区的 `reviewed_at`、`license`、`permission_ref`、`title`、自行整理的 `summary` 和明确核对后的 `rag_allowed: true`。执行 `python -m scripts.ai.data.reviewed_sources reviewed.json --output rag-preview.json`，输出按摘要去重并保留所有来源。工具拒绝缺许可的条目及可识别的手机号、邮箱与证件号。预览不写入数据库，也不转为训练样本。
