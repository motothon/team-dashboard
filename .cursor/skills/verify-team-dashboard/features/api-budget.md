# API の回数

1回の表示と、最初の表示を含む1時間に、トークンなしの API を何回 GET するかを数える。

## Sub-features

- `budget-display` は1回の表示の GET が `max(R, 1)` 以下。R はその段階の開始時の残量。一覧と全レビューがその予算を超える表示は、`max(R - openPages - 2, openPages + closedPages)` の ±1 でもある。
- `budget-samples` は qs と team-dashboard と、残量 60 の express モックを記録する。express は 2 ページ開いているので `60 - 2 - 2 = 56`。許容は 55 から 57。
- `budget-hour` は時計を 3600000ms 進めた合計。qs と team-dashboard と express は 60 以下。express が超えたときだけ known_gap。
- `budget-after-403` は 403 または 429 の応答がブラウザに届いたあとに始まった GET。目標は 0。届く前に送っていた並行リクエストは数えない。403 と 429、残量 60 と 5 を見る。

## How to get to it (user POV)

- 利用者はトークンを入れない。公開 API は 1 時間に 60 回。
- 一覧を開くと、開いているページ、閉じたページ、開いている各 PR のレビューを取る。
- 件数が多いリポジトリは、1回の表示だけで 60 回を超えうる。

## Driving it with puppeteer-core

Preconditions:

- OPTIONS は回数に入れない。再生した GET は入れる。実ネットワークは各 URL の最初の1回だけ。
- `policy.json` の `defaultRemaining` は 5000。express の上限測定は `expressRemaining` の 60。
- `maxGetsPerDisplay` は null。数値にしたとき、それを超えた表示は fail。

- **表示.** `requests.jsonl` のその phase の GET を数える。qs は `ljharb/qs`、team-dashboard は `motothon/team-dashboard`、express は残量 60 の `fixture/express`。
- **1時間.** 残量 60 の express を表示したあと `__setOffset` を予約ごとに進め、合計オフセットを 3600000 にする。途中の再取得は、予約が期限を迎えるたびに1回。
- **403 のあと.** 残量 60 ではレビューの先行分の先頭を 403 と 429 にする。残量 5 では 3 件目の GET を 403 と 429 にする。応答を返したあとに始まった GET を数える。
- **残量.** 30 以上で両方、20 以上 30 未満で team-dashboard だけ、20 未満で実データを skipped。
- **証拠.** `requests.jsonl` と `summary.json` の `calls`。

## Gotchas

- 実データの件数は変わる。件数が予算より少なければ `GET <= max(R, 1)` だけ。予算を超える件数は `max(R - openPages - 2, openPages + closedPages)` の ±1。R はモックでは段階の開始残量、実データでは最初の 200 の `x-ratelimit-remaining` に 1 を足した値。
- 下限を一覧の GET にする。アプリは開いているページと閉じたページを先に取り、そのあとで予約を引く。`R - openPages - 2` のままにすると、残量 3 で開いているページ 1 と閉じたページ 1 のとき期待値が 0 になり、残量がさらに少ないと負になる。幅の判定をそのとき省くと、`max(R, 1)` 以下の取り過ぎも通る。
- 幅を ±1 にする。express の計測は 56 で、同じモックのばらつきは 0。差が 2 の 58 は予約を 0 にしたとき、差が 7 の 49 は予約を 9 にしたときなので、幅を 2 にすると 58 が通る。
- 残量 60 の express は、開いているページ数 P と閉じた一覧の予約 2 を引いた `60 - P - 2` で止まる。P が 2 のとき 56。合格は 55、56、57。
- 失敗の応答より前に飛んでいた GET は、応答のあとにもログに残る。C14 はそこを数えない。
- `--real skip` は実 API を呼ばない。繰り返しの確認はこちらを使う。
