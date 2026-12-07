# Function3.8.1：桌面内嵌浏览器与前端体验

本分支交付新版半透明界面、工具目录恢复、账号隔离的 AI 权限与角色，以及 Windows 桌面的只读 BOSS 内嵌浏览器。工作流仍保存为本机草稿，尚未接入真实 DAG 执行、自动投递或机器人控制。

## 已实现

- 复用现有 WebView2：内嵌浏览器资料按服务站点和 NEBULA 账号隔离，导航、关闭和账号变化使旧读取失效。仅接收固定读取命令，网站不获得桌面消息桥。
- 只读岗位适配器过滤隐藏字段、按有效岗位去重，移除链接查询信息，限制字段及返回体大小，并完整保留 Unicode 字符。空正文提示等待后重试。
- 可视化草稿支持拖动、连线与参数编辑；连线跟随拖动，阻止循环和重复标识，损坏草稿不被自动覆盖。
- 新界面在启动时确定目标页面，学习工作区就绪后再显示；保留原动态背景，工具目录区分登记、可用和缺少依赖。
- AI 权限与角色按账号和入口保存，并作用于请求及工具操作；原生与网页上下文均排除未完成的问答对。
- 演示数据通过显式追加入口导入，重复追加不产生重复记录。

## 构建与检查

依赖须预先准备，不自动下载安装 SDK、浏览器、模型或运行时。服务地址通过参数配置，桌面默认主机为 `localhost`，保留 HTTPS、证书指纹和账号校验。

```text
python scripts/client/build_windows.py --boost-root <已批准的Boost目录> --webview-sdk <已批准的WebView2-SDK目录> --configuration debug
python scripts/project/ci_checks.py source
node tests/function3/frontend/embedded_browser_browser.cjs
node tests/function3/frontend/ui_v5_browser.cjs
node tests/project/ui_v5_observer_browser.cjs
```

浏览器检查只使用一次性资料目录和本机合成页面，退出时只处理自己创建的进程。可通过 `CHAT_TEST_BROWSER` 指定已安装的 Chromium 浏览器。原生内嵌浏览器夹具见 `tests/client/embedded_browser_native.py`，测试结果写入被忽略的构建目录。

## 验收边界

已保存的候选验证包括 182 项前端测试、21 项实际 Edge 检查、16 项真实 WebView2 检查，以及 19 项加密服务和 26 项浏览器端到端检查。原生进程、ONNX 推理与 Observer 视图另有前轮证据；不把这些历史结果作为本次全量重新执行的结论。

真实 BOSS 登录、验证码和实际岗位读取仍需人工验收。通过后才进入工作流执行与审批接入；当前没有自动发送、简历上传或投递命令。Ollama 内存问题与当前测试账号的演示导入继续暂缓。VizTracer 风格的 C++ 调用树、Chrome Trace 导出和 Fleet/EmbodyAgent 控制仍待后续阶段。

本分支为开发代码，未交付签名安装包，也不代表生产部署完成。机器路径、测试账号、私钥、浏览器资料与本地规划输入不随发布提交上传。
