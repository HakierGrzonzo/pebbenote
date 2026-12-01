# Pebbenote frontend

Web frontend for Pebbenote: Vue 3, Vue Router and Vite.

```sh
npm install
npm run dev               # dev server with hot reload
npm run build             # type check and production build
npm run test:unit         # Vitest in watch mode, add `-- --run` for a single run
npm run lint              # oxlint and eslint, with fixes
npm run format            # prettier on src/
npm run lint-check        # same as lint, without fixes (CI)
npm run format-check      # same as format, without writing (CI)
npm run openapi           # regenerate src/api/ from the local backend
```

`src/api/` is generated, don't edit it by hand. `npm run openapi` needs the
backend running locally (`docker compose up`), it reads
`http://localhost:8000/openapi.json`.
