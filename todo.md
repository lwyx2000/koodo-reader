# 前端未使用的后端接口待办清单

对照文档 [API_AND_DATABASE.md](file:///d:/htmlspace/koodo-reader/API_AND_DATABASE.md) 与前端调用（src 下 axios/fetch），以下接口尚未在前端使用，需要补齐功能接入。

## 基础能力
- [ ] 接入 GET /api/health，显示后端连通状态与版本信息
- [ ] 接入 GET /api/stats，展示书籍/笔记/书签统计与格式分布

## 书籍管理
- [ ] 接入 GET /api/books/{book_id}，用于按 ID 获取书籍详情
- [ ] 接入 PUT /api/books/{book_id}，用于更新书名/作者/简介
- [ ] 接入 GET /api/books/{book_id}/download，提供书籍下载入口
- [ ] 接入 POST /api/books/{book_id}/restore，实现软删除书籍恢复
- [ ] 接入 POST /api/books/{book_id}/fetch-rating，提供手动刷新评分入口
- [ ] 接入删除硬删除模式 DELETE /api/books/{book_id}?hard=true，提供“彻底删除”操作
- [ ] 接入列表查询参数 GET /api/books?skip&limit&format&search，支持分页/格式筛选/搜索

## 阅读进度
- 无缺口（GET/POST/DELETE 已接入）

## 书签管理
- [ ] 接入 PUT /api/bookmarks/{bookmark_id}，支持编辑书签标签/位置

## 笔记管理
- [ ] 接入 GET /api/notes?skip&limit，实现跨书籍笔记列表分页
- [ ] 接入 GET /api/notes/{book_key}?color&tag，支持服务端按颜色/标签筛选

## 标签管理
- [ ] 接入 PUT /api/tags/{tag_id}，支持标签重命名与颜色更新

## 用户设置
- [ ] 接入 DELETE /api/settings/{setting_key}，支持删除单项设置

## Kindle 导入
- [ ] 接入 POST /api/kindle/import/folder，支持 USB 文件夹导入
- [ ] 接入 GET /api/kindle/status/{import_id}，展示导入进度/状态
- [ ] 接入 DELETE /api/kindle/history/{import_id}，支持删除导入记录
