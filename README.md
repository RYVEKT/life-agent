# life-agent

いつ開いても「今どう動けばいいか」が1つ、理由つきで分かることを目指す判断エンジンとデモです。実行時の依存はありません。

製品仕様・制約・未決事項は [docs/spec.md](docs/spec.md) を参照してください。現在は仕様書の「1. 判断エンジンとデモ」の段階です。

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
| `npm run build:demo` | `demo/index.html` を生成 |
| `npm run demo` | デモをビルドし、<http://localhost:4173> で配信 |

`npm run demo` の待ち受けアドレスとポートは、環境変数 `HOST`（既定 `127.0.0.1`）と `PORT`（既定 `4173`）で変更できます。

## デモ

- `demo/index.html` は `demo/template.html` に判断エンジンとサンプルデータを埋め込んだ**生成物**です。Git 管理からは外しているので、直接編集せず `npm run demo` か `npm run build:demo` で作り直してください。
- `npm run demo` は毎回ビルドしてから配信します。デモUIを変えるときは `demo/template.html` を編集します。

## TypeScript の扱い

Node.js 24 の型ストリッピングで `.ts` を直接実行するため、ビルド手順はありません。

- `tsconfig.json` は `erasableSyntaxOnly` を有効にしている。`enum`、`namespace`、コンストラクタのパラメータプロパティなどは使えない
- 相対 import は `.ts` 拡張子付きで書く
- 型の検証は `npm run typecheck`（または `npm run check`）で行う

## CI

`.github/workflows/ci.yml` が `main` への push と Pull Request で動きます。`ubuntu-latest` と Node.js 24 で `npm ci` → `npm run check` を実行します。

## ディレクトリ構成

```text
.devcontainer/         Codespaces / VS Code Dev Containers の設定
.github/workflows/     GitHub Actions（CI）
demo/
  template.html        デモのテンプレート（編集するのはこちら）
  index.html           生成物（Git 管理外）
docs/spec.md           製品仕様
scripts/
  build-demo.mjs       デモのビルドスクリプト
  serve-demo.mjs       依存なしの静的ファイルサーバー
src/engine/            判断エンジン（実行時依存なし）
src/sim/               サンプルデータとシミュレーション
test/                  テスト（node:test）
```
