import pg from "pg";
// One pool of connections for the whole app. It reads PGHOST (this
// project's socket folder) and PGDATABASE from the environment, which
// npm run dev loads from the project's .env and npm test from .env.test.
export const pool = new pg.Pool();
