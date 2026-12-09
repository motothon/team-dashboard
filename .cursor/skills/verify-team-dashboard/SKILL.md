---
name: verify-team-dashboard
description: "team-dashboard の画面を puppeteer-core で動かし、静的チェック・モック・公開リポジトリの実データで検証して証拠を残す。検証botが合否を判断する前に使う。"
---

# verify-team-dashboard

検証の実行と証拠の保存だけを行う。合否の最終判断と報告は検証botが行う。トークンは使わない。`Authorization` ヘッダが付いたリクエストが出たら fail にする。このスキルは Linux 専用で、プロセスの生死は `/proc/<pid>/stat` で見る。zombie（状態 Z）は死んでいる。Linux 以外では doctor が終了コード 2 になる。

## Launch

リポジトリのルートで依存を入れ、スキルのディレクトリでスキルの依存を入れる。Chrome は `/usr/bin/google-chrome`。別の実行ファイルは `CHROME_PATH`。

```bash
npm ci
cd .cursor/skills/verify-team-dashboard
npm ci
./scripts/run.sh --suite all
```

`run.sh` が `node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --strictPort` を起動する。ポートは 5613 から空いているものを使う。`launch.sh` は開始から 15 秒以内に戻る。この 15 秒は build を含む。build のあと、vite を起動する直前に、そのポートへ bind できることを確かめる。使用中なら終了コードは 0 以外で、標準出力には出さない。標準エラーには `port N is in use` と出ることがある。pid ファイルも残さない。curl には残り時間を `--max-time` で渡す。成功は、起動した vite かその子が、そのポートの LISTEN ソケットを `/proc/net/tcp` と `/proc/<pid>/fd` の inode で持っているときだけ。`verification-artifacts/.run/server.pid` には、この実行が起動したプロセスの PID を書く。

準備ができた画面には `#repository` と `#submit` がある。`owner/repo` を入れて「表示」を押すと一覧が出る。

## Doctor

`./scripts/doctor.sh` は読み取り専用。Node 22 以上、リポジトリとスキルの `node_modules`、Chrome、空きポート、`https://api.github.com/rate_limit` の core 残量を見る。外部コマンドは `node`、`npm`、`curl`、`git`、`rg`。どれか無ければ終了コード 2。`/rate_limit` は API の枠を消費しない。`--json` で JSON を出す。終了コードは 0（健康）または 2（不健康）。

残量が 30 以上なら qs と team-dashboard、20 以上 30 未満なら team-dashboard だけ、20 未満なら実データは skipped にする。`--real skip` は実 API を呼ばない。`--real force` は残量に関係なく両方呼ぶ。

実データを含めて続けて実行するときは、実 API の残量が戻るように約20分空ける。

## Drive

`./scripts/run.sh --suite all` が doctor のあと static、launch、drive、teardown、report の順に実行する。スイートは `all`、`static`、`screen`、`real`、`mock`。

画面の操作は puppeteer-core。安定したハンドルは `#repository`、`#submit`、`#updated-at`、`#refresh-now`、`#message`、`#filters`、`#filter-status`、`#filter-author`、`#pr-list`、`tr.pr-row`、`.pr-title`、`.pr-author`、`.pr-status-label`、`.pr-summary`、`.pr-filter-empty`。

`https://api.github.com/` だけを横取りする。OPTIONS は 204 で、GET の回数に入れない。200 には `x-ratelimit-limit`、`x-ratelimit-remaining`、`x-ratelimit-reset` を付ける。残量 N は段階ごとに決まり、1 回の 200 で 1 減る。0 になったあとの GET は 403（段階が 429 なら 429）で、残量 0 を付ける。新しい段階の前に `localStorage` を消す。実データの同じ URL は 2 回目から記録を再生する。再生も GET の回数に入る。時計は 1000ms 以上の `setTimeout` だけを仮想化し、`__setOffset`、`__fireNext`、`__pending`、`__setVis` で進める。

1 回の表示の GET は `max(R, 1)` 以下。R は段階の開始時の残量。一覧と全レビューを足すとその予算を超える表示は、`max(R - openPages - 2, openPages + closedPages)` の ±1 に入ること。一覧は予約の計算より前に取るので、期待値は一覧の GET より小さくしない。2 は次の表示の閉じた一覧に残すページ数で、スキル側の定数。差が 2 以上は、この 2 を変えたときと同じなので不合格。予約の間隔は、状態未取得が残っていれば `max(1800000, reset までの時間)`、取り切っていれば `max(1800000, その表示の GET * 3600000 / 50)`。固定の間隔表は使わない。

終了コードは 0（fail なし）、1（fail あり）、2（doctor が不健康）。known_gap は終了コードに影響しない。skipped があり fail がないときは verdict が incomplete。

## Evidence

保存先は `verification-artifacts/<40桁SHA>/`。作業ツリーが dirty なら `-dirty-<時刻>` を付ける。中身は `summary.json`、`static.log`、`requests.jsonl`、`timers.jsonl`、`screens/Cxx-*.png`、`real-responses/`、`doctor.json`、`report.md`。

`./scripts/report.mjs <DIR>` が Markdown を出す。先頭は対象 SHA と結論。表は ID、内容、合否、確認方法、数値、証拠。続けて呼び出し数、実 API の残量（前と後）、known_gap と skipped の理由。最終確認時のヘッド SHA は検証botが追記する。

## Cleanup

`./scripts/teardown.sh` は `verification-artifacts/.run/server.pid` の PID だけを止める。正の整数であり、起動時に保存したコマンドラインと開始時刻と一致するときだけ kill する。止めたあとは pid ファイルを消す。プロセス名では止めない。`--suite static` は launch しないので、何も止めない。証拠は消さない。

## Helpers

スキルのディレクトリで実行する。すべて実行権限がある。

- `./scripts/doctor.sh [--json]`
- `./scripts/launch.sh [--port N]`
- `./scripts/teardown.sh`
- `./scripts/run.sh [--suite all|static|screen|real|mock] [--real auto|skip|force] [--out DIR] [--sha SHA]`
- `./scripts/drive.mjs`
- `./scripts/report.mjs DIR`
- `./scripts/selftest.mjs`
- `node lib/fixtures.mjs [--open N] [--merged M]`

地図は `features/`。アプリが変わったあとは `/maintain-verification-skill` で地図を揃える。
