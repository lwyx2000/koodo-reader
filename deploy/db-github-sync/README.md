# 数据库同步到 GitHub

每天把 `/mnt/mydatac/book-library-meta/library.db` 提交并推送到一个**私有** GitHub 仓库。
电子书文件和封面不进仓库，只有书目元数据（几十 KB）。

用 git 历史当版本快照：想回到某天的数据，`git show <commit>:library.db` 就行，不需要额外保留快照文件。

## 为什么这样比对象存储合适

你只要备份数据库，而这个库很小、变化不频繁，GitHub 私有仓库天然就是"带版本历史的文件柜"，还免费。省掉了开云存储账号、配密钥、管 bucket 的麻烦。

前提是**仓库必须私有**——库里含书名、ISBN、阅读状态，公开仓库等于把这些信息发到互联网上。

## 一、建一个私有仓库

在 GitHub 新建仓库，命名随意（如 `shijuan-db`），设为 **Private**，不要勾选初始化 README。

## 二、在 53 上安装

```bash
cd /home/sos/apps/koodo-reader-src/deploy/db-github-sync
./install.sh git@github.com:<你的账号>/shijuan-db.git
```

第一次运行会生成密钥并停下，打印一把公钥。把它加到：

**仓库 → Settings → Deploy keys → Add deploy key**，勾选 **Allow write access**。

然后重新执行同一条命令，脚本会克隆仓库、写入每天 03:30 的定时任务。

`./install.sh --at 02:15` 可改时间，`./install.sh --uninstall` 可移除。

## 三、手动验证

```bash
./sync.sh
```

预期输出：

```
快照就绪：3 本（电子书 2 / 实体书 1），48.0K
已推送：a1b2c3d（3 本）
```

到 GitHub 仓库页面应该能看到 `library.db` 和一个类似 `db: 2026-11-28 22:15 · 3 本（电子书 2 / 实体书 1）` 的提交。

`./sync.sh --dry-run` 只做热备和完整性校验，不提交。

## 恢复

`library.db` 里有实体书的唯一记录，所以恢复流程要仔细：

```bash
git clone git@github.com:<你的账号>/shijuan-db.git /tmp/shijuan-restore
cd /tmp/shijuan-restore

git log --oneline                       # 找到要回的那次提交
git show <commit>:library.db > library.db

# 确认内容
python3 -c "import sqlite3;c=sqlite3.connect('library.db');print(c.execute('select count(*) from books where deleted=0').fetchone())"
```

确认无误后停容器、替换文件、再启动：

```bash
cd /home/sos/apps/koodo-reader-src/deploy && docker compose stop book-library-api
cp /tmp/shijuan-restore/library.db /mnt/mydatac/book-library-meta/library.db
cd /home/sos/apps/koodo-reader-src/deploy && docker compose start book-library-api
```

**替换前先备份当前文件**：`cp /mnt/mydatac/book-library-meta/library.db{,.bak-$(date +%Y%m%d)}`。

## 几个实现细节

- **热备而不是直接复制**。SQLite 在写入过程中直接 `cp` 可能拿到半个事务，恢复后 `integrity_check` 会报错。脚本用 Python 的 `sqlite3.Connection.backup()`，读事务一致。
- **按内容指纹判断是否变化**。SQLite 每次备份出来的字节都不同（change counter、页排列），拿文件哈希比较会天天产生空提交。脚本对所有表的结构和排好序的行算 sha256，指纹一致就跳过。
- **flock 防重叠**。cron 偶尔会与前一次重叠，第二个实例直接退出。
- **推送失败会 rebase 重试一次**，仍失败则记 ERROR 并退出非零。

## 仓库会长多大

单条书目记录约 300 字节，db 增长很慢。当前 2 本书的库约 40 KB，每天一次提交，一年约 15 MB。
如果哪天 db 超过 50 MB（意味着几万本书），再考虑每月用 `git checkout --orphan` 重置历史。

## 巡检

```bash
cat ~/.local/state/shijuan-db-sync/last-success   # 最近一次成功时间
tail -20 ~/.local/state/shijuan-db-sync/sync.log
```

cron 失败不会弹任何提示，所以超过 36 小时没更新就说明有问题。常见原因：部署密钥被删、仓库改了名、磁盘满。
