# team-dashboard

公開リポジトリの、開いているプルリクエスト（タイトル・作成者・状態）を一覧する静的サイトです。GitHub REST API をトークンなしで呼びます。

Vite を使う理由: TypeScript を追加の実行時依存なしで静的ファイルにまとめられ、同じ設定で Vitest を動かせるためです。

## セットアップ

Node.js 22 以降が必要です。

```bash
npm install
```

## 起動

```bash
npm run dev
```

表示された URL を開き、`owner/repo` を入力して「表示」を押します。一覧を出したあとは 30 分ごとに再取得します。タブを隠している間は止まり、「今すぐ更新」ですぐ再取得できます。最終更新時刻はブラウザのローカル時刻です。

静的ファイルを出力する場合:

```bash
npm run build
```

生成物は `dist/` です。このディレクトリをそのまま配信できます。

## テスト

```bash
npm test
npm run typecheck
```

`npm test` はデータ取得（API レスポンスから `PullRequest` への変換）とエラー処理を、ネットワークをモックして確認します。

## モジュール

後続の変更が同じ入口を使えるように、役割を分けています。

- `src/types.ts` — `PullRequest`（`number`, `title`, `url`, `author`, `draft`, `state`, `merged`, `createdAt`, `updatedAt`）
- `src/github.ts` — `fetchOpenPullRequests("owner/repo")` が `PullRequest[]` を返す
- `src/render.ts` — `renderPullRequestList(pullRequests, container)` が一覧描画の唯一の入口
- `src/status.ts` — 行に出す状態ラベル（現在は `open` / `draft`）
- `src/autoRefresh.ts` — 再取得の間隔、タブ非表示の停止、失敗しても直前の一覧を残す判断
