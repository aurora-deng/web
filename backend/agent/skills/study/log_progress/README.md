# `study.log_progress` 技能说明

将一条已确认的学习进度及其重放回执原子写入，保证二者同时成功或失败。

- 契约文件：`spec.py`；版本：1；副作用类别：`external`。
- 前置条件：调用者已获授权（`authorized_actor`）、用户意图已确认（`confirmed_user_intent`）、接口支持原子幂等操作（`atomic_idempotent_port`）。
- 幂等字段：`idempotencyKey`。
- 资源边界：超时 2500 毫秒。
- 参数：参见 `spec.py` 中的 `SPEC.parameters`；拒绝未知字段。
- 错误返回类型：`invalid`、`denied`、`not_found`、`timeout`、`unavailable` 或 `conflict`；不泄露原始内部错误。
- 必须通过已认证的 ToolRuntime / SkillRuntime 调用，不得直接绕过运行时调用实现。
- 实现位置：`impl.py`；确认、审计与截止时间控制仍由运行时负责。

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
