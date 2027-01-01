# Companion MCP 工具

2026-12-17更新：已补充配套桌面启动器，明确传入当前选用的 Python，并在启动前检查全部 MCP 文件；构建会将启动器放入运行目录。实际客户端 HTTP → MCP → 自有 Office stdio 链路通过27项合成账号检查，覆盖文档生成、单次授权、重复确认、账号隔离和重启回执。旧预览进程未自动替换，当前测试账号的在线复验仍待恢复测试服务。真实 MATLAB、外部 MCP 和全业务验收仍需逐项完成，见[总体核对](function381-capability-audit-20261215.md)。

从已登录 NEBULA 的 Windows 本机入口打开「设置 → MCP 管理」，或在小研输入区点「+ → 工具目录」。工具箱、命令面板与小研复用同一三通道目录；点击条目仅打开详情。已运行的操作可以在「任务与回执」继续查看。

## 内置工具

- **MATLAB 多项式** 接受有限数值系数与取样区间，调用本机 MATLAB Engine 求根、取样和绘图。回执提供结构化 JSON、PNG 和同参数 MATLAB 脚本。配置的 Python 环境需提供与 MATLAB 版本相符的 Engine。
- **合规单页采集** 复用项目采集器。需要填写目标公网 HTTPS URL、批准的精确域名，并确认已核对站点条款和许可。采集器核对 TLS、robots.txt 和间隔，回传脱敏文字。选择 Scrapling 时须具备项目已登记的版本。
- **本机资料库** 在显式登记的固定磁盘目录内列出并读取单个 TXT、Markdown、DOCX 或 XLSX。回执可在再次确认后保存为私人资料，检索授权继续由私人资料设置管理。
- **Office 文档** 使用项目自有的标准库 OOXML 实现生成可下载的 DOCX 和 XLSX，无须安装 Office 或额外的文档生成包。原文编辑由用户在自己的文档软件中完成。
- **本机页面验收** 使用用户预先登记的 Node、Playwright 库入口和 Chromium 浏览器程序。打开隔离页面后通过 CDP 读取标题和前 40 个可访问节点。页面与资源限于 Windows 的 `127.0.0.1:18090`，会拦截第三方资源、重定向、WebSocket 和写入请求。

内置工具提供表单，Excel 和通用工具提供 JSON 输入。Windows 构建将协议脚本与内置工具文件放在可执行文件旁的 `mcp-runtime` 目录。运行客户端时，使用已有的 `--python` 配置指定本机 Python。研途 Windows OCR 使用可执行文件旁的 `ocr_attachment.ps1`，沿用 Windows 策略与已安装的 OCR 语言。

推荐使用配套的 `run_desktop.py`，按[便携版启动说明](companion-portable.md)先运行 `--check`。检查不会启动程序、连接工具或写入私人目录；它只核对选定的程序、解释器和配套文件。再次运行不会给已打开的实例补上启动参数，必须先保存工作并正常关闭旧窗口。

`GET /api/local/assistant/mcp` 现在返回非敏感的 `configurationStatus`：`python-not-configured`、`python-unavailable`、`runtime-missing`、`no-services` 或 `configured`。已有 MCP 管理页通过 `configurationWarning` 展示具体启动问题，不输出私人目录。`configured` 仅代表本机运行组件可调用，服务仍需显式连接，各工具依赖也仍需检查。

中文路径下可从项目根目录运行相对路径构建脚本。将下列占位目录替换为机器已配置的 Boost 1.92.0 目录，产物位于 `build-client/debug/companion-only`。

```powershell
python -B scripts/client/build_windows.py --build-only --configuration debug --boost-root '<Boost 1.92.0 路径>'
```

## 登记自有服务

本机运营者可通过 `--mcp-config` 指定一份审核过的绝对路径 JSON。登记只描述可执行文件或 HTTPS 端点、启动参数和明确的工具白名单。以下为格式示例。

```json
{
  "servers": [
    {
      "id": "local-reference",
      "label": "本机资料目录",
      "group": "study",
      "transport": "stdio",
      "program": "D:/approved/reference-server.exe",
      "args": [],
      "tools": [{"name": "find_title", "effect": "read"}]
    },
    {
      "id": "public-catalog",
      "label": "公开目录",
      "transport": "https",
      "url": "https://mcp.example.org/mcp",
      "tools": [{"name": "get_catalog", "effect": "read"}]
    }
  ]
}
```

