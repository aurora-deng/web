# NEBULA Companion 3.8.2-rc.1 · Windows 便携候选

将压缩包解压到自己的专用目录。需要 Windows 10/11 x64、已安装的 WebView2 Runtime 和 Python 3.11 或更高版本。软件不会自动下载依赖；完整账号功能还需要可连接的 NEBULA HTTPS 后端。本包未进行 Windows 代码签名。

在解压目录运行以下命令，替换尖括号内的路径和服务地址。启动前先正常关闭已有 NEBULA 窗口；再次启动只会唤起已有实例，不能替已有进程改变启动参数。

```powershell
python .\run_desktop.py --binary '<解压目录>/nebula_companion.exe' --frontend '<解压目录>/frontend/phase11' --data-dir '<已有或新建的NEBULA专用私人目录>' --server '<服务器主机名>' --tls-port '<HTTPS端口>' --check
```

检查返回 `passed: true` 后去掉 `--check` 启动。当前运行此脚本的 Python 会明确传给桌面程序，也可以用 `--python '<已有Python.exe绝对路径>'` 选择解释器。Office 文档工具使用标准库；MATLAB 等工具仍需要各自已经配置好的依赖。检查通过只代表文件齐备，工具连接和具体操作仍在登录后的「设置 → MCP 管理」确认。

如果原服务使用已核对的回环转发，保留其 `--connect-host 127.0.0.1 --certificate-sha256 '<已核对的64位证书指纹>'` 参数。不要忽略证书错误；本包不会建立或续开任何转发。开发预览的限时地址和证书不会写入发布包。

选择原专用私人目录可保留原账号资料；选择新目录会建立独立空白环境。包内不包含账号、Cookie、简历、聊天、浏览器资料、日志或数据库，也不会自动导入日常浏览器资料。升级前可自行备份原专用目录。

求职页内嵌招聘浏览器包含自己的招聘助手 3.28.1。推荐、已投、收藏、公司和简历分区显示；普通浏览与插件操作分别启用。原一键搜索、筛选、沟通投递、附件和回复轮询流程保留；低分和硬条件不合格岗位会从候选区清理。真实投递须核对岗位、收件对象、内容和附件；当前版本尚未完成真实首联、附件及回复链的完整验收。

压缩包中的 `release-manifest.json` 列出版本、对应源码提交和每个运行文件的 SHA-256。新版候选还包含不带本机路径的 `build-receipt.json` 和独立 SHA-256 文件；发布前必须由独立验包程序从新目录解包，并通过启动器只检查模式。旧 schema 1 包可显式读取，但不能通过新版发布检查。完整状态与未通过项见 [Function3.8.2-rc.1 候选说明](../releases/function3.8.2-rc.1.md)。

候选打包和验包命令（开发者使用，已有依赖）：

```powershell
python scripts/client/package_desktop.py --staged <构建目录> --binary <构建目录>/nebula_companion.exe --revision <40位源码SHA> --build-receipt <构建目录>/build-receipt.json --output <新文件名>.zip
python scripts/client/verify_desktop.py <新文件名>.zip --revision <同一源码SHA> --extract <全新目录> --report <验包报告>.json
```

此检查不会启动桌面、连接后端或访问摄像头。它也不证明 WebView2 Runtime 已安装、全部 MCP 工具可用或真实视频已验收。
