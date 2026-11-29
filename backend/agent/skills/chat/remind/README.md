# `chat.remind` 技能说明

针对一条已获授权的消息生成待确认提醒，不会实际发送通知。

- 契约文件：`spec.py`；版本：1；副作用类别：`proposal`。
- 前置条件：调用者已获授权（`authorized_actor`）、已取得人工批准（`human_approval`）。
- 幂等字段：`None`；当前操作为只读或待确认建议，不自动执行外部动作。
- 资源边界：超时 1000 毫秒。
- 参数：参见 `spec.py` 中的 `SPEC.parameters`；拒绝未知字段。
- 错误返回类型：`invalid`、`denied`、`not_found`、`timeout`、`unavailable` 或 `conflict`；不泄露原始内部错误。
- 必须通过已认证的 ToolRuntime / SkillRuntime 调用，不得直接绕过运行时调用实现。
- 实现位置：`impl.py`；确认、审计与截止时间控制仍由运行时负责。

## 参数示例（仅示例，不会执行）

```json
{
  "conversationId": "example",
  "messageId": "example"
}
```