可在该 JSON 的顶层增加 `documentDirectory`，填写专用本机资料目录的绝对路径。登记后需重新启动本机客户端。工具只列此目录的直接子文件，限文件类型、大小和数量。隐藏、系统、重解析与多硬链接文件会被拒绝。

`browserInspection` 是可选的本机验收登记。字段 `node` 与 `browser` 分别填写获准的现有可执行文件路径，`playwright` 填写现有 Playwright 库的 JS 入口。所选 Playwright 需支持浏览器上下文的 WebSocket 路由与 CDP 会话。该工具只对登记后显式授权的页面读取得出回执。 [Playwright 请求路由与重定向](https://playwright.dev/docs/api/class-route#route-fetch) · [浏览器上下文与 CDP](https://playwright.dev/docs/api/class-browsercontext#browser-context-new-cdp-session)

分组可选 `study`、`career`、`data` 或 `system`，默认 `system`。第三方登记不能把自己设为可信内置工具。

stdio 用 UTF-8 换行分隔 JSON-RPC。Streamable HTTP 向固定 HTTPS 端点 POST，接受 JSON 和伴随本次请求的 SSE 回执，沿用系统信任链和端点会话。收到 SSE 事件编号后，断线时在同一会话发送带原编号的 GET，最多续接三次，并遵守服务端给出的等待时间。初始化遭遇 400、404 或 405 时兼容同源旧 HTTP+SSE；工具调用失败不触发切换或重放。远端 OAuth 和跨客户端重启恢复待接入。 [MCP 传输规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) · [MCP 工具规范](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

## 调用权限与回执

1. 用户确认连接已登记服务后读取工具目录。可执行工具与影响范围来自本机登记。
2. 单工具授权绑定当前站点、账号、客户端会话、配置与工具定义。提供单次许可、最长两小时的只读会话许可，以及仅限可信内置只读工具的长期许可。写操作只允许单次许可。每次执行仍先预览并确认参数；预览最长有效 120 秒，单次许可在提交后消耗。
3. 同一预览重复确认查询原回执。任务通过本机队列运行，支持取消、撤销授权和删除已结束的本机回执。写操作被打断时标记为待核对，由原服务确认最终结果。
4. SQLite 回执含任务状态和用户访问的结果，保存在当前本机私有目录。小研只有在用户点击「引用文字到小研」后才把可见结果填入草稿。发送草稿仍使用小研原有的数据范围确认。
5. 「停止全部 MCP 操作」会撤销包括长期许可在内的全部授权，并请求停止当前账号的任务。单服务连续失败三次后暂停自动尝试 30 秒。独立审计记录账号摘要、服务、工具、时间、耗时和结果状态，新增记录不保存参数或参数摘要。移除业务回执仍保留审计，审计保留 90 天。
6. 浏览器刷新回执遇到临时断线时会保留已显示的结果并逐步延长查询间隔。确认响应丢失时可以按原编号查询，用户在预览期内可用同一编号确认。原编号只能生成一条任务。远端写入的结果仍未知时，回执会标记待核对。
7. 单服务并发 1、全局执行最多 4。读超时默认 30 秒，写默认 120 秒；取消或超时清理自建进程树。结果上限 1 MiB，超过后返回有效 JSON 与截断标记，不能把损坏的 JSON 前缀当作结果。

外部本机程序沿用当前 Windows 用户权限。上述限制不等于操作系统沙箱，也无法完整限制外部程序自行联网。真实外部服务接入仍需单独授权与验收。

本批已用项目自有 Office stdio 进程生成合成 DOCX/XLSX 并核对内容，尚未操作实际 Office 窗口。真实 MATLAB、外部 MCP 与其他原有联调条件分项保留，详见 [本轮开发记录](next-plan-development-report.md)。

MATLAB 工具清单检查只在配置的 Python 中定位 Engine 模块。执行计算仍须 Engine 正常加载并通过 MATLAB 许可检查。桌面候选验收覆盖 Engine 缺失时拒绝授权，以及在真实 MCP 调用中拒绝采集本机测试地址。网页采集的拒绝回执与公网正文读取分开记录。
