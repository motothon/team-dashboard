# team-dashboard

## 概要

概要、セットアップ、画面の動きは [README](README.md) にあります。

進め方はチームのルールに従う。

## 技術スタック

実行時の依存はありません。依存は `package.json` の `devDependencies` だけです。

- Node.js は `package.json` の `engines` で `>=22` です。CI は `.github/workflows/ci.yml` で Node.js 22 を使います。
- TypeScript は `~5.8.3` です。Vite は `^6.3.5` です。Vitest は `^5.1.2` です。happy-dom は `^21.0.4` です。ESLint は `^10.16.0` です。`@eslint/js` は `^10.0.1` です。globals は `^17.15.0` です。typescript-eslint は `^8.75.0` です。`@eslint-community/eslint-plugin-eslint-comments` は `^4.8.1` です。knip は `^6.55.0` です。
- `package.json` の `type` は `module` です。
- `tsconfig.json` の `target` は `ES2022`、`module` は `ESNext` です。`strict`、`noEmit`、`noUnusedLocals`、`noUnusedParameters`、`allowImportingTsExtensions` が有効です。`include` は `src` です。

## CI と同じコマンド

`.github/workflows/ci.yml` の job `verify` は、次の順で実行します。

1. `npm ci`
2. `npm run typecheck`
3. `npm run lint`
4. `npm run knip`
5. `npm test`
6. `npm run build`

`package.json` の scripts は次のとおりです。

- `dev` は `vite` です。CI は `dev` を実行しません。
- `build` は `vite build` です。
- `test` は `vitest run` です。
- `typecheck` は `tsc --noEmit` です。
- `lint` は `eslint . --max-warnings 0` です。
- `knip` は `knip` です。

## フォルダ構成とテストの置き方

`index.html` は `/src/main.ts` を読みます。実装は `src/*.ts` です。テストは隣の `src/*.test.ts` です。`vite.config.ts` の `test.include` は `src/**/*.test.ts` です。

`src/glue.test.ts` と `src/render.test.ts` の先頭行は `// @vitest-environment happy-dom` です。それ以外のテストファイルに `@vitest-environment` はありません。`vite.config.ts` は `test.environment` を指定しません。

`fetch` を使うテストは `vi.stubGlobal` で `fetch` を差し替えます。例は `src/github.test.ts` です。テストは実 GitHub API を呼びません。

ビルドの出力先は `dist/` です。`.gitignore` は `node_modules`、`dist`、`*.local`、`verification-artifacts/` を除外します。

## 守ってほしい既存の書き方

相対 import は `.ts` を付けます。型だけの import は `import type` です。

識別子とコメントは英語です。画面に出す文は日本語です。

`src/github.ts` の `fetchPage` は `Accept` に `application/vnd.github+json` を付けます。`X-GitHub-Api-Version` は `2022-11-28` です。`Authorization` は送りません。

取得は `src/github.ts` と `src/loadDashboard.ts` です。一覧を描く入口は `src/render.ts` の `renderPullRequestList` です。モジュールの役割は [README のモジュール](README.md#モジュール) にあります。

## このリポジトリ特有の注意

画面上の上限の扱いは [README の制約](README.md#制約) にあります。

トークンなしの GitHub REST API の上限は [README の制約](README.md#制約) にあります。根拠は `src/autoRefresh.ts` のコメントです。`AUTOMATIC_REQUEST_BUDGET` は 50 です。同じコメントは、残る 10 回を手動更新に残すと書いています。`REFRESH_INTERVAL_MS` は 30 分です。`RATE_LIMIT_WAIT_MS` は 1 時間です。

`src/github.ts` の取得 URL は `per_page=100` です。`MAX_PAGES` は 10 です。`MERGED_MAX_PAGES` は 2 です。`RECENT_MERGED_LIMIT` は 10 です。`REVIEW_MAX_PAGES` は 3 です。

`src/loadDashboard.ts` の `REVIEW_CONCURRENCY` は 4 です。`CLOSED_PAGES_RESERVED` は 2 です。

テストは `fetch` をモックします。トークンなしの呼び出しは、[README の制約](README.md#制約) の 1 時間 60 回を共有するためです。

## 検証スキル

検証スキルの場所は `.cursor/skills/verify-team-dashboard/` です。入口は `.cursor/skills/verify-team-dashboard/scripts/run.sh` です。流し方は [SKILL.md](.cursor/skills/verify-team-dashboard/SKILL.md) にあります。
