# テーマP: 恒久レビュー自動化投資（捨てプロトタイプ）

本番マージ禁止。本番 UI・セーブ互換・設定画面は対象外。

## 仮説

`q1-s1` 開始時に1回だけ追加負荷（出荷 ×0.75・消耗 ×1.25）を引き受ける代わりに、次スプリント以降ラン終了まで恒久的にレビュー消耗 ×0.75 を得る投資は、耐えられる seed では投資側が勝ち・序盤が厳しい seed では見送り側が勝つ双方向反転を生む。

## 条件

| ノブ | q1-s1 | 次スプリント以降 |
| --- | --- | --- |
| `skip-invest`（既定） | 無改造と同じ | 無改造と同じ |
| `early-invest` | `taskCountMul ×0.75` かつ `reviewHpCostMul ×1.25` | `reviewHpCostMul ×0.75` |
| `early-invest-no-ship-penalty` | 出荷減なし（`taskCountMul ×1.00`）かつ `reviewHpCostMul ×1.25` | `reviewHpCostMul ×0.75` |

`reviewHpCostMul` はレビュー 1 件あたりのシニア体力消費。自動鎮火の `seniorHpCostMul` には掛けない。

## 実行

```bash
node scripts/compare-theme-p.mjs
```

結果 JSON: `src/rd/themeP/results-eval.json`
