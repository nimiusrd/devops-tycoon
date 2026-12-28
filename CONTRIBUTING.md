# 開発に参加する

手順とコマンドは [README](README.md) を参照してください。

## CI

Lint とユニットテストは Pull Request ごとに実行されます。

E2E（Playwright）は `main` の日次です。Pull Request で回したいときは、ローカルで `npm run test:e2e` を実行するか、PR に `run-e2e` ラベルを付けてください。ラベルが無いときは、リポジトリの Labels に `run-e2e` を追加します。
