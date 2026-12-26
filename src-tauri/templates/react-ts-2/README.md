# Weather dashboard
A React and TypeScript front end for the Weather API from the Node.js API
with PostgreSQL course. Setup ran `npm install` (public npm registry, see
`.npmrc`).
1. `npm run dev` serves the app on http://127.0.0.1:5173. Requests to
   `/api/...` go to the API on 127.0.0.1:3000 with `/api` removed, so start
   the API in a second terminal with `(cd ../node-api && npm run dev)`.
2. `npm test` runs the tests in `src/` with Vitest; `npm test -- <file>` runs
   one file.
3. `npm run typecheck` runs `tsc -b`, which checks the app, its tests and
   `vite.config.ts` without writing files.
4. `npm run build` type-checks and bundles the app into `dist/`;
   `npm run preview` serves that build on 127.0.0.1.
Each part of the course adds its test files to `src/`; they say what the
part's code must do.
