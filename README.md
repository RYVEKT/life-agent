# life-agent

いつ開いても「今どう動けばいいか」が1つ、理由つきで分かることを目指す判断エンジンとデモです。実行時の依存はありません。

製品仕様・制約・未決事項は [docs/spec.md](docs/spec.md) を参照してください。現在は仕様書の「1. 判断エンジンとデモ」（完了）と「2. 段階A（デモ＋手入力）」の段階です。

## 開発環境

Node.js 24 以降だけで動きます。次の3通りのどれかで始めてください。どの環境でもコマンドは同じです。

### 1. GitHub Codespaces（ブラウザだけで開発）

リポジトリへのアクセス権があれば、ローカルの準備は不要です。

1. GitHub のリポジトリページで **Code** → **Codespaces** → **Create codespace on main** を選ぶ
2. 起動後に依存関係が自動で入る（`npm ci`）
3. ターミナルで実行する

   ```sh
   npm run check
   npm run demo
   ```

4. ポート `4173` が自動転送され、デモのプレビューが開く（開かない場合は Ports パネルから `4173` を開く）

GitHub CLI から SSH で入ることもできます。`codespace` 権限がなければ先に `gh auth refresh -h github.com -s codespace` を実行してください。

```sh
gh codespace ssh -c <codespace名>
cd /workspaces/life-agent
```

### 2. Dev Container（ローカルの Docker 上で開発）

Docker Desktop と VS Code の **Dev Containers** 拡張を用意し、リポジトリをクローンして VS Code で開き、コマンドパレットから **Dev Containers: Reopen in Container** を実行します。

- Node.js 24、GitHub CLI、SSH サーバーが入った Linux コンテナが使われます（`.devcontainer/devcontainer.json`）
- コンテナ作成時に `npm ci` が自動で実行されます
- デモのポート `4173` は自動転送されます

### 3. ネイティブ（Node.js を直接使う）

Node.js 24 以降をインストールし、リポジトリのルートで実行します。

```sh
npm ci
npm run check
```

## コマンド

| コマンド | 内容 |
|---|---|
| `npm run check` | 型チェック・テスト・デモビルド・シミュレーションをまとめて実行 |
| `npm run typecheck` | TypeScript の型チェック（`tsc --noEmit`） |
| `npm test` | `node --test` でテストを実行 |
| `npm run sim` | サンプル1日の計画と通知を表示 |
| `npm run build:demo` | `demo/index.html` と `demo/a.html` を生成 |
| `npm run demo` | デモをビルドし、<http://localhost:4173> で配信 |

`npm run demo` の待ち受けアドレスとポートは、環境変数 `HOST`（既定 `127.0.0.1`）と `PORT`（既定 `4173`）で変更できます。

## デモと段階A用アプリ（Aモード）

- `demo/index.html` は `demo/template.html` に判断エンジンとサンプルデータを埋め込んだ**生成物**です（架空の1日で条件を動かせるデモ）。
- `demo/a.html` は `demo/a-template.html` に判断エンジン・提案トラッカー・`demo/a-app.js` を埋め込んだ**生成物**です（段階Aの実データ入力・記録用）。
- どちらも Git 管理からは外しているので、直接編集せず `npm run demo` か `npm run build:demo` で作り直してください。
- `npm run demo` は毎回ビルドしてから配信します。ローカルでは <http://localhost:4173/a.html> でAモードを開けます。

### Aモードの使い方（段階A: 2027-01-04〜01-17）

- 公開: `.github/workflows/pages.yml` が `main` への push でデモをビルドし、GitHub Pages に `demo/` を配信します。初回だけリポジトリの Settings → Pages で Source を **GitHub Actions** に設定してください。配信URLは `https://<ユーザー名>.github.io/life-agent/a.html` です。
- iPhone: Safari で開き、共有ボタン → **ホーム画面に追加** でアプリアイコンから開けます。
- データはその端末のブラウザ（localStorage）だけに保存されます。サーバーには送りません。機種変更や削除に備え、設定内の **JSONエクスポート** で定期バックアップしてください（**JSONを読み込んで復元** で戻せます）。
- 天気は [Open-Meteo](https://open-meteo.com/) から1時間ごとの気温・降水確率を取得します（地点の緯度・経度だけを送信。地点は設定で変更可能）。取得に失敗した場合は天気なし（欠損）として表示し、推測では埋めません。
- 朝の入力（睡眠時間・起床時刻・今日の予定と移動時間・歩数）を保存すると、その日が検証開始日として設定されます（設定で変更可能）。夜の記録は20時以降に未入力だと画面で知らせます。1日の区切りは朝4時で、0時〜4時に保存した夜の記録や表示される計画は前日分として扱います。プッシュ通知は送らないので、必要ならスマホの標準アラームを併用してください。
- 画面の「本来届く通知（参考）」は、iOS版で予約する通知の時刻と文面の確認用です。

## TypeScript の扱い

Node.js 24 の型ストリッピングで `.ts` を直接実行するため、ビルド手順はありません。

- `tsconfig.json` は `erasableSyntaxOnly` を有効にしている。`enum`、`namespace`、コンストラクタのパラメータプロパティなどは使えない
- 相対 import は `.ts` 拡張子付きで書く
- 型の検証は `npm run typecheck`（または `npm run check`）で行う

## CI

`.github/workflows/ci.yml` が `main` への push と Pull Request で動きます。`ubuntu-latest` と Node.js 24 で `npm ci` → `npm run check` を実行します。

`.github/workflows/pages.yml` は `main` への push（または手動実行）でデモをビルドし、GitHub Pages へ配信します。

## ディレクトリ構成

```text
.devcontainer/         Codespaces / VS Code Dev Containers の設定
.github/workflows/     GitHub Actions（CI）
demo/
  template.html        デモのテンプレート（編集するのはこちら）
  index.html           生成物（Git 管理外）
  a-template.html      Aモードのテンプレート（編集するのはこちら）
  a-app.js             Aモードの画面・保存・天気取得のロジック
  a.html              生成物（Git 管理外）
docs/spec.md           製品仕様
scripts/
  build-demo.mjs       デモとAモードのビルドスクリプト
  serve-demo.mjs       依存なしの静的ファイルサーバー
src/engine/            判断エンジン（実行時依存なし）
src/amode/             段階Aの提案トラッカー（実行率の集計、実行時依存なし）
src/sim/               サンプルデータとシミュレーション
test/                  テスト（node:test）
```
