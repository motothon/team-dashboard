# 集計

一覧の上に、絞り込み前の全件の合計と、状態別・作成者別の件数を出す。

## Sub-features

- `summary-total` は `合計 N件`。N は見えている行数ではなく全件。
- `summary-status` は4状態を、0件でも順に出す。
- `summary-author` は作成者を件数の多い順に出す。
- `summary-empty-filter` は絞り込みが0件でも集計が残り、`.pr-filter-empty` が出る。

## How to get to it (user POV)

- 一覧を出すと `#pr-list` の先頭に `.pr-summary` がある。
- 合計は `.pr-summary-total`。内訳は `.pr-summary-group` の `.pr-summary-label` と `.pr-summary-count`。
- 該当がなければ `.pr-filter-empty` に「該当するプルリクエストはありません。」と出る。

## Driving it with puppeteer-core

Preconditions:

- `fixture/screen` は全件 11。合計の文字は `合計 11件`。
- cara に合格の行はない。

- **全件.** 表示直後の `.pr-summary-total` が行数と一致する。状態の4ラベルと件数が、独立した集計と一致する。
- **0件に絞る.** `page.select("#filter-status", "approved")` と `page.select("#filter-author", "user:cara")`。`tr.pr-row` は 0。`.pr-summary` と `合計 11件` は残る。`.pr-filter-empty` が出る。
- **152件.** `fixture/express` は 162 行。合計は `合計 162件`。状態と作成者の件数は生成器の期待値と一致する。
- **証拠.** `screens/C06-filter-empty.png` と `screens/C10-express.png`。

## Gotchas

- 集計の入力は絞り込み前の配列。絞り込み後の行数と合計が一致するとは限らない。
- 0件のリポジトリは「合計 0件」と「開いているプルリクエストはありません。」であり、`.pr-filter-empty` は出ない。
- 作成者が空のラベルは「（作成者不明）」。
