# CentOS 9 兼容构建与 Redis · 已批准执行方案

## 当前状态与批准边界

2026-12-18 已批准的范围仅为固定镜像拉取及基础清点。源码 `e6a4131` 的[实际运行](https://github.com/aurora-deng/web/actions/runs/50304772524)确认 x86_64、glibc 2.34；没有安装 RPM、启动服务或挂载项目。`buildReady:false` 不代表兼容构建通过。

用户已在2026-12-18明确回复“同意，继续”，批准本方案范围。本文是批准范围，实际安装与测试结果仍以运行报告为准；Windows、原虚拟机和生产数据库均不安装、不迁移、不启停。虚拟机最终验收及真实媒体另行准入。

## 固定环境与依赖

沿用已核验镜像：

`quay.io/centos/centos@sha256:b33c02027732769fe042ef2c4b9ae7ba3f60bd9c04cc4bc0bae4ab99b25c9da9`

仅在一次性 GitHub Ubuntu 托管机上的该 Linux x86_64 容器构建。RPM 来源为 CentOS 官方 BaseOS/AppStream/CRB；只有 libsodium 与 GTest 使用 Fedora 官方 EPEL 9。启用 PostgreSQL 16 模块仅发生在临时容器，不修改宿主的软件源。

| 直接依赖 | 固定版本 | 用途 | 许可 |
|---|---|---|---|
| gcc-c++ / gcc / libstdc++-devel | 11.5.0-17.el9 | C++20 编译与标准库 | GPL 及 GCC 运行库例外，以对应 RPM 为准 |
| cmake / cmake-data / cmake-filesystem | 3.31.8-3.el9 | CMake 与 CTest | BSD-3-Clause 等，以对应 RPM 为准 |
| make | 4.3-8.el9 | 已有 Unix Makefiles 构建 | GPL-3.0-or-later |
| pkgconf-pkg-config | 1.7.3-10.el9 | 查找开发库 | ISC |
| python3.11 / python3.11-libs | 3.11.13-10.el9 | 复用项目验收脚本，独立命令不替换系统 Python | Python/PSF |
| openssl-devel | 3.5.10-1.el9 | TLS、凭据与测试证书 | Apache-2.0 |
| libnghttp2-devel | 1.43.0-8.el9 | 项目现有 HTTP/2 编译与协议测试 | MIT |
| libpq-devel / libpq | 13.23-1.el9 | PostgreSQL C 客户端接口 | PostgreSQL |
| postgresql / postgresql-server | 16.15-1.module_el9+1456+a04d993c | 合成数据库迁移、业务与信令测试 | PostgreSQL |
| redis | 6.2.24-1.el9 | 独立临时 RESP 协议验收 | BSD-3-Clause |
| libsodium-devel / libsodium | 1.0.18-9.el9 | 使用 EPEL 的安全修订版进行真实凭据测试 | ISC 等，以对应 RPM 为准 |
| gtest-devel / gtest / gmock | 1.11.0-1.el9 | 注册及执行真实 C++ 用例 | BSD-3-Clause/Apache-2.0 |
| curl/libcurl 源码 | 8.24.0 | 满足现有 CMake 的 CURL >= 8.0 与真实 HTTP/OTLP 请求 | curl license |

现有系统 libcurl 7.76.1 不满足 `CMakeLists.txt` 的最低版本。拟在临时构建目录独立构建 libcurl 8.24.0；不替换系统 curl/libcurl，不修改全局库路径，不关闭项目 HTTP/2。仅启用所需 HTTP/HTTPS、OpenSSL 和 HTTP/2；其余可选协议或压缩库不额外安装。独立库通过项目已有显式前缀接入，并由运行包记录对应许可和库摘要。

curl 官方 GitHub Release 源归档为 3,043,492 字节，SHA-256：

`fc2186817a3966cc99567da5d7284bcd5ed0538d654a634f666ebeeeebe4b174`

下载后先核对长度、摘要与路径条目，再允许在临时容器构建，不执行远程管道脚本。RPM 下载与安装前保留解析得到的完整包版本、摘要和许可清单，并检查官方签名；必需传递依赖限于这些直接依赖的依赖闭包，禁止整机升级、删除已安装包、模型/音视频 SDK、推荐软件或测试无关工具。固定包缺失、签名失败、要求替换核心基础包或超预算即失败，不静默换版本或软件源。

## 操作和数据范围

1. 先完成依赖获取阶段，写入固定环境与包清单。此阶段不挂载项目源码、账号资料、密钥或数据库；容器内的 root 仅供 RPM 安装，不使用特权容器、宿主 PID/网络或 Docker 套接字挂载。
2. 依赖阶段结束后，构建与测试作为非 root 运行。仅把已审核源码快照和专用输出目录传入；不带 `.git` 凭据、浏览器资料、简历、真实数据库、证书私钥或本机日志。项目构建与运行阶段断开外网。
3. 复用现有 `reproduce.py`、临时数据库、全部业务 CTest、真实 HTTP/WebSocket 合成账号信令、OTLP 接收 fixture。数据库仅新建于容器临时目录，禁用 TCP 监听；测试结束正常停止并清理本次临时库。
4. Redis 仅在容器回环随机端口启动独立临时进程，禁持久化；只有本批合成测试访问。连接现有 Redis 或使用默认端口不得替代 fixture；传入已有 `--test-redis-port`，该协议用例不得跳过。
5. 打包后在同一基础镜像的新运行环境解包复测，校验 ELF 架构、GLIBC/GLIBCXX 需求、动态库解析、前端资源及源码身份。兼容性报告必须绑定本包摘要；基础镜像清点与 Ubuntu 测试结果均不得替代它。
6. 上传 GitHub 的内容仅为审核后的源码、合成测试汇总和无私人数据的交付制品；不上传数据库、运行密钥、SDK 归档或原始业务日志。Linux 通过不自动赋予 VM 部署或 Release 发布门禁通过。

## 预算、回退与验收

每次托管作业最长30分钟、并行编译最多2个，额外空间上限8 GiB；依赖下载总量上限1 GiB、依赖展开上限3 GiB，报告保留7天。不新建云资源或付费服务；会消耗已有 GitHub Actions 配额。

容器和依赖只存在于该作业，作业结束随托管机回收。失败证据保留、依赖阶段不污染Windows或原VM；不需要卸载本机软件。取消只停止本次拥有的容器/进程，不按模糊名称终止其他程序。

通过条件是实际完成兼容构建、含 Redis 的完整测试、真实后端合成信令、独立解包运行，并将同一源码 SHA、运行库摘要、迁移集合和跳过项写入报告。缺任一必需项保持失败；原生模型/Fleet、真实摄像头和跨网络通话继续未验收。

## 公开来源

- [CentOS BaseOS 包目录](https://mirror.stream.centos.org/9-stream/BaseOS/x86_64/os/Packages/)
- [CentOS AppStream 包目录](https://mirror.stream.centos.org/9-stream/AppStream/x86_64/os/Packages/)
- [CentOS CRB 包目录](https://mirror.stream.centos.org/9-stream/CRB/x86_64/os/Packages/)
- [Fedora EPEL 9 libsodium-devel](https://packages.fedoraproject.org/pkgs/libsodium/libsodium-devel/epel-9.html)
- [Fedora EPEL 9 GTest](https://packages.fedoraproject.org/pkgs/gtest/gtest-devel/epel-9.html)
- [curl 8.24.0 官方发布及归档摘要](https://github.com/curl/curl/releases/tag/curl-8_24_0)
- [curl 官方下载说明](https://curl.se/download.html)
