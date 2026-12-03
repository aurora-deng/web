# Function3.8 · 三维神树与工作区预览

源码维护在 `function3.8`。Linux 隔离预览使用合成账号和演示故事，通过 Windows 本地端口 `18090` 验证。原业务库、原账号和 Observer 的日常服务另行管理。 [当前状态](../../STATUS.md) · [全部功能与待验收项](../function3/ux-v26-implementation.md)

## 操作入口

| 路径 | 用途 |
| --- | --- |
| `/community` | 历代故事广场的发现、关注与排行 |
| `/community/tree/all` | 原三维神树。红底金边祈福牌可悬停或聚焦预览，翻牌后打开原帖 |
| `/me/wishes` | 个人许愿树。自定义树形、配色和牌面，支持恢复默认 |
| `/me`、`/me/settings` | 个人主页与设置 |
| `/tools` | 工具目录。分类切换保留当前页面 |
| `/settings/models`、`/settings/mcp` | 模型连接与本机 MCP 管理 |

树景显示前 12 张牌，列表可以查看当前已加载的其余牌。个人树外观保存在当前浏览器的账号空间。愿望本身及可见范围由服务端保存。跨设备外观同步待接入。

## 部署要点

- 迁移按文件实际编号运行。当前版本执行 `001–035` 与 `040_model_registry`，`036–039` 保留。`040` 在同一个事务内更新模型表并登记版本，Function3 业务启动前核验登记结果。 [迁移工具](../../scripts/function3/database/migrate.sh)
- Envoy 将 `/me`、`/community` 等页面地址转到原生前端。旧 `/phase11/` 入口继续可用。个人内容与 API 仍由服务端按原登录、角色和可见范围判断。 [研途与网关运行手册](../ops/runtime/nebula-yantu-community.md)
- 网页导航在后台读取桌面 Companion 状态。工具入口随 HTML 首次出现，版本化静态资源可复用缓存。研途账号响应与 HTML 禁止缓存。 [接口契约](../contracts/README.md)

## 已复验范围

Linux 构建和隔离 PostgreSQL 迁移已运行。Windows Edge 已验证 30 个短页面地址、现有会话保留、私人动态拒绝越权，以及神树的桌面和手机尺寸、悬停、翻牌跳过、详情打开和许愿树外观刷新后恢复。版本匹配的工具脚本经过 ETag 验证返回 `304`，响应体为空。工具箱、广场和升学已通过实际跨页切换。

实际外部模型、MATLAB、真实浏览器 MCP 工具和生产切换仍单列验收。 [MCP 运行与授权](../function3/companion-mcp.md)
