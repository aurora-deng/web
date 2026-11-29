# `progress.write` 工具接口说明

`progress.write` 接口仅允许访问调用者拥有的数据，不提供原始数据库、Shell 或事务控制接口。

- 契约文件：`spec.py`；版本：1；副作用类别：`external`。
- 前置条件：调用者已获授权、参数通过结构校验，并完成来源数据的所有权检查。
- 幂等字段：`idempotencyKey`。
- 资源边界：超时 2000 毫秒。输出最多 8192 字节；条目数未单独声明；数据新鲜度预算 30 秒。
- 参数：参见 `spec.py` 中的 `SPEC.parameters`；拒绝未知字段。
- 错误返回类型：`invalid`、`denied`、`not_found`、`timeout`、`unavailable` 或 `conflict`；不泄露原始内部错误。
- 必须通过已认证的 ToolRuntime / SkillRuntime 调用，不得直接绕过运行时调用实现。
- 具体实现仍位于 `tool_runtime/workspace.py` 和 `tool_runtime/nebula.py`；按接口拆分实现属于后续迁移工作。

## 参数示例（仅示例，不会执行）

```json
{
  "date": "2026-11-27",
  "subject": "example",
  "itemId": "example",
  "minutes": 0,
  "idempotencyKey": "example"
}
```

真实写入必须由可信 UI 明确确认，并使用同一幂等键重试；模型不能伪造确认凭证。
