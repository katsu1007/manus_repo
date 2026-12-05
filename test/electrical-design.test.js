import test from 'node:test';
import assert from 'node:assert/strict';
import { buildElectricalDesign } from '../src/electrical-design.js';

function rectangle(minX, minY, maxX, maxY) {
  return [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]];
}

function inside(x, y, polygon) {
  let c = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

const office = {
  id: 'A',
  name: '会議室A',
  polygon: rectangle(0, 0, 10000, 8000),
  ceilingHeightMm: 3000,
  symbols: [
    { id: 'desk-1', name: '長机', center: { x: 3000, y: 3000 } },
    { id: 'ac-1', name: 'エアコン', center: { x: 8000, y: 6000 } }
  ]
};
const door = { id: 'D1', zone_id: 'A', center: { x: 0, y: 4000 }, width_mm: 800 };

test('会議室に照明・コンセント・スイッチ・分電盤を配置する', () => {
  const result = buildElectricalDesign({ zones: [office], doors: [door] }, {
    board: { position: { x: 5000, y: 4000 } }
  });
  assert.equal(result.status, 'provisional_auto_layout_not_electrical_design');
  assert.equal(result.zones.length, 1);
  const zone = result.zones[0];
  assert.ok(zone.light_count >= 4, `lights ${zone.light_count}`);
  assert.equal(zone.light_count, zone.lights.length);
  assert.ok(zone.outlet_count >= 3, `outlets ${zone.outlet_count}`);
  assert.equal(zone.outlet_count, zone.outlets.length);
  assert.equal(zone.switch_count, 1);
  assert.equal(zone.target_illuminance_lx, 500);
  assert.equal(zone.fixture_type, 'LED-BASE-40W');
  for (const item of [...zone.lights, ...zone.outlets, ...zone.switches]) {
    assert.ok(inside(item.x, item.y, office.polygon), `${item.id} is inside`);
  }
  assert.equal(result.board.zone_id, 'A');
  assert.ok(result.totals.total_cable_m > 0);
  assert.ok(result.totals.cable_2c_m > result.totals.cable_3c_m);
});

test('給湯室はダウンライト1灯、扉のない部屋もスイッチ1個', () => {
  const pantry = {
    id: 'P',
    name: '給湯室',
    polygon: rectangle(0, 0, 1500, 1000),
    ceilingHeightMm: 2400,
    symbols: []
  };
  const result = buildElectricalDesign({ zones: [pantry], doors: [] }, {
    board: { position: { x: 750, y: 500 } }
  });
  const zone = result.zones[0];
  assert.equal(zone.target_illuminance_lx, 200);
  assert.equal(zone.fixture_type, 'LED-DOWN-10W');
  assert.equal(zone.light_count, 1);
  assert.equal(zone.switch_count, 1);
  assert.equal(zone.switches[0].near_door, null);
  assert.equal(zone.outlet_count, 2);
});

test('L字の部屋でも照明は多角形の内側に収まる', () => {
  const lShape = {
    id: 'L',
    name: '金型作成室',
    polygon: [[0, 0], [12000, 0], [12000, 5000], [6000, 5000], [6000, 10000], [0, 10000]],
    ceilingHeightMm: 3000,
    symbols: []
  };
  const result = buildElectricalDesign({ zones: [lShape], doors: [] }, {
    board: { position: { x: 3000, y: 3000 } }
  });
  const zone = result.zones[0];
  assert.ok(zone.light_count >= 3);
  assert.equal(new Set(zone.lights.map(light => `${light.x},${light.y}`)).size, zone.light_count);
  for (const light of zone.lights) assert.ok(inside(light.x, light.y, lShape.polygon), `${light.id} is inside`);
  for (const outlet of zone.outlets) assert.ok(inside(outlet.x, outlet.y, lShape.polygon), `${outlet.id} is inside`);
});

test('分電盤の回路数は内訳以上で、合計は区画の合計と一致する', () => {
  const zones = [office, { id: 'B', name: '事務室', polygon: rectangle(12000, 0, 20000, 6000), ceilingHeightMm: 2800, symbols: [] }];
  const result = buildElectricalDesign({ zones, doors: [door] }, {
    board: { position: { x: 15000, y: 3000 } }
  });
  const breakdown = result.board.circuit_breakdown;
  const used = breakdown.lighting + breakdown.outlet + breakdown.air_conditioner + breakdown.kitchen;
  assert.ok(result.board.circuits >= used);
  assert.equal(breakdown.spare, result.board.circuits - used);
  assert.equal(result.totals.light_count, result.zones.reduce((sum, zone) => sum + zone.light_count, 0));
  assert.equal(result.totals.outlet_count, result.zones.reduce((sum, zone) => sum + zone.outlet_count, 0));
  assert.equal(result.totals.switch_count, result.zones.reduce((sum, zone) => sum + zone.switch_count, 0));
});

test('分電盤位置を指定しない場合は最初の区画の重心を使う', () => {
  const result = buildElectricalDesign({ zones: [office] });
  assert.equal(result.board.x, 5000);
  assert.equal(result.board.y, 4000);
  assert.equal(result.board.zone_id, 'A');
});
