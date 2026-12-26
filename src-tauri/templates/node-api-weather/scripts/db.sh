#!/bin/sh
# This project's own PostgreSQL. The data lives in .pgdata and the server
# has no TCP port at all: it listens only on a Unix socket in .pgsock, a
# folder only your macOS user can open, and peer authentication lets in
# only that same user, with no password. Nothing starts at login.
#
#   sh scripts/db.sh setup         make the cluster and the two databases
#   sh scripts/db.sh start         start the server (does nothing if running)
#   sh scripts/db.sh stop          stop the server
#   sh scripts/db.sh status        say whether it is running
#   sh scripts/db.sh migrate [db]  apply migrations/*.sql not applied yet
#   sh scripts/db.sh psql [args]   open psql on the database
#
# The database name comes from "config": {"database": ...} in package.json;
# the tests use the same name with _test on the end.
set -eu
cd "$(dirname "$0")/.."
root=$(pwd -P)
data="$root/.pgdata"
sock="$root/.pgsock"

die() {
  echo "db.sh: $*" >&2
  exit 1
}

prefix=""
if command -v brew >/dev/null 2>&1; then
  prefix=$(brew --prefix postgresql@18 2>/dev/null || true)
fi
if [ -n "$prefix" ] && [ -x "$prefix/bin/pg_ctl" ]; then
  bin="$prefix/bin"
elif command -v pg_ctl >/dev/null 2>&1; then
  bin=$(dirname "$(command -v pg_ctl)")
else
  die "PostgreSQL is not installed. Install it with: brew install postgresql@18"
fi

case "$root" in
  *"'"* | *'"'* | *'\'*) die "the project path must not contain quotes or backslashes: $root" ;;
esac
socket_file="$sock/.s.PGSQL.5432"
if [ "${#socket_file}" -gt 100 ]; then
  die "the project path is too long for a PostgreSQL socket (${#socket_file} characters, at most 100): $socket_file. Move the project to a folder with a shorter path."
fi

db=$(node -p 'require("./package.json").config.database' 2>/dev/null || true)
case "$db" in
  "" | undefined) die "package.json needs \"config\": {\"database\": \"<name>\"}" ;;
esac

running() {
  [ -f "$data/PG_VERSION" ] && "$bin/pg_ctl" -D "$data" status >/dev/null 2>&1
}

start() {
  [ -f "$data/PG_VERSION" ] || die "there is no database cluster yet. Run: npm run db:setup"
  if running; then
    return 0
  fi
  mkdir -p "$sock"
  chmod 700 "$sock"
  "$bin/pg_ctl" -D "$data" -l "$data/server.log" -w -s \
    -o "-c listen_addresses='' -c unix_socket_directories='$sock' -c unix_socket_permissions=0700" \
    start || die "PostgreSQL did not start. Its log is .pgdata/server.log"
  echo "PostgreSQL is running for this project (socket in .pgsock, no network port)."
}

stop() {
  if running; then
    "$bin/pg_ctl" -D "$data" -s -m fast -w stop
    echo "PostgreSQL has stopped."
  else
    echo "PostgreSQL is not running for this project."
  fi
}

q() {
  "$bin/psql" -X -q -h "$sock" -v ON_ERROR_STOP=1 "$@"
}

migrate() {
  target=$1
  start >/dev/null
  q -d "$target" -c "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())"
  for f in migrations/*.sql; do
    [ -e "$f" ] || continue
    name=$(basename "$f")
    case "$name" in
      *[!A-Za-z0-9_.-]*) die "migration names may use only letters, digits, _, - and .: $name" ;;
    esac
    if [ "$(q -d "$target" -tA -c "select 1 from schema_migrations where name = '$name'")" = 1 ]; then
      continue
    fi
    echo "Applying $name to $target"
    q -d "$target" -1 -f "$f" -c "insert into schema_migrations (name) values ('$name')"
  done
}

cmd=${1:-}
[ $# -gt 0 ] && shift
case "$cmd" in
  setup)
    if [ -f "$data/PG_VERSION" ]; then
      echo "The database cluster already exists in .pgdata."
    else
      "$bin/initdb" -D "$data" --auth-local=peer --auth-host=scram-sha-256 -E UTF8 --no-locale >/dev/null
    fi
    start
    for name in "$db" "${db}_test"; do
      if [ "$(q -d postgres -tA -c "select 1 from pg_database where datname = '$name'")" != 1 ]; then
        "$bin/createdb" -h "$sock" "$name"
      fi
    done
    printf 'PGHOST="%s"\nPGDATABASE="%s"\n' "$sock" "$db" > .env
    printf 'PGHOST="%s"\nPGDATABASE="%s"\n' "$sock" "${db}_test" > .env.test
    q -d "$db" -tA -c "select 1" >/dev/null
    echo "Made the databases $db and ${db}_test, reachable only from this Mac through .pgsock."
    stop
    ;;
  start) start ;;
  stop) stop ;;
  status)
    if running; then
      echo "PostgreSQL is running for this project."
    else
      echo "PostgreSQL is not running for this project."
      exit 3
    fi
    ;;
  migrate) migrate "${1:-$db}" ;;
  psql)
    start >/dev/null
    exec "$bin/psql" -X -h "$sock" -d "$db" "$@"
    ;;
  *)
    echo "usage: sh scripts/db.sh setup|start|stop|status|migrate [db]|psql [args]" >&2
    exit 2
    ;;
esac
