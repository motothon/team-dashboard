# 自動更新

表示に成功したあと、開いている件数から次の取得までの間隔を決めて予約する。

## Sub-features

- `interval-formula` は `max(1800000, (openPages + 2 + openCount) * 3600000 / 50)`。
- `interval-samples` は 15、48、50、101、152 件で 1800000、3672000、3816000、7560000、11232000。
- `interval-boundary` は期限の 1ms 前には取得せず、期限ちょうどで取得する。
- `interval-keeps` は更新のあと、絞り込み、集計、マージ済み、ラベルが残る。

## How to get to it (user POV)

- 「表示」のあと、開いている件数に応じた間隔で一覧が取り直される。
- 件数の少ないリポジトリは 30 分。152 件は約 3.1 時間。
- 最終更新は `#updated-at`。

## Driving it with puppeteer-core

Preconditions:

- 時計の差し替えが入っている。1000ms 以上の `setTimeout` だけが仮想時刻で動く。
- `__pending()` が予約を返す。

- **間隔.** 表示のあと `__pending()[0].delay` が式の値と一致する。152 件では 11232000 であり、11952000 ではない。
- **1ms 前.** `__setOffset(fireAt - __clockStart - 1)`。GET も `#updated-at` も増えない。
- **期限.** `__fireNext()`。GET が増え、マージ済みの行数と集計と `#filters` が残る。
- **件数.** `node lib/fixtures.mjs --open 15 --merged 2` のように件数を変えて同じことを繰り返す。
- **証拠.** `screens/C12-152.png` と `timers.jsonl`。

## Gotchas

- 見積もりのページ数は `max(1, ceil(openCount / 100))` に閉じた一覧の 2 を足す。マージ済みの件数は足さない。
- 1000ms 未満のタイマーは壁時計のまま。検証で短く待たない。
- `__setOffset` はページ開始からの絶対オフセット。
