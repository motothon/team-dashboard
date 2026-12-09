# 自動更新

表示に成功したあと、その表示の GET 数から次の取得までの間隔を決めて予約する。

## Sub-features

- `interval-formula` は取り切った表示では `max(1800000, gets * 3600000 / 50)`。gets はその表示で実際に出した GET。状態未取得が残る表示では `max(1800000, reset までの時間)`。
- `interval-samples` は 15、48、50、101、152 件。期待値は各表示の GET からその式で求める。固定のミリ秒は使わない。
- `interval-boundary` は期限の 1ms 前には取得せず、期限ちょうどで取得する。
- `interval-keeps` は更新のあと、絞り込み、集計、マージ済み、ラベルが残る。

## How to get to it (user POV)

- 「表示」のあと、その表示の GET 数に応じた間隔で一覧が取り直される。
- 件数が少ないと 30 分。GET が 50 を超えると 1 時間より長い。
- 最終更新は `#updated-at`。

## Driving it with puppeteer-core

Preconditions:

- 時計の差し替えが入っている。1000ms 以上の `setTimeout` だけが仮想時刻で動く。
- `__pending()` が予約を返す。

- **間隔.** 表示のあと `__pending()[0].delay` が、その表示の GET から求めた式と一致する。152 件ではマージ済み 10 件を足した 11952000 ではない。
- **1ms 前.** `__setOffset(fireAt - __clockStart - 1)`。GET も `#updated-at` も増えない。
- **期限.** `__fireNext()`。GET が増え、マージ済みの行数と集計と `#filters` が残る。
- **件数.** `node lib/fixtures.mjs --open 15 --merged 2` のように件数を変えて同じことを繰り返す。
- **証拠.** `screens/C12-152.png` と `timers.jsonl`。

## Gotchas

- 間隔に使う GET は、その表示が実際に出した数。マージ済みの件数は足さない。
- 1000ms 未満のタイマーは壁時計のまま。検証で短く待たない。
- `__setOffset` はページ開始からの絶対オフセット。
