# 通用业务工作流引擎

此目录只放业务无关的 DAG 图校验、执行、线程池、持久化接口和观测事件，不把某一种业务流程写死为唯一工作流。GitHub Actions 的构建与验证编排在 `.github/workflows/`，不是这个执行引擎。

## 已有不同流程

- Agent 提案：`fleet.agent.proposal.v1`，实现位于 `backend/agent/application/FleetAgent/FleetAgent.cpp`。读取证据并形成提案，不直接执行审批后动作。
- Agent 审批：`fleet.agent.approval.v1`，实现位于 `backend/agent/program/FleetAgentCli/FleetApprovalCommand.cpp`。使用现有审核端口，不绕过人工审批和服务端校验。
- 图执行、恢复、容量和失败测试定义自己的独立图，不依赖上述某条流程的名字。

## 为新流程保留的接口

1. 使用 `WorkflowGraph(name, nodes)` 定义图，节点声明自己的依赖、`Effect`、超时、重试次数与执行函数。新图位于所属业务模块，不把业务实现堆进通用引擎。
2. `DagExecutor::run(graph, options)` 接受不同的图；无须改执行器或增加流程名判断。`runId` 区分运行，图名包含业务版本；不要把两个流程的状态混为一条。
3. 需要恢复时使用 `DurableWorkflow::run(graph, revision, options)`；存储通过 `WorkflowJournal` 接口注入。SQLite 是外部适配器，事务和连接不暴露给工具或流程注册 API。
4. 节点捕获的服务、请求和缓冲区必须活到 `run` 返回。执行器负责排空已接纳任务；不要捕获短命对象后把回调交给更长寿命的后台工作。
5. 外部写入节点标记 `Effect::external`；结果不确定时先核对，不能自动当作普通可重试读取。审批职责仍留在业务服务，不能因流程可以注册就自动获得写权限。

此批只补充多流程边界与 CI 扩展约定，不新增未授权业务流程、动态脚本装载器或新的远程执行入口。

## 并发与验证

支持多个流程定义，不等于同一个执行器同时接纳无限运行。一个 `DagExecutor` 实例同一时刻只接纳一轮；需要多流程并行时由装配层分配有界的独立执行器，不能取消现有接纳保护。

现在可使用 [WorkflowRuntime](WorkflowRuntime/WorkflowRuntime.h) 统一装配：构造时固定同时运行数（1–8）与每轮 worker 数，总 worker 不超过 16。`run(graph, options)` 可由不同调用线程同时进入；容量满时返回 `workflow_busy`，相同运行 ID 已活跃时返回 `workflow_run_active`，不建立无界等待队列。每轮持有独立执行器与事件状态；取消或超时后，迟到工作未退出前仍占据原名额。

`FleetAgent(reader, runtime, provider)` 可显式注入同一个运行入口，与其它业务图共享总容量。原构造函数仍保持单执行器行为。运行入口必须比 Agent 与所有活动调用活得更久；共享的 Reader/Provider 必须具备线程安全性，工作流引擎不会替适配器加锁。

非持久执行的幂等键现在包含工作流名、运行 ID 和节点 ID，防止不同定义使用相同运行 ID/节点名时碰撞。该值属于不透明键，调用方不得按旧格式拆解。`DurableWorkflow` 仍显式覆盖为日志已有的稳定操作键，不修改既有持久账本或未决外部动作。

`tests/cpp_systems/WorkflowContract/WorkflowContract.cpp` 验证同一个通用执行器先后运行不同定义、重复节点名与再次运行原图，结果和观测事件不会跨流程串用；原有并发接纳拒绝测试仍保留。

`WorkflowRuntimeContract` 验证不同图真实重叠执行、重复运行拒绝、满载拒绝、事件与结果隔离、取消和迟到任务排空。Agent 契约还验证真实提案应用与另一张只读图共享该入口。多流程专项已加入 C++ CI 必需测试集合，缺失即失败。
