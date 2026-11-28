#!/usr/bin/env bash
# 拾卷 —— 把书库数据库同步到 GitHub 仓库。
#
# 只备份 library.db：电子书文件、封面不进仓库。
# 用 git 历史当版本快照，想看某天的数据：git show <commit>:library.db
#
# 用法：
#   ./sync.sh                # 备份 + 提交 + 推送
#   ./sync.sh --dry-run      # 只做热备和校验，不提交
#
# 由 install.sh 安装定时任务。

set -euo pipefail

REPO_DIR="${SHIJUAN_GIT_DIR:-$HOME/shijuan-db}"
DB="${SHIJUAN_DB:-/mnt/mydatac/book-library-meta/library.db}"
STATE_DIR="${SHIJUAN_STATE:-$HOME/.local/state/shijuan-db-sync}"
LOG="$STATE_DIR/sync.log"
LOCK="$STATE_DIR/sync.lock"
BRANCH="${SHIJUAN_BRANCH:-main}"
DRY_RUN=""
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

mkdir -p "$STATE_DIR" "$REPO_DIR"
touch "$LOG"

log() { printf '%s %s\n' "$(date '+%F %T')" "$*" | tee -a "$LOG"; }
fail() { log "ERROR: $*"; exit 1; }

# 防止 cron 重叠
exec 9>"$LOCK"
if ! flock -n 9; then
  log "上一次同步仍在运行，跳过"
  exit 0
fi

command -v python3 >/dev/null || fail "缺少 python3"
command -v git >/dev/null || fail "缺少 git"
[ -f "$DB" ] || fail "数据库不存在：$DB"
[ -d "$REPO_DIR/.git" ] || fail "$REPO_DIR 不是 git 仓库，请先运行 install.sh"

TMP_DB="$STATE_DIR/.snapshot.db"
OUT_DB="$STATE_DIR/.vacuum.db"
rm -f "$TMP_DB" "$OUT_DB"

# ---- 1. 热备 + 规范化 + 内容指纹 ----------------------------------------
# 直接 cp 正在写的 db 可能拿到半个事务，必须用 backup API。
# 再用 VACUUM INTO 产出一份去碎片化的文件，仓库里更小。
# 指纹按行内容计算：SQLite 每次备份的字节都会变（change counter、页排列），
# 拿文件哈希做比较会让「数据没变」也产生提交。
read -r INTEGRITY TOTAL EBOOK PHYSICAL FINGERPRINT <<EOF
$(python3 - "$DB" "$TMP_DB" "$OUT_DB" <<'PY'
import hashlib, json, sqlite3, sys

src, snap, out = sys.argv[1], sys.argv[2], sys.argv[3]

s = sqlite3.connect("file:%s?mode=ro" % src, uri=True)
d = sqlite3.connect(snap)
with d:
    s.backup(d)          # 事务一致的在线快照
d.close(); s.close()

try:
    c = sqlite3.connect(snap)
    c.execute("VACUUM INTO ?", (out,))   # 需 SQLite 3.27+
    c.close()
    final = out
except sqlite3.Error:
    final = snap                          # 旧版本降级：直接用快照

c = sqlite3.connect(final)
ok = c.execute("pragma integrity_check").fetchone()[0]

counts = dict(c.execute(
    "select type, count(*) from books where deleted=0 group by type"
).fetchall())

# 内容指纹：表结构 + 各行排序后的值，与物理存储无关
h = hashlib.sha256()
for name, sql in c.execute(
    "select name, sql from sqlite_master where type='table' order by name"
).fetchall():
    h.update((sql or "").encode())
    for row in c.execute("select * from %s order by 1" % name):
        h.update(json.dumps(row, ensure_ascii=False, default=str).encode())
c.close()

print(ok, sum(counts.values()), counts.get("ebook", 0),
      counts.get("physical", 0), h.hexdigest())
PY
)
EOF

[ "$INTEGRITY" = "ok" ] || fail "数据库完整性校验失败：$INTEGRITY"

SIZE="$(du -h "$OUT_DB" 2>/dev/null || du -h "$TMP_DB" 2>/dev/null || echo "?")"
log "快照就绪：$TOTAL 本（电子书 $EBOOK / 实体书 $PHYSICAL），$(echo "$SIZE" | cut -f1)"

if [ -n "$DRY_RUN" ]; then
  log "dry-run，不提交（指纹 ${FINGERPRINT:0:12}）"
  rm -f "$TMP_DB" "$OUT_DB"
  exit 0
fi

# ---- 2. 数据没变就不提交 ------------------------------------------------
LAST_FP="$(cat "$STATE_DIR/fingerprint" 2>/dev/null || true)"
if [ "$FINGERPRINT" = "$LAST_FP" ] && [ -f "$REPO_DIR/library.db" ]; then
  log "数据无变化（指纹一致），跳过提交"
  rm -f "$TMP_DB" "$OUT_DB"
  exit 0
fi

# ---- 3. 写入仓库并提交 --------------------------------------------------
cd "$REPO_DIR"
# 空仓库还没有首个提交，此时 rev-parse HEAD 会失败，所以只校验 .git 是否存在
git rev-parse --git-dir >/dev/null 2>&1 || fail "git 仓库状态异常"

SOURCE_DB="$OUT_DB"
[ -s "$SOURCE_DB" ] || SOURCE_DB="$TMP_DB"
mv -f "$SOURCE_DB" "$REPO_DIR/library.db"
rm -f "$TMP_DB" "$OUT_DB"

git add library.db
STAMP="$(date '+%F %H:%M')"
if ! git -c user.name="${GIT_AUTHOR_NAME:-shijuan-backup}" \
        -c user.email="${GIT_AUTHOR_EMAIL:-backup@localhost}" \
        commit -q -m "db: $STAMP · $TOTAL 本（电子书 $EBOOK / 实体书 $PHYSICAL）"; then
  log "无实际变更，跳过"
  exit 0
fi

# ---- 4. 推送（失败时 rebase 重试一次） ----------------------------------
if ! git push -q -u origin "$BRANCH" 2>>"$LOG"; then
  log "推送失败，尝试 rebase 后重试"
  git pull -q --rebase --autostash origin "$BRANCH" >>"$LOG" 2>&1 || fail "拉取远端失败"
  git push -q -u origin "$BRANCH" 2>>"$LOG" || fail "推送失败，检查部署密钥权限"
fi

printf '%s' "$FINGERPRINT" > "$STATE_DIR/fingerprint"
date '+%F %T' > "$STATE_DIR/last-success"
log "已推送：$(git rev-parse --short HEAD)（$TOTAL 本）"
