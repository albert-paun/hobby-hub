# Spending tracker
Import bank CSV exports, store them in PostgreSQL and see where the money
goes, with category suggestions from a small machine learning model.

## What it does
TODO: two or three sentences for someone who has never seen it: who it is
for, what they do with it, what they see.

## Architecture
| Piece | Folder | What it is |
|---|---|---|
| API | `api/` | Fastify and TypeScript on PostgreSQL, port 3000 |
| Web app | `web/` | React, TypeScript and TanStack Query, built with Vite, port 5173 |
| Importer | `importer/` | Rust compiled to WebAssembly, run in a Web Worker |
| Model | `model/` | A scikit-learn pipeline served by Flask, port 8001 |

TODO: how a CSV file travels from the import page to the database, and
where a category suggestion comes from.

## How to run
Setup ran `npm install`, made `model/.venv`, created the databases with
`npm run db:setup` and wrote the sample files with
`python3 data/make-sample.py`. Everything listens on 127.0.0.1 only; the
database has no network port at all, only a socket in `.pgsock`.
1. `npm run dev` starts the database, the API and the web app; open
   http://127.0.0.1:5173.
2. `npm test` runs the API's and the web app's tests.
3. `npm run check` runs every check: the WebAssembly build, both type
   checks, both test suites, `cargo test` in `importer/` and `pytest` in
   `model/`.
4. `npm run db:stop` stops the database. Nothing starts it at login.

TODO: how to train and start the model.

## Decisions
TODO: the choices you made and why, one short paragraph each, such as
SQL with node-postgres instead of an ORM, the import's duplicate check,
parsing in the browser with WebAssembly, and what the API does when the
model is not running.

## Next steps
TODO: what you would add next, such as sign-in, deployment and HTTPS.

## Data
`data/make-sample.py` writes made-up transactions with a fixed seed. No
real bank data is part of this project.
