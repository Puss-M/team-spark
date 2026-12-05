#!/usr/bin/env sh
#
# 把本地 docker Postgres 变成一个可以跑 RLS 测试的库。
#
#   1. 确保容器存在并 healthy（最多等 60s）
#   2. 应用 docker/init/00-auth-stub.sql（auth.users / auth.uid() / 三个 role）
#   3. 按文件名排序应用 supabase/migrations/*.sql
#   4. 跑 supabase/tests/rls.test.sql
#
# 任何一步 psql 退出码非 0 立即中止，脚本本身也非 0 —— CI 的 db job 直接靠
# 这个退出码判定 RLS 是否被破坏。
#
# 用法：
#   sh scripts/db-migrate.sh
#   DB_CONTAINER=my-db sh scripts/db-migrate.sh
#   DB_AUTOSTART=0 sh scripts/db-migrate.sh   # 不自动 docker compose up
#
# 在 git-bash(Windows) 与 ubuntu CI 上都能跑：只用 docker/psql，不依赖宿主 psql。

set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
cd "$ROOT_DIR"

DB_CONTAINER=${DB_CONTAINER:-team-spark-db}
DB_USER=${DB_USER:-postgres}
DB_NAME=${DB_NAME:-team_spark}
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-60}
DB_AUTOSTART=${DB_AUTOSTART:-1}

AUTH_STUB="docker/init/00-auth-stub.sql"
MIGRATIONS_DIR="supabase/migrations"
RLS_TEST="supabase/tests/rls.test.sql"

log()  { printf '%s\n' "$*"; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || fail "找不到 docker，请先安装 Docker Desktop / docker engine。"

# ---------------------------------------------------------------------------
# 1. 容器存在 + healthy
# ---------------------------------------------------------------------------
if ! docker inspect "$DB_CONTAINER" >/dev/null 2>&1; then
  if [ "$DB_AUTOSTART" != "1" ]; then
    fail "容器 $DB_CONTAINER 不存在（DB_AUTOSTART=0，不会自动拉起）。"
  fi
  log "[1/5] 容器 $DB_CONTAINER 不存在，执行 docker compose up -d db ..."
  docker compose up -d db
else
  log "[1/5] 容器 $DB_CONTAINER 已存在。"
fi

log "      等待数据库 healthy（上限 ${HEALTH_TIMEOUT}s）..."
waited=0
while :; do
  # 没有 healthcheck 的服务回退到 State.Status（例如 running）
  status=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$DB_CONTAINER" 2>/dev/null || echo unknown)

  case "$status" in
    healthy) log "      数据库已就绪（healthy）。"; break ;;
    unhealthy)
      docker logs --tail 40 "$DB_CONTAINER" >&2 || true
      fail "容器 $DB_CONTAINER 处于 unhealthy 状态。"
      ;;
  esac

  if [ "$waited" -ge "$HEALTH_TIMEOUT" ]; then
    docker logs --tail 40 "$DB_CONTAINER" >&2 || true
    fail "等待 $DB_CONTAINER healthy 超时（${HEALTH_TIMEOUT}s，最后状态：$status）。"
  fi

  sleep 1
  waited=$((waited + 1))
done

# ---------------------------------------------------------------------------
# 2-4. 统一的 psql 入口
# ---------------------------------------------------------------------------
run_sql_file() {
  # $1 = 展示用名称，$2 = 宿主上的 sql 文件
  label=$1
  file=$2
  [ -f "$file" ] || fail "SQL 文件不存在：$file"
  log "      → $label  ($file)"
  # -i 保留 stdin：git-bash 与 CI 都能把宿主文件喂进容器
  docker exec -i "$DB_CONTAINER" \
    psql --no-psqlrc -q -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" < "$file"
}

# ---------------------------------------------------------------------------
# 2. auth stub
# ---------------------------------------------------------------------------
log "[2/5] 应用 auth stub ..."
run_sql_file "auth stub" "$AUTH_STUB"

# ---------------------------------------------------------------------------
# 3. 迁移（按文件名排序 = 时间戳顺序）
# ---------------------------------------------------------------------------
log "[3/5] 应用迁移 ..."
migration_count=0
for migration in "$MIGRATIONS_DIR"/*.sql; do
  [ -e "$migration" ] || fail "$MIGRATIONS_DIR 下没有任何 .sql 迁移文件。"
  run_sql_file "migration" "$migration"
  migration_count=$((migration_count + 1))
done
log "      共应用 $migration_count 个迁移。"

# ---------------------------------------------------------------------------
# 4. RLS 测试
# ---------------------------------------------------------------------------
log "[4/5] 运行 RLS 测试 ..."
run_sql_file "rls test" "$RLS_TEST"

log "[5/5] 完成：镜像状态、迁移与 RLS 断言全部通过。"
