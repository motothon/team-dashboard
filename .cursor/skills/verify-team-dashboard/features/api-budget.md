# API の回数

1回の表示と、最初の表示を含む1時間に、トークンなしの API を何回 GET するかを数える。

## Sub-features

- `budget-display` は1回の表示の GET が「開いているページ数 + 閉じたページ数 + 開いている件数」。
- `budget-samples` は qs と team-dashboard と express モックを、その式で記録する。
- `budget-hour` は時計を 3600000ms 進めた合計。qs と team-dashboard は 60 以下。express は超えるので known_gap。
- `budget-after-403` は 60 回目以降を 403 にしたとき、最初の 403 のあとの GET。目標は 0。main では 95 なので known_gap。

## How to get to it (user POV)

- 利用者はトークンを入れない。公開 API は 1 時間に 60 回。
- 一覧を開くと、開いているページ、閉じたページ、開いている各 PR のレビューを取る。
- 件数が多いリポジトリは、1回の表示だけで 60 回を超えうる。

## Driving it with puppeteer-core

Preconditions:

- OPTIONS は回数に入れない。再生した GET は入れる。実ネットワークは各 URL の最初の1回だけ。
- `policy.json` の `maxGetsPerDisplay` は null。数値にしたとき、それを超えた表示は fail。
- `strict` が true のとき、C14 の known_gap は fail。

- **表示.** `requests.jsonl` のその phase の GET を数える。qs は `ljharb/qs`、team-dashboard は `motothon/team-dashboard`、express は `fixture/express` の 152 件。
- **1時間.** 最初の表示のあと `__setOffset` を予約ごとに進め、合計オフセットを 3600000 にする。途中の再取得は、予約が期限を迎えるたびに1回。
- **403 のあと.** express の 60 回目以降の GET を 403 にする。最初の 403 より後の GET を数える。
- **残量.** 30 以上で両方、20 以上 30 未満で team-dashboard だけ、20 未満で実データを skipped。
- **証拠.** `requests.jsonl` と `summary.json` の `calls`。

## Gotchas

- 実データの件数は変わる。固定の 12 や 7 ではなく、その実行のページ数と開いている件数から式を作る。
- express の 155 は 2 開いているページ + 1 閉じたページ + 152 件。1時間でも次の予約は来ないので 155 のまま。60 を超える。
- 60 回目の 403 で取得を止めても、すでに飛んだ GET は戻らない。main では最初の 403 のあとに 95 回出る。
- `--real skip` は実 API を呼ばない。繰り返しの確認はこちらを使う。
