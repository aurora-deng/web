# Companion MCP 工具

从已登录 NEBULA 的 Windows 本机入口打开「设置 → MCP 管理」，或在小研输入区点「+ → MCP 工具」。已运行的操作可以在「任务与回执」继续查看。网页与小研使用相同的服务目录、授权和执行接口。

## 内置工具

- **MATLAB 多项式** 接受有限数值系数与取样区间，调用本机 MATLAB Engine 求根、取样和绘图。回执提供结构化 JSON、PNG 和同参数 MATLAB 脚本。配置的 Python 环境需提供与 MATLAB 版本相符的 Engine。
- **合规单页采集** 复用项目采集器。需要填写目标公网 HTTPS URL、批准的精确域名，并确认已核对站点条款和许可。采集器核对 TLS、robots.txt 和间隔，回传脱敏文字。选择 Scrapling 时须具备项目已登记的版本。
- **本机资料库** 在显式登记的固定磁盘目录内列出并读取单个 TXT、Markdown、DOCX 或 XLSX。回执可在再次确认后保存为私人资料，检索授权继续由私人资料设置管理。
- **Office 文档** 生成可下载的 DOCX 和 XLSX。工具生成独立文件，原文编辑由用户在 Office 中完成。
- **本机页面验收** 使用用户预先登记的 Node、Playwright 库入口和 Chromium 浏览器程序。打开隔离页面后通过 CDP 读取标题和前 40 个可访问节点。页面与资源限于 Windows 的 `127.0.0.1:18090`，会拦截第三方资源、重定向、WebSocket 和写入请求。

内置工具提供表单，Excel 和通用工具提供 JSON 输入。Windows 构建将协议脚本与内置工具文件放在可执行文件旁的 `mcp-runtime` 目录。运行客户端时，使用已有的 `--python` 配置指定本机 Python。研途 Windows OCR 使用可执行文件旁的 `ocr_attachment.ps1`，沿用 Windows 策略与已安装的 OCR 语言。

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

stdio 用 UTF-8 换行分隔 JSON-RPC。Streamable HTTP 向固定 HTTPS 端点 POST，接受 JSON 和伴随本次请求的 SSE 回执，沿用系统信任链和端点会话。收到 SSE 事件编号后，断线时在同一会话发送带原编号的 GET，最多续接三次，并遵守服务端给出的等待时间。写入请求只发一次。远端 OAuth 和跨客户端重启恢复待接入。 [MCP 传输规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) · [MCP 工具规范](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

## 调用权限与回执

1. 用户确认连接已登记服务后读取工具目录。可执行工具与影响范围来自本机登记。
2. 单工具授权绑定当前站点、账号、客户端会话，有效期 120 秒。每次执行均先预览参数，确认绑定预览号、参数摘要和工具定义版本。
3. 同一预览重复确认查询原回执。任务通过本机队列运行，支持取消、撤销授权和删除已结束的本机回执。写操作被打断时标记为待核对，由原服务确认最终结果。
4. SQLite 回执含任务状态和用户访问的结果，保存在当前本机私有目录。小研只有在用户点击「引用文字到小研」后才把可见结果填入草稿。发送草稿仍使用小研原有的数据范围确认。
5. 「停止全部 MCP 操作」会撤销临时授权并请求停止当前账号的任务。单工具连续失败两次后暂停五分钟。独立审计记录账号摘要、服务、工具、参数摘要、时间、耗时和结果状态。移除业务回执仍保留审计记录。
6. 浏览器刷新回执遇到临时断线时会保留已显示的结果并逐步延长查询间隔。确认响应丢失时可以按原编号查询，用户在预览期内可用同一编号确认。原编号只能生成一条任务。远端写入的结果仍未知时，回执会标记待核对。

真实 MATLAB、MCP 服务、Office 打开生成文件和 Windows OCR 留待本机联调。外部网页自动投递、网页 AI、Overleaf 和 Office 原文编辑仍待接线。
