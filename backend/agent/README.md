# Agent 目录与事务边界

- `tools/<域>/<名称>/spec.py + impl.py + README.md`：18 个工具的声明、业务实现及说明。
- `skills/<域>/<名称>/spec.py + impl.py + README.md`：19 个技能的声明、确定性配方及说明。
- 多级名字按段建目录，如 `fleet.robot.quarantine` → `skills/fleet/robot/quarantine/`。
- `catalog.json` 保留显式清单和稳定顺序；加载器拒绝未知适配器、缺失实现、额外声明和目录越界。
- 启动时校验并按进程缓存契约、实现和配方；返回独立的映射副本，请求期间不反复扫描磁盘。变更后需重启进程。

## 已迁移的实现

每个工具的 `impl.py` 按数据源提供 `read_workspace` / `read_nebula`，或 `write_workspace` / `write_nebula`。
15 个读工具和 3 个写工具均通过固定清单分派；未增加任何新的工具权限。
`tool_runtime/workspace.py` 与 `nebula.py` 保留鉴权、截止时间、锁、事务、幂等回执和补偿边界。

**业务写入和回执必须在同一事务中提交。** 工具实现不能独自提交事务或暴露 SQL、数据库连接、Shell、任意文件和 URL 访问。
未知工具仍为 `not_found`；跨账号仍为 `denied`；过期请求仍为 `timeout`。
`workflow.get_run` 的检查点投影保持 `fresh=False`，不得充当实时状态。

`tests/project/fixtures/agent_catalog_v1.json` 保留迁移前契约快照。
C++ `SkillCatalog.generated.inc` 保持原有字节和生成结果。

## 离线验证

```text
python tests/project/test_agent_catalog_layout.py
python tests/project/test_tool_runtime.py
python tests/project/test_skill_runtime.py
python tests/project/test_nebula_tool_adapters.py
python scripts/project/generate_skill_catalog.py --check
```

Nebula 测试使用真实的 `client/yantu/runtime/server.py::Storage` 和合成账号 SQLite：覆盖全部 15 个读入口、3 个写入口、同键并发重放、回执失败回滚、适配器重建和不覆盖用户修改的撤销。
原生聊天及 Fleet 使用固定测试端口的模拟对象，不向网络发请求，也不代表线上接口、gRPC Worker 或登录页面已经验收。

## 运行时开销优化

- 请求期间在 Registry 内校验已登记的参数契约，只返回不可变的执行限制，避免每次深拷贝整份契约；公开的 `tool()`、`skill()` 和清单仍返回独立副本。
- 注册默认工具与技能时只做一次准入复制，各 Registry 的可变契约互相独立。
- 已验证的 JSON 只复制可变容器；鉴权回调与业务回调分别拿到独立参数，返回结果也不会与数据源共享可变对象。
- 仍检查完整源结果的 JSON 类型、深度和节点数；集合按请求上限截取后再复制，超出返回范围的非法数据仍会拒绝。
- 每次调用仍执行鉴权、审计、截止时间、新鲜度和字节上限检查，不缓存账号、权限、业务结果或确认凭证。

使用固定合成数据复测分派开销：

```text
python -B benchmarks/agent_runtime.py --iterations 500 --rounds 9 --output build/agent-runtime.json
```

输出文件必须不存在，避免覆盖旧证据。基准计入审计记录构造与计数，不包含磁盘审计、数据库和网络；不能据此推导线上 ACK 或整站吞吐收益。
本轮对照采用原版、新版、新版、原版顺序，每种实现保留 18 个轮次的全部均值。[数值报告](../../docs/evidence/function3/agent-runtime-20261129/summary.json)

## 验收边界

各阶段实施和 Linux 证据见 [优化进度](../../docs/function3/optimization-progress.md)。本轮 Python 运行时变更未部署；离线通过不能替代真实 HTTP、PostgreSQL、gRPC 与模型负载验收。
