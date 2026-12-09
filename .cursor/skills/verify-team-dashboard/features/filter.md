# 絞り込み

取得済みの行を、状態と作成者で狭める。この操作では API を呼ばない。

## Sub-features

- `filter-status` は状態を1つに絞る。
- `filter-author` は作成者を1人に絞る。
- `filter-both` は両方を同時に掛ける。
- `filter-reset` は「すべて」で全行に戻す。

## How to get to it (user POV)

- 一覧を出したあと、`#filters` の hidden が外れる。
- 「状態」は `#filter-status`。選択肢は すべて、レビュー待ち、要修正、合格、マージ済み。
- 「作成者」は `#filter-author`。値は `user:<login>`。すべて の値は `*`。

## Driving it with puppeteer-core

Preconditions:

- `fixture/screen` の一覧が出ている。GET 数を記録しておく。

- **状態.** `page.select("#filter-status", "changes_requested")`。残る行の `data-status` はすべて `changes_requested`。
- **作成者.** `page.select("#filter-status", "*")` のあと `page.select("#filter-author", "user:bea")`。作成者が bea の行だけが残る。
- **組み合わせ.** `page.select("#filter-status", "changes_requested")`。bea の要修正だけが残る。
- **戻す.** `page.select("#filter-status", "*")` と `page.select("#filter-author", "*")`。行数が表示直後に戻る。
- **API.** この間の `https://api.github.com/` への GET は増えない。
- **証拠.** `screens/C05-filters.png`。

## Gotchas

- `#filters` は最初 hidden。取得が成功するまで選択肢はない。
- 作成者不明の値は `user:` で、表示は「（作成者不明）」。
- 絞り込みは `#pr-list` だけを描き直す。`#message` と `#updated-at` は変えない。
