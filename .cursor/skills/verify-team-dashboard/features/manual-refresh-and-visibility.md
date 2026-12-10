# 手動更新とタブ

「今すぐ更新」で最終更新を進め、次の予約を取り直す。タブを隠している間は予約もリクエストもしない。

## Sub-features

- `refresh-now` は `#refresh-now` で取得し、`#updated-at` が進む。
- `refresh-reschedule` は押した時点から間隔を予約し直す。
- `hidden-quiet` は hidden の間、予約も GET も 0。
- `visible-once` は再表示のとき、期限を過ぎていれば 1 回だけ取得する。

## How to get to it (user POV)

- 一覧のあと、`#refresh-now` の「今すぐ更新」が押せる。
- ブラウザのタブを隠すと自動更新が止まり、戻すと必要なら 1 回取る。

## Driving it with puppeteer-core

Preconditions:

- `fixture/screen` が表示され、`__pending()` が 1 件ある。
- 仮想時刻は `__setOffset` で動かす。表示の切り替えは `__setVis`。

- **時刻を進める.** `__setOffset(2000)`。30分の予約はまだ発火しない。
- **今すぐ更新.** `page.click("#refresh-now")`。`#submit` が有効に戻るまで待つ。`#updated-at` の文字が変わり、`__pending()[0].fireAt` が前と異なる。
- **隠す.** `__setVis("hidden")`。`__pending()` は空。間隔を過ぎるまで `__setOffset` しても GET は増えない。
- **戻す.** `__setVis("visible")`。増えるのは一覧の GET（開いているページと閉じたページ）だけ。レビューはキャッシュに残っていれば取り直さない。
- **証拠.** `screens/C24-refresh.png` と `screens/C23-visibility.png`。

## Gotchas

- 同じ秒のまま再取得すると `#updated-at` が変わらない。押す前に仮想時刻を 1 秒以上進める。
- hidden は `visibilityState` と `hidden` の両方を替え、`visibilitychange` を発火する。
- 再表示で期限前なら、残りの時間だけ予約し直す。期限後だけ即時の 1 回になる。
