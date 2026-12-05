# KAKU symbol inventory

図面の部屋・区画の中にある小さなCAD図形を集め、形と近くの文字から名前の候補を付け、同じ形を種類ごとにまとめるJavaScriptモジュールです。ブラウザとCPUだけで動き、外部ライブラリは使いません。

## 入っているもの

- `src/symbol-inventory.js`: 区画内の小図形を近さでまとめ、寸法・線・円・対角線・近くの文字から候補名を付ける。
- `src/symbol-inventory.d.ts`: 型定義。
- `src/symbol-features.js`: 1つのシンボルの特徴（短辺・長辺・弧の割合・閉じているか・内側に閉じた形があるか・仕切り線の数）を測る。
- `test/symbol-inventory.test.js`: 部屋ごとのまとめ、種類の統合、文字ルール、上限のテスト。
- `src/core/`: 依存なしのDXFリーダー、ジオメトリ正規化、閉領域探索、部屋候補、線の役割分類、文字の再構成。
- `test/core-smoke.test.js`: 最小のDXFから四角い部屋を1つ見つけるテスト。

`src/core/` はブラウザでも動く純粋なJavaScriptで、Node.jsのAPIやDOMは使いません。DXFのLINE/CIRCLE/ARC/LWPOLYLINE/TEXT/MTEXT/INSERTの基礎を読み、閉領域の候補を返します。意味の確定や正解ラベルではありません。

## 使い方

```js
import { buildSymbolInventory } from './src/symbol-inventory.js';

const result = buildSymbolInventory(geometry, {
  regions: [
    { id: 'room-1', name: '会議室', bounds: { minX: 0, minY: 0, maxX: 8000, maxY: 6000 } }
  ],
  symbolLayers: ['FURNITURE', 'PLUMBING'],
  textCandidates,          // [{ text: 'セコム', position: { x, y }, layer: 'TEXT' }]
  clusterGap: 10,
  endpointTolerance: 8,
  separateByLayer: true
});

result.symbols;  // 1個ずつの位置・寸法・候補名・近くの文字
result.families; // 同じ形の種類ごとの個数・出てくる区画
```

`regions` は四角（`bounds`）でも多角形（`polygon_xy`）でも指定できます。座標の単位はmmを前提にしています。

## 名前の決め方

1. 近くの文字（シンボルの外枠から500mm以内、最大3件）を先に見る。
2. 文字で決まらなければ、形のルールを上から順に当てる。
3. どれにも当てはまらなければ「未確認」にする。

文字は全角・半角をそろえ（NFKC）、空白を除いてつなげます。1文字ずつに分かれた「給」「湯」も「給湯」として扱います。

| 近くの文字 | 形の条件 | 付ける名前 | 信頼度 |
| --- | --- | --- | --- |
| セコム | 直径180〜220mmの単円 | セコム（防犯センサー） | 高 |
| 電気温水器 | 300〜800mmの箱、線3本以上 | 洗面台 | 中 |
| PC機材 | 奥行400〜600mm、幅1100〜1400mm | 事務机 | 高 |
| 給湯 | 350〜450mm×400〜520mm | 流し | 高 |

これらはレビュー用の候補です。正解ラベルや見積数量として確定するものではありません。

## テスト

```bash
npm test
```

Node.js 22以降で動きます。テストは `node --test test/*.test.js` を実行します。

## このリポジトリに入れていないもの

- 実際の図面ファイル、図面から作った画像、座標入りの辞書JSON（お客様の図面情報を含むため）。
- 顧客名・案件名・部屋の座標を含む生成スクリプト。
- 別リポジトリから取り込んだ辞書データ。ライセンスと所有権が確認できるまで再配布しません。

エンジン全体（DXFリーダー、JWWリーダー、部屋候補、壁・床の数量、見積接続）は別の作業領域にあり、このリポジトリには今回のシンボル辞書のコアだけを置いています。

## 電気設備の仮配置

`src/electrical-design.js` と型定義は、部屋多角形から照明・コンセント・スイッチ・分電盤・配線長を仮計算するブラウザ対応モジュールです。使い方と制限は [`docs/electrical-layout.md`](docs/electrical-layout.md)、単体テストは `test/electrical-design.test.js` にあります。このモジュールは図面内の電気記号を読むものではなく、見積の初期数量を作るための仮配置です。電気設備設計・施工用の結果ではありません。
