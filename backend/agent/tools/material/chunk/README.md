# `material.chunk` 工具接口说明

`material.chunk` 接口仅允许访问调用者拥有的数据，不提供原始数据库、Shell 或事务控制接口。

- 契约文件：`spec.py`；版本：1；副作用类别：`read`。
- 前置条件：调用者已获授权、参数通过结构校验，并完成来源数据的所有权检查。
- 幂等字段：`None`；当前操作为只读或待确认建议，不自动执行外部动作。
- 资源边界：超时 1000 毫秒。输出最多 4096 字节；条目数未单独声明；数据新鲜度预算 30 秒。
- 参数：参见 `spec.py` 中的 `SPEC.parameters`；拒绝未知字段。
- 错误返回类型：`invalid`、`denied`、`not_found`、`timeout`、`unavailable` 或 `conflict`；不泄露原始内部错误。
- 必须通过已认证的 ToolRuntime / SkillRuntime 调用，不得直接绕过运行时调用实现。
- 具体实现仍位于 `tool_runtime/workspace.py` 和 `tool_runtime/nebula.py`；按接口拆分实现属于后续迁移工作。

## 参数示例（仅示例，不会执行）

```json
{
  "materialId": "example",
  "anchor": {
    "kind": "page",
    "offset": 0
  }
}
```
