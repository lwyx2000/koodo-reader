#!/usr/bin/env bash
# 一次性安装：生成部署密钥、克隆备份仓库、写入每日定时任务。
# 不需要 root。
#
#   ./install.sh git@github.com:<你的账号>/shijuan-db.git
#   ./install.sh <repo-url> --at 02:15
#   ./install.sh --uninstall
#
# 第一次运行会打印一把公钥，去仓库 Settings -> Deploy keys 添加（勾选
# Allow write access），然后重新运行本脚本。

set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="${SHIJUAN_GIT_DIR:-$HOME/shijuan-db}"
STATE_DIR="$HOME/.local/state/shijuan-db-sync"
KEY="$HOME/.ssh/shijuan_backup"
CRON_TAG="shijuan-db-sync/sync.sh"
SCHEDULE="30 3"

URL=""
while [ $# -gt 0 ]; do
  case "$1" in
    --at) SCHEDULE="${2:?格式 HH:MM}"; SCHEDULE="${SCHEDULE/:/ }"; shift 2 ;;
    --uninstall)
      crontab -l 2>/dev/null | grep -v "$CRON_TAG" | crontab - || true
      echo "已移除定时任务"
      exit 0 ;;
    -*) echo "未知参数: $1" >&2; exit 1 ;;
    *) URL="$1"; shift ;;
  esac
done

chmod +x "$HERE/sync.sh"
mkdir -p "$STATE_DIR" "$HOME/.ssh"
chmod 700 "$HOME/.ssh"

# ---- 1. 部署密钥 -------------------------------------------------------
if [ ! -f "$KEY" ]; then
  echo "==> 生成部署密钥 $KEY"
  ssh-keygen -t ed25519 -N "" -C "shijuan-db-backup@$(hostname)" -f "$KEY" >/dev/null
fi

SSH_CMD="ssh -i $KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"

if ! $SSH_CMD -T git@github.com 2>&1 | grep -q "successfully authenticated"; then
  cat <<EOF

==> 还没完成授权。请把下面这把公钥加到 GitHub：

$(cat "$KEY.pub")

  仓库页面 -> Settings -> Deploy keys -> Add deploy key
  勾选 "Allow write access"，添加后重新运行本脚本。

EOF
  exit 1
fi

# ---- 2. 仓库 -----------------------------------------------------------
if [ ! -d "$REPO_DIR/.git" ]; then
  [ -n "$URL" ] || { echo "请提供仓库地址：./install.sh git@github.com:账号/shijuan-db.git" >&2; exit 1; }
  echo "==> 克隆 $URL"
  GIT_SSH_COMMAND="$SSH_CMD" git clone -q "$URL" "$REPO_DIR"
else
  echo "==> 仓库已存在：$REPO_DIR"
fi

cd "$REPO_DIR"
git config core.sshCommand "$SSH_CMD"
git config user.name "${GIT_AUTHOR_NAME:-shijuan-backup}"
git config user.email "${GIT_AUTHOR_EMAIL:-backup@localhost}"

# 空仓库没有 HEAD，先建分支
if ! git rev-parse --verify HEAD >/dev/null 2>&1; then
  git checkout -q -b main
fi

if [ ! -f README.md ]; then
  cat > README.md <<'EOF'
# 拾卷 · 书库数据库备份

本仓库由 `deploy/db-github-sync` 自动维护，每天同步一次 `library.db`。

只包含书目元数据（电子书与实体书条目）。电子书文件与封面不在此仓库。

恢复某个时间点的数据：

```bash
git log --oneline
git show <commit>:library.db > library.db
```
EOF
  git add README.md
  git commit -q -m "chore: 初始化备份仓库"
fi

# ---- 3. 定时任务 -------------------------------------------------------
LINE="$SCHEDULE * * * $HERE/sync.sh >> $STATE_DIR/cron.log 2>&1"
crontab -l 2>/dev/null | grep -vF "$CRON_TAG" | crontab - || true
(crontab -l 2>/dev/null; echo "$LINE") | crontab -
echo "==> 定时任务：$LINE"

echo
echo "先手动跑一次确认：$HERE/sync.sh"
echo "日志：$STATE_DIR/sync.log"
