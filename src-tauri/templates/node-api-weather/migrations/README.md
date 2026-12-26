# Migrations
Numbered SQL files, such as `001_stations.sql`, applied in order by
`npm run db:migrate`. Each runs in its own transaction and is recorded in the
`schema_migrations` table, so it is applied once. Never edit a migration that
has been applied: add a new one.
