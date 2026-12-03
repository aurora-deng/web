# 缘生广场、统一动态、榜单与内容治理 · 业务说明

## 许愿树与发布回执

许愿树默认私有。只有逐条确认分享的愿望才会成为广场帖子，撤下分享也会从公共入口移除。抽卡弹窗先读取 `GET /api/wishes/draw-policy`，再启用抽卡操作。服务端按同一组卡池参数计算概率和免费次数。任务中心用 `GET /api/tasks/receipts` 分页读取当前账号的发布记录。

统一动态共享正文、媒体和互动。发布频道决定出现于个人主页还是缘生广场。神树使用原三维花树，祈福牌悬停和聚焦显示摘要，翻牌后打开广场原帖。个人树默认采用同一模型，拥有者可在当前浏览器保存树形、配色和牌面。个人动态仍按作者选择的范围展示，好友申请入口按发布者设置判断。 [页面入口与实测](../../releases/function3.8.md)

七日榜只统计符合树频道和有效状态的内容，用去重互动和时间计算热度。举报交给内容治理，作者删除和管理员隐藏按规则处理。运行时重点核对隐藏后的主页、列表、收藏、分享和媒体旧链接，以及榜单换位是否只创建预期公告。

[动态服务](../../../backend/application/modules/activities/application/ActivityService/ActivityService.cpp) · [广场服务](../../../backend/application/modules/tree/application/TreeService/TreeService.cpp) · [榜单服务](../../../backend/application/modules/ranking/application/RankingService/RankingService.cpp) · [研途与广场发布记录](../../ops/runtime/nebula-yantu-community.md)

[实操学习](learning.md) · [业务目录](../README.md)
