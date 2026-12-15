# 兴趣插件开发接口（第一版）

入口：兴趣默认显示原有广场；“添加兴趣插件”支持卡片、阅读清单和兴趣随记模板，可编辑代码、预览，再确认安装。也可选择本机JSON文件导入。管理窗口支持编辑更新、排序、启停和导出插件清单，停用不删除代码或记录。导出清单只包含代码与配置，不带插件记录。

## 清单

```json
{
  "schema": 1,
  "id": "user.my-reading",
  "name": "我的阅读",
  "version": "1.0.0",
  "description": "自己的书单",
  "permissions": ["local-storage"],
  "config": {"title": "阅读角"},
  "code": "nebula.render({title:nebula.config.title,body:'你好',cards:[],fields:[],actions:[]});"
}
```

`id` 使用 `user.` 前缀及小写字母、数字、点和连字符。版本采用三段数字。插件包最多96 KiB，代码最多64 KiB，配置最多8 KiB；每个账号和服务站点最多20个。第一版仅接受 `local-storage` 权限，不支持外网、宿主文件、AI、招聘发送、聊天或账号接口。

## 代码

每次打开或点击插件按钮，宿主创建一次隔离执行，输入包括：

- `nebula.config`：清单中的配置副本。
- `nebula.data`：本插件已保存的JSON副本；未获存储权限时为空对象。
- `nebula.action`：首次打开为 `{id:'open',values:{}}`，点击按钮时包含按钮标识和当前表单值。
- `nebula.render(view)`：提交界面模型。支持 `title`、`body`、`cards`、`fields`、`actions`。字符串均按文本显示；不接受HTML、脚本或任意链接。
- `await nebula.save(data)`：保存整个插件数据，需要 `local-storage`。最多64 KiB。另一个窗口已修改记录时拒绝覆盖，须重新打开插件核对。保存不保证跨设备同步。

```javascript
const data = nebula.data;
if (nebula.action.id === 'save') {
  data.note = nebula.action.values.note;
  await nebula.save(data);
}
nebula.render({
  title: '我的记录',
  body: '保存后，下次仍能继续。',
  cards: [],
  fields: [{id:'note', label:'随记', type:'textarea', value:data.note || ''}],
  actions: [{id:'save', label:'保存'}]
});
```

表单类型为 `text`、`textarea`、`number`、`checkbox`，最多12个字段和8个按钮；卡片最多50张，整个模型最多32 KiB。标识使用小写字母开头的字母、数字或下划线。入口可使用 `await`；使用 `nebula.save` 后再显示保存完成，避免把尚未持久化的数据当作成功。

## 运行与数据边界

代码在不具备同源权限的隔离框架中通过短生命周期Worker执行，界面由宿主的受限组件绘制。Worker不能读取宿主DOM、账号、Cookie、本机消息桥、其他插件存储或个人资料；内容安全策略阻止联网及外部脚本，嵌套Worker入口关闭。单次正常执行期限2秒；超限终止，返回广场会释放运行环境。插件不是长期后台任务，不支持原生VSIX或DeepSeek Harness包直接安装。

配置和数据按账号及服务器分开保存。编辑插件保留自己的记录；未经授权的保存、停用后的旧命令、旧版本以及过期的数据副本均被拒绝。损坏的本机记录保留并报错，不自动清空。安装和更新必须由用户在窗口确认。

当前隔离并不是每插件一个操作系统进程，尚未提供独立内存硬配额；安装时应核对代码来源。大型计算应使用独立后端任务，不放入兴趣界面插件。

参考：[VS Code Webview安全及消息机制](https://code.visualstudio.com/api/extension-guides/webview)、[MDN Worker内容安全策略继承规则](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers)、[MDN隔离来源](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox)。这些是设计参考；兼容性与隔离结论以本项目真实浏览器测试为准。
