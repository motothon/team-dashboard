# team-dashboard verification map

公開リポジトリの開いているプルリクエストと、直近にマージされたプルリクエストを、トークンなしで一覧する。このディレクトリが検証の地図である。

## Sub-features

- [一覧と状態](./list-and-status.md) は4状態のラベルと色。
- [絞り込み](./filter.md) は状態と作成者。API は呼ばない。
- [集計](./summary.md) は全件の件数。絞り込みで 0 件でも残る。
- [自動更新](./auto-refresh.md) はその表示の GET 数から間隔を決める。
- [手動更新とタブ](./manual-refresh-and-visibility.md) は今すぐ更新と、隠している間の停止。
- [エラー](./errors.md) は形式違い、404、500、403、429、0件、失敗した再取得。
- [API の回数](./api-budget.md) は1回の表示と1時間の GET。

## How to get to it (user POV)

- ブラウザで配信中の `http://127.0.0.1:<port>/` を開く。
- リポジトリ欄に `owner/repo` を入れ、「表示」を押す。
- 実データは `ljharb/qs` と `motothon/team-dashboard`。合成データは `fixture/screen`、`fixture/express`、`fixture/empty`。

## Driving it with puppeteer-core

Preconditions:

- `./scripts/doctor.sh` が終了コード 0。
- `./scripts/launch.sh` がポートを出し、その PID が `verification-artifacts/.run/server.pid` にある。
- 駆動するのはこの実行が起動したインスタンスだけ。

- **スイート.** `./scripts/run.sh --suite all`。作業中の繰り返しは `./scripts/run.sh --suite all --real skip`。
- **1機能.** `./scripts/run.sh --suite screen`、`--suite mock`、`--suite real`、`--suite static`。
- **入力.** `page.$eval("#repository", (element, value) => { element.value = value; }, "ljharb/qs")` のあと `page.click("#submit")`。`#submit` が有効に戻り、`#message` の `data-kind` が `loading` でなくなるまで待つ。
- **証拠.** `verification-artifacts/<SHA>/summary.json` と `screens/`。cleanup のあとにも残る。

## Gotchas

- トークンも `Authorization` も付けない。
- 実データを続けて流すときは、残量が戻るまで約20分空ける。
- 絞り込みは取得済みの行だけを使う。ここで API が増えたら失敗。
- マージ済みは最大10件。間隔はその表示の GET 数から決まり、マージ済みの件数は足さない。
- タブが hidden の間に時計を進めても、予約もリクエストも増えない。
