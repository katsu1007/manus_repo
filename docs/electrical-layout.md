# 電気設備の仮配置モジュール

`src/electrical-design.js` は、呼び出し側から渡された部屋の多角形・名称・任意の扉と既知シンボルから、照明、コンセント、スイッチ、分電盤、概算配線長を計算するJavaScriptモジュールです。ブラウザとCPUで動き、DOM・Node.js API・外部ライブラリには依存しません。

## 使い方

```js
import { buildElectricalDesign } from './src/electrical-design.js';

const result = buildElectricalDesign({
  zones: [{
    id: 'room-1',
    name: '会議室',
    polygon: [[0, 0], [8000, 0], [8000, 6000], [0, 6000]],
    ceilingHeightMm: 2800,
    symbols: []
  }],
  doors: []
}, {
  board: { position: { x: 1000, y: 1000 }, circuits: 30 }
});

console.log(result.totals);
```

多角形座標はmmです。戻り値の `status` は `provisional_auto_layout_not_electrical_design` です。照明の目標照度や器具、コンセント間隔、配線経路は初期仮定であり、法令・実際の電気設備図・器具仕様を反映した設計ではありません。

## 重要な制限

- 図面内の電気記号を検出する機能ではありません。図面に記号があっても読み取りません。
- 用途名に対する照度ルールはサンプル値です。現場・用途・採用器具に合わせて確認してください。
- 配線距離は照明間のマンハッタン距離による最小全域木などを使った概算です。壁・天井内の実経路、電圧降下、許容電流、接地、防火区画、回路保護を評価しません。
- 出力は見積の初期検討専用です。施工図・電気設備設計・発注数量としてそのまま使用せず、有資格者が確認してください。

## テスト

```bash
npm test
```

単体テストは部屋内配置、L字多角形、扉なしスイッチ、集計整合を確認します。実図面の正解数量との精度評価ではありません。
