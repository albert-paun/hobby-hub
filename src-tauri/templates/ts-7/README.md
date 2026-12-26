# TypeScript Handbook
A Node project for typing the TypeScript Handbook's examples. Setup ran
`npm install` (public npm registry, see `.npmrc`).
1. `npm start` compiles `src/` with `tsc` into `dist/` and runs
   `dist/index.js`, which prints `Hello from Hobby Hub!`.
2. `npm run typecheck` runs the type checker without writing any files.
   Its errors, such as `TS2554`, are usually the lesson.
3. Each part of the course adds a file in `src/`, such as
   `src/02-everyday.ts`. Run one with `npm run part dist/02-everyday.js`.
