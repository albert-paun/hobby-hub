# Migrations
Numbered SQL files, such as `001_transactions.sql`, applied in order by
`npm run db:migrate` (and by the API's tests, on `spending_test`). Each runs
in its own transaction and is recorded in the `schema_migrations` table, so
it is applied once. Never edit a migration that has been applied: add a new
one. They sit here, next to `scripts/db.sh`, because that script applies
`migrations/*.sql` from the project's top folder.
