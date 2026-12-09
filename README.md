# team-dashboard

公開リポジトリの、開いているプルリクエストと直近にマージされたプルリクエストを一覧する静的サイトです。GitHub REST API をトークンなしで呼びます。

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

表示された URL を開き、`owner/repo` を入力して「表示」を押します。一覧を出したあとは、自動で再取得します。タブを隠している間は止まり、「今すぐ更新」ですぐ再取得できます。最終更新時刻と、次に API を呼べる時刻は、ブラウザのローカル時刻です。

## 制約

GitHub REST API をトークンなしで呼びます。上限は 1 時間に 60 回です。

一覧は、開いているPRの全ページと、閉じたPR最大2ページです。直前の応答で残り回数が 0 のときは、次の一覧の呼び出しを送りません。まだ一覧を出していない最初の表示で、開いているPRを取り終えた時点で残り回数が 0、かつ保存した状態がないときは、閉じたPRは取得しません。開いているPRを「状態未取得」で表示し、一覧のレート制限のメッセージと、残り回数・次に取れる時刻を一緒に出します。その集計では、マージ済みと、全行が状態未取得のときのレビュー待ち・要修正・合格を「0件」ではなく「未取得」にします。絞り込みでマージ済みを選ぶと「マージ済みは未取得です。」と出します。一覧を出したあとの更新で同じ状況になったときは、保存した状態が空でも直前の一覧を残し、上限エラーを出します。保存した状態があるときも、一覧の取得失敗として扱います。レビューは、`updated_at` が保存した値と同じPRでは取り直さず、ブラウザに保存した状態を使います。取り直すPRは `updated_at` の新しい順に、応答の残り回数から次の一覧分（開いているページ数 + 2）を引いた回数だけ取得します。取り切れなかったPRは「状態未取得」です。

画面に残り回数と、次に取れる時刻を出します。レビューの取得中に 403 または 429 を受けると、その表示では新しい呼び出しを止め、取れた状態だけを表示します。一覧の取得が失敗したときは、直前の一覧を残します。

状態未取得が残っているときの次の自動更新は、30 分とリセット時刻までの時間のうち遅い方です。全部取れているときは、30 分と、直前の表示で実際に呼んだ回数 ÷ 50 × 60 分のうち遅い方です。手動更新を短時間に繰り返すと、上限に達することがあります。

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
- `src/github.ts` — `fetchOpenPullRequests("owner/repo")` が開いている `PullRequest[]` を返す。`fetchRecentMergedPullRequests` は直近にマージされたPRを最大10件、`fetchPullRequestReviews` は1件分のレビューを返す
- `src/loadDashboard.ts` — `loadDashboardPullRequests("owner/repo")` が開いているPRと直近マージを返す。変わっていないPRは保存した状態を使い、上限内のPRだけレビューを取る。取れなかったPRの状態は null（画面では状態未取得）
- `src/reviewCache.ts` — 開いているPRの状態を `updatedAt` と一緒に localStorage へリポジトリごとに保存する。使えない値は読み飛ばす
- `src/reviewStatus.ts` — `ReviewStatus` と `REVIEW_STATUSES`（`awaiting_review` / `changes_requested` / `approved` / `merged`）。画面は `listedStatusOf` の `ListedStatus`（`ReviewStatus` か、状態未取得の `unfetched`）。`reviewStatusLabel` が日本語（レビュー待ち・要修正・合格・マージ済み）。絞り込みと集計はこの一覧を共有する。レビュアーごとの最新は `APPROVED`・`CHANGES_REQUESTED`・`DISMISSED` のうち最も新しいもの。`COMMENTED` と `PENDING` は無視する。`DISMISSED` が最新のレビュアーは承認にも要修正にも数えない
- `src/filter.ts` — `filterPullRequests` が取得済みの行を状態と作成者で絞る。画面の状態は `listedStatusOf`。状態を選ぶと状態未取得の行は隠れる。条件は描き直しても残る
- `src/summary.ts` — `summarizePullRequests(pullRequests, statusOf, statuses)` が状態別・作成者別の件数を返す。画面は絞り込み前の全件を渡す
- `src/render.ts` — `renderPullRequestList(pullRequests, container)` が一覧描画の唯一の入口。渡された全件の集計を一覧の上に出し、表は絞り込んだ行だけを描く
- `src/status.ts` — `listStatus`（`open` / `draft`）。旧・未使用。画面は `listedStatusOf` / `REVIEW_STATUSES` を使う。既存テストの例として残している
- `src/autoRefresh.ts` — 再取得の間隔、タブ非表示の停止、失敗しても直前の一覧を残す判断。再取得は `loadDashboardPullRequests` を通す。次の間隔は `refreshDelayMs`（全部取れていれば実際の呼び出し回数、状態未取得が残っていればリセット時刻）
