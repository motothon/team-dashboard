# エラー

取得に失敗したときのメッセージと、一度出せた一覧を失敗のあとも残す動きを見る。

## Sub-features

- `error-rate-limit` は初回の 403 と 429 で rate_limit。一覧はなく、`#filters` は hidden。次は 3600000ms。
- `error-unavailable` は 500 で unavailable。
- `error-not-found` は 404 で not_found。
- `error-invalid` は `owner/repo` でない入力で invalid_repository。リクエストは 0。
- `error-empty` は 0 件で「開いているプルリクエストはありません。」と「合計 0件」。
- `error-keeps-list` は表示したあとの 500、403、429 でも、絞り込みを変えてエラー、一覧、集計、最終更新が残る。

## How to get to it (user POV)

- 失敗すると `#message`（role=status）の `data-kind` が `rate_limit`、`unavailable`、`not_found`、`invalid_repository`、`empty` のどれかになる。
- 一度一覧が出たあとの失敗では、直前の一覧と「最終更新」が残る。

## Driving it with puppeteer-core

Preconditions:

- モックが `https://api.github.com/` だけを横取りしている。
- 200 は `x-ratelimit-limit`、`x-ratelimit-remaining`、`x-ratelimit-reset` を付ける。403 と 429 は残量 0 と、同じ 3 つのヘッダを付ける。

- **初回の制限.** すべての GET を 403、別の実行で 429 にする。`data-kind` は `rate_limit`。`tr.pr-row` は 0。`#filters` は hidden。`.pr-summary` はない。`__pending()[0].delay` は 3600000。
- **500 と 404.** `data-kind` は `unavailable` と `not_found`。
- **形式.** `#repository` を `not a repo` にして `#submit`。GET は 0。`data-kind` は `invalid_repository`。
- **0件.** `fixture/empty`。メッセージは「開いているプルリクエストはありません。」。合計は「合計 0件」。
- **再取得の失敗.** 成功させたあと GET を 500、403、429 にして `#refresh-now`。続けて `#filter-status` を `changes_requested`、`merged`、作成者 `user:cara`、`approved`、`*` の順に変える。エラーと集計と最終更新が残る。合格と cara の組み合わせは 0 件で `.pr-filter-empty` が出る。500 の次の間隔は通常の間隔、403 と 429 は 3600000。その後の成功でメッセージが消え、最終更新が進む。
- **証拠.** `screens/C16-403.png`、`screens/C17.png`、`screens/C18.png`、`screens/C19-invalid.png`、`screens/C20-empty.png`、`screens/C21-500.png`。

## Gotchas

- 最初の失敗は一覧を空にする。2回目以降の失敗は一覧を残す。同じメッセージでも DOM が違う。
- 入力の形式違いは fetch の前に決まる。モックの応答回数で判定しない。
- 絞り込みを変えても、失敗のメッセージは消えない。
