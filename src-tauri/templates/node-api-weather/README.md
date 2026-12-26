# Weather API
A Fastify API in TypeScript on this project's own PostgreSQL. Setup ran
`npm install` and `npm run db:setup`, which made the databases `weather` and
`weather_test` in `.pgdata` and wrote `.env` and `.env.test`.
1. `npm run dev` starts the database and the API on http://127.0.0.1:3000,
   and restarts the API when a file changes.
2. `npm test` runs the tests in `test/` against `weather_test`.
3. `npm run typecheck` checks the types; Node itself only removes them.
4. `npm run db:migrate` applies new files in `migrations/`.
5. `npm run psql` opens psql on `weather`.
6. `npm run db:stop` stops the database. Nothing starts it at login.
The database has no network port: it listens only on a socket in `.pgsock`
that only your macOS user can open, and lets in only that user.
`data/` holds made-up stations and a few thousand hourly readings.
