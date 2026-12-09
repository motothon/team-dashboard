# 一覧と状態

開いているプルリクエストと直近のマージ済みが、タイトル、作成者、4種類の状態ラベルで並ぶ。

## Sub-features

- `list-open` は開いている行を出す。
- `list-merged` はマージ済みを最大10件出す。
- `list-colors` は4状態の文字色と背景色がすべて異なる。
- `list-classifier` は COMMENTED と PENDING を無視した判定と全行が一致する。

## How to get to it (user POV)

- `#repository` に `owner/repo` を入れ、`#submit` の「表示」を押す。
- 一覧は `#pr-list` の `table.pr-list` と `tr.pr-row`。行は `data-number` と `data-status` を持つ。
- 行の中は `.pr-title`、`.pr-author`、`.pr-status-label`。ラベルの文字は レビュー待ち、要修正、合格、マージ済み。

## Driving it with puppeteer-core

Preconditions:

- preview が 200 を返している。
- 合成の `fixture/screen` には4状態がすべて含まれる。

- **表示する.** `page.$eval("#repository", (element, value) => { element.value = value; }, "fixture/screen")` のあと `page.click("#submit")`。`#submit` が有効に戻るまで待つ。
- **行を読む.** `tr.pr-row` に開いている状態と `data-status="merged"` の両方がある。
- **色.** 各 `.pr-status-label` の `getComputedStyle` の `color` と `backgroundColor` を、4つの `data-status` で比べ、どちらも4つとも異なる。
- **判定.** レビューの並びに COMMENTED と PENDING を無視し、画面の `data-status` と一致する。承認のあとのコメントは合格のまま、要修正のあとのコメントは要修正のまま。
- **証拠.** `screens/C04-statuses.png` と `screens/C22-comments.png`。

## Gotchas

- 状態の正は `reviewStatusOf` であり、`listStatus` の open / draft ではない。
- マージ済みの行にレビューリクエストは飛ばない。
- 色は計算後の `rgb(...)` で比べる。スタイルシートの16進のままでは比べない。
