# dev-library — 本地开发用的书库数据

这里放的是从 53（`192.168.3.53:8102`）拉下来的真实书目，提交进仓库是为了让本地开发
不用连服务器也能看到真实数据（封面、作者、分类都对）。

```
dev-library/meta/
  library.db          书库 SQLite（books / progress 表）
  covers/             封面图，文件名就是 <book_id>.jpg
ebooks/               对应的电子书文件，服务端 DATA_DIR 指向这里
```

启动本地书库（端口 8104，和 `.tmp/serve.py` 的反代目标一致）：

```bash
cd D:/htmlspace/koodo-reader
DATA_DIR=ebooks META_DIR=dev-library/meta PORT=8104 python server/server.py
```

然后在预览里打开 `http://127.0.0.1:4181/#/manager/ebooks`；App 端把「后端地址」填成
`http://127.0.0.1:8104` 也能连本地这套数据。

## 两个坑

- `POST /api/books` 是**单本全量 upsert**：`{"changes":[...]}` 会变成一条随机 ID 的「未命名」记录，
  只发 `{id, status}` 会把书名、类型等字段清空。批量导入要么循环单本 POST，要么走 `POST /api/sync`。
- 提交前先 `PRAGMA wal_checkpoint(TRUNCATE)`，否则新数据还在 `library.db-wal` 里，
  只提交 `library.db` 会丢数据（`-wal`/`-shm` 已在 `.gitignore` 里忽略）。

## 当前内容

| 类型 | 书名 | 说明 |
| --- | --- | --- |
| 电子书 | “错误”的行为：行为经济学的形成 | EPUB，作者 [美]理查德·泰勒，中信出版社 2018，有内嵌封面 |
| 电子书 | MySQL 架构进阶笔记 | PDF，原文件名是时间戳 `1752564509550.pdf`，标题按正文内容改的 |
| 实体书 | 三体 | 样式样例，状态「在读」，用来验证筛选与角标 |
