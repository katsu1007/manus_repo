import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSymbolInventory } from '../src/symbol-inventory.js';

function line(x1, y1, x2, y2, layer = 'SYM') {
  return { kind: 'line', start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, layer };
}
function circle(x, y, radius, layer = 'SYM') {
  return { kind: 'circle', center: { x, y }, radius, layer };
}
function rectangle(x1, y1, x2, y2, layer = 'SYM') {
  return [line(x1, y1, x2, y1, layer), line(x2, y1, x2, y2, layer), line(x2, y2, x1, y2, layer), line(x1, y2, x1, y1, layer)];
}
function column(x1, y1, x2, y2, layer = 'SYM') {
  return [...rectangle(x1, y1, x2, y2, layer), line(x1, y1, x2, y2, layer), line(x1, y2, x2, y1, layer)];
}
function region(id, minX, minY, maxX, maxY) {
  return { id, name: id, bounds: { minX, minY, maxX, maxY } };
}

test('symbol inventory groups room-scoped primitives and deduplicates families', () => {
  const primitives = [
    ...column(1000, 1000, 2000, 2000),
    circle(3500, 3500, 100),
    ...rectangle(7000, 1000, 7200, 1800),
    line(7000, 1000, 7200, 1800),
    ...rectangle(8000, 3000, 9228, 3485),
    circle(8100, 3100, 40),
    ...column(9000, 1000, 10000, 2000),
    line(0, 0, 5000, 0, 'WALL'),
    line(20000, 20000, 20100, 20000)
  ];
  const result = buildSymbolInventory({ primitives }, {
    regions: [region('A', 0, 0, 5000, 5000), region('B', 6000, 0, 11000, 5000)],
    symbolLayers: ['SYM']
  });
  assert.equal(result.status, 'review_only_symbol_inventory_not_ground_truth');
  assert.equal(result.stats.inputPrimitiveCount, 25);
  assert.equal(result.stats.candidatePrimitiveCount, 23);
  assert.equal(result.stats.symbolCount, 5);
  assert.equal(result.stats.familyCount, 4);
  assert.equal(result.stats.regionsWithSymbols, 2);
  const byName = new Map(result.families.map(family => [family.proposed_name, family]));
  assert.equal(byName.get('柱').count, 2);
  assert.equal(byName.get('柱').confidence, 'high');
  assert.equal(byName.get('ロッカー').count, 1);
  assert.equal(byName.get('事務机').count, 1);
  assert.equal(byName.get('照明器具または丸椅子').count, 1);
  assert.equal(byName.get('照明器具または丸椅子').confidence, 'ambiguous');
  for (const symbol of result.symbols) {
    assert.ok(symbol.family_id);
    assert.ok(['A', 'B'].includes(symbol.region_id));
    assert.equal(symbol.primitive_count > 0, true);
  }
  assert.equal(result.symbols.filter(symbol => symbol.proposed_name === '柱').length, 2);
});

test('symbol inventory supports polygon regions and excludes outside symbols', () => {
  const triangle = { id: 'T', name: 'triangle', polygon_xy: [[0, 0], [3000, 0], [0, 3000]] };
  const primitives = [
    circle(500, 500, 100),
    circle(2000, 500, 100),
    ...column(100, 100, 1100, 1100),
    circle(2900, 2900, 100)
  ];
  const result = buildSymbolInventory({ primitives }, {
    regions: [triangle],
    symbolLayers: ['SYM']
  });
  assert.equal(result.symbols.length, 2);
  assert.equal(result.symbols.every(symbol => symbol.region_id === 'T'), true);
  assert.equal(result.stats.skippedOutsidePrimitiveCount, 1);
});

test('nearby text settles washbasin, security sensor, desk, and sink names', () => {
  const primitives = [
    ...rectangle(1000, 1000, 1500, 1500),
    line(1100, 1400, 1400, 1400),
    circle(3000, 1000, 100),
    ...rectangle(1000, 3000, 1485, 4228),
    circle(1100, 3100, 40),
    ...rectangle(3000, 3000, 3400, 3470)
  ];
  const textCandidates = [
    { text: '*電気温水器', position: { x: 1000, y: 900 }, layer: 'TXT' },
    { text: 'ｾｺﾑ', position: { x: 2900, y: 850 }, layer: 'TXT' },
    { text: 'PC機材', position: { x: 1000, y: 2900 }, layer: 'TXT' },
    { text: '給湯', position: { x: 3000, y: 2900 }, layer: 'TXT' }
  ];
  const result = buildSymbolInventory({ primitives }, {
    regions: [region('A', 0, 0, 5000, 5000)],
    symbolLayers: ['SYM'],
    textCandidates
  });
  const byName = new Map(result.families.map(family => [family.proposed_name, family]));
  assert.equal(byName.get('洗面台').confidence, 'medium');
  assert.equal(byName.get('セコム（防犯センサー）').confidence, 'high');
  assert.equal(byName.get('事務机').confidence, 'high');
  assert.equal(byName.get('流し').confidence, 'high');
});

test('symbol inventory reports unknown and low-confidence shapes for review', () => {
  const primitives = [
    ...rectangle(1000, 1000, 1100, 1100),
    { kind: 'arc', center: { x: 1050, y: 1050 }, radius: 50, layer: 'SYM' }
  ];
  const result = buildSymbolInventory({ primitives }, {
    regions: [region('A', 0, 0, 3000, 3000)],
    symbolLayers: ['SYM']
  });
  assert.equal(result.symbols.length, 1);
  assert.equal(result.symbols[0].proposed_name, '手洗器');
  assert.equal(result.symbols[0].confidence, 'low');
  assert.equal(result.stats.unknownSymbolCount, 0);
});

test('symbol inventory respects maxSymbols and reports the limit', () => {
  const primitives = [circle(500, 500, 100), circle(1500, 500, 100), circle(2500, 500, 100)];
  const result = buildSymbolInventory({ primitives }, {
    regions: [region('A', 0, 0, 3000, 3000)],
    symbolLayers: ['SYM'],
    maxSymbols: 2
  });
  assert.equal(result.symbols.length, 2);
  assert.equal(result.diagnostics.some(item => item.code === 'SYMBOL_LIMIT_REACHED'), true);
});

test('symbol inventory validates inputs and limits', () => {
  assert.throws(() => buildSymbolInventory({ primitives: [] }, { regions: [] }), TypeError);
  assert.throws(() => buildSymbolInventory({ primitives: [] }, { regions: [{ id: 'A', polygon_xy: [[0, 0], [1, 1]] }] }), TypeError);
  assert.throws(() => buildSymbolInventory({ primitives: [] }, { regions: [region('A', 0, 0, 1, 1)], maxSymbols: 0 }), RangeError);
  assert.throws(() => buildSymbolInventory({ primitives: [] }, { regions: [region('A', 0, 0, 1, 1)], clusterGap: -1 }), RangeError);
  assert.throws(() => buildSymbolInventory({ primitives: new Array(5) }, { regions: [region('A', 0, 0, 1, 1)], maxPrimitives: 4 }), RangeError);
});
