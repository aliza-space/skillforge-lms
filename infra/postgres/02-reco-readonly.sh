#!/bin/sh
set -eu

RECO_ROLE_PASSWORD="${RECO_DB_PASSWORD:-replace_with_reco_readonly_password}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<EOSQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'reco_readonly') THEN
    CREATE ROLE reco_readonly LOGIN PASSWORD '${RECO_ROLE_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  ELSE
    ALTER ROLE reco_readonly WITH LOGIN PASSWORD '${RECO_ROLE_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END
\$\$;

ALTER ROLE reco_readonly SET default_transaction_read_only = on;
EOSQL

HAS_COURSE=$(psql -tAc "SELECT to_regclass('public.\"Course\"') IS NOT NULL" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB")
if [ "$HAS_COURSE" = "t" ]; then
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -f /usr/local/share/fsd2/grant-reco-readonly.sql
fi