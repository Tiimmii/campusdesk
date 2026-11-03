#!/usr/bin/env bash
# Applies every migration, then the platform seeds, to a HOSTED Supabase
# database. Safe to rerun: versions already recorded in
# supabase_migrations.schema_migrations are skipped, and the seeds are upserts.
#
# Needs SUPABASE_DB_URL: the Session pooler connection string from the
# dashboard (Connect > Session pooler), with the database password filled in.
# Read it from the environment or from .env.vercel. The password never enters
# the repository.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -z "${SUPABASE_DB_URL:-}" ] && [ -f .env.vercel ]; then
  SUPABASE_DB_URL="$(grep -E '^[[:space:]]*SUPABASE_DB_URL[[:space:]]*=' .env.vercel | head -1 | sed -E 's/^[^=]*=[[:space:]]*//; s/^["'\'']//; s/["'\'']$//')"
fi
if [ -z "${SUPABASE_DB_URL:-}" ]; then
  echo "SUPABASE_DB_URL is not set (environment or .env.vercel)." >&2
  exit 1
fi

PSQL="$(command -v psql || echo /opt/homebrew/opt/libpq/bin/psql)"
run() { "$PSQL" "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -q "$@"; }

echo "Connecting..."
run -Atc "select 'connected to ' || current_database() || ' as ' || current_user" 
run -c "create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text primary key, statements text[], name text);"

applied=0; skipped=0
for file in supabase/migrations/*.sql; do
  base="$(basename "$file" .sql)"
  version="${base%%_*}"
  name="${base#*_}"
  if [ "$(run -Atc "select count(*) from supabase_migrations.schema_migrations where version = '$version'")" != "0" ]; then
    skipped=$((skipped + 1)); continue
  fi
  echo "  applying $base"
  run --single-transaction -f "$file"
  run -c "insert into supabase_migrations.schema_migrations (version, name) values ('$version', '$name')"
  applied=$((applied + 1))
done
echo "Migrations: $applied applied, $skipped already present."

echo "Seeding the platform catalog and permissions..."
for seed in supabase/seeds/001_platform_catalog.sql supabase/seeds/002_permission_catalog.sql; do
  run --single-transaction -f "$seed"
done
run -Atc "select 'modules: ' || (select count(*) from public.modules) || ', role templates: ' || (select count(*) from public.role_templates) || ', permissions: ' || (select count(*) from public.permissions)"
echo "Done."
