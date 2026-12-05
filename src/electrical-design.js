/* Provisional lighting and electrical layout for room polygons.
 *
 * This module does not read electrical symbols from a drawing. It places a
 * transparent, rule-based first-pass layout on caller-provided room polygons:
 * ceiling lights by the lumen method, wall outlets by perimeter length plus
 * dedicated equipment outlets, switches near doors, one distribution board,
 * and an approximate cable length from a ceiling minimum spanning tree plus
 * vertical drops and a home run.
 *
 * The result is an estimate aid, not an electrical design. A licensed
 * electrician must review fixture selection, circuits, voltage drop, fire
 * separation, and local code compliance before construction.
 *
 * Browser/CPU friendly: no DOM, no Node APIs.
 */

const DEFAULT_OPTIONS = Object.freeze({
  utilizationFactor: 0.65,
  maintenanceFactor: 0.8,
  lightingSlack: 1.0,
  outletSpacingMm: 3000,
  outletHeightMm: 300,
  switchHeightMm: 1200,
  wallOffsetMm: 120,
  homeRunFactor: 1.15,
  cableSlack: 1.1,
  board: { id: 'DB-01', name: '分電盤', circuits: 30 }
});

const FIXTURE_TYPES = Object.freeze([
  {
    id: 'LED-BASE-40W',
    name: 'LEDベースライト 40W',
    lumens: 4000,
    watt: 40,
    size_mm: 570,
    min_area_m2: 5
  },
  {
    id: 'LED-DOWN-10W',
    name: 'LEDダウンライト 10W',
    lumens: 1000,
    watt: 10,
    size_mm: 100,
    min_area_m2: 0
  }
]);

const ROOM_PROFILES = Object.freeze([
  { match: /会議室/, target_lux: 500, room_type: '会議室' },
  { match: /実験室/, target_lux: 500, room_type: '実験室' },
  { match: /事務室/, target_lux: 500, room_type: '事務室' },
  { match: /給湯室/, target_lux: 200, room_type: '給湯室' },
  { match: /試作品室/, target_lux: 300, room_type: '試作品室' },
  { match: /金型作成室/, target_lux: 300, room_type: '工場・工作室' },
  { match: /下段/, target_lux: 300, room_type: '工場・倉庫' },
  { match: /右上/, target_lux: 300, room_type: '工場・倉庫' }
]);

function validPoint(point) {
  return point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

function polygonAreaM2(polygon) {
  let sum = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    sum += polygon[j][0] * polygon[i][1] - polygon[i][0] * polygon[j][1];
  }
  return Math.abs(sum) / 2 / 1_000_000;
}

function polygonPerimeterM(polygon) {
  let sum = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    sum += Math.hypot(polygon[i][0] - polygon[j][0], polygon[i][1] - polygon[j][1]);
  }
  return sum / 1000;
}

function polygonSignedArea(polygon) {
  let sum = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    sum += polygon[j][0] * polygon[i][1] - polygon[i][0] * polygon[j][1];
  }
  return sum / 2;
}

function pointInPolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function polygonCentroid(polygon) {
  let area = 0, cx = 0, cy = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const cross = polygon[j][0] * polygon[i][1] - polygon[i][0] * polygon[j][1];
    area += cross;
    cx += (polygon[j][0] + polygon[i][0]) * cross;
    cy += (polygon[j][1] + polygon[i][1]) * cross;
  }
  if (Math.abs(area) < 1e-9) {
    const sum = polygon.reduce((acc, point) => ({ x: acc.x + point[0], y: acc.y + point[1] }), { x: 0, y: 0 });
    return { x: sum.x / polygon.length, y: sum.y / polygon.length };
  }
  return { x: cx / (3 * area), y: cy / (3 * area) };
}

function nearestPointOnPolygon(x, y, polygon) {
  let best = null;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / lengthSq));
    const px = a[0] + dx * t, py = a[1] + dy * t;
    const distance = Math.hypot(x - px, y - py);
    if (!best || distance < best.distance) best = { x: px, y: py, distance, edgeIndex: i, t, a, b };
  }
  return best;
}

function inwardPoint(x, y, polygon, offsetMm) {
  const nearest = nearestPointOnPolygon(x, y, polygon);
  const dx = nearest.b[0] - nearest.a[0], dy = nearest.b[1] - nearest.a[1];
  const length = Math.hypot(dx, dy) || 1;
  const left = { x: -dy / length, y: dx / length };
  const candidates = [];
  const radii = [offsetMm, offsetMm * 2, 300, 500, 800, 1200];
  for (const radius of radii) {
    for (let step = 0; step < 16; step++) {
      const angle = step * Math.PI / 8;
      const point = {
        x: nearest.x + Math.cos(angle) * radius,
        y: nearest.y + Math.sin(angle) * radius
      };
      if (!pointInPolygon(point.x, point.y, polygon)) continue;
      const alignment = Math.abs(Math.cos(angle) * left.x + Math.sin(angle) * left.y);
      candidates.push({ ...point, radius, alignment });
    }
  }
  if (!candidates.length) {
    const centroid = polygonCentroid(polygon);
    return pointInPolygon(centroid.x, centroid.y, polygon) ? centroid : { x: nearest.x, y: nearest.y };
  }
  candidates.sort((a, b) => a.radius - b.radius || b.alignment - a.alignment);
  return { x: candidates[0].x, y: candidates[0].y };
}

function roomProfile(name) {
  const found = ROOM_PROFILES.find(profile => profile.match.test(name));
  return found ?? { target_lux: 300, room_type: 'その他' };
}

function selectFixtureType(areaM2) {
  return FIXTURE_TYPES.find(type => areaM2 >= type.min_area_m2) ?? FIXTURE_TYPES[FIXTURE_TYPES.length - 1];
}

function bboxOf(polygon) {
  const xs = polygon.map(point => point[0]);
  const ys = polygon.map(point => point[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

function candidateGrid(polygon, targetCount) {
  const area = polygonAreaM2(polygon) * 1_000_000;
  const bbox = bboxOf(polygon);
  const width = bbox.maxX - bbox.minX, height = bbox.maxY - bbox.minY;
  let spacing = Math.sqrt(Math.max(area, 1) / Math.max(targetCount, 1)) * 0.9;
  const candidates = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    candidates.length = 0;
    const cols = Math.max(1, Math.ceil(width / spacing));
    const rows = Math.max(1, Math.ceil(height / spacing));
    const stepX = width / cols, stepY = height / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x = bbox.minX + stepX * (col + 0.5);
        const y = bbox.minY + stepY * (row + 0.5);
        if (pointInPolygon(x, y, polygon)) candidates.push({ x, y });
      }
    }
    if (candidates.length >= targetCount) break;
    spacing *= 0.7;
  }
  return candidates;
}

function farthestPointSample(candidates, count, polygon) {
  if (!candidates.length) return [];
  const selected = [];
  const centroid = polygonCentroid(polygon);
  const start = pointInPolygon(centroid.x, centroid.y, polygon)
    ? centroid
    : candidates.reduce((best, point) => {
      const d = Math.hypot(point.x - centroid.x, point.y - centroid.y);
      return !best || d < best.d ? { point, d } : best;
    }, null).point;
  selected.push(start);
  const distances = candidates.map(point => Math.hypot(point.x - start.x, point.y - start.y));
  while (selected.length < Math.min(count, candidates.length)) {
    let bestIndex = 0;
    for (let i = 1; i < candidates.length; i++) if (distances[i] > distances[bestIndex]) bestIndex = i;
    const next = candidates[bestIndex];
    selected.push(next);
    for (let i = 0; i < candidates.length; i++) {
      distances[i] = Math.min(distances[i], Math.hypot(candidates[i].x - next.x, candidates[i].y - next.y));
    }
  }
  return selected;
}

function layoutLights(polygon, count) {
  const candidates = candidateGrid(polygon, count);
  return farthestPointSample(candidates, count, polygon).map((point, index) => ({ ...point, index }));
}

function pointsAlongPolygon(polygon, count, offsetMm) {
  if (count <= 0) return [];
  const segments = [];
  let total = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segments.push({ a, b, length, start: total });
    total += length;
  }
  const points = [];
  const step = total / count;
  for (let index = 0; index < count; index++) {
    const distance = (index + 0.5) * step;
    const segment = segments.find(item => distance >= item.start && distance <= item.start + item.length) ?? segments[segments.length - 1];
    const t = segment.length === 0 ? 0 : (distance - segment.start) / segment.length;
    const x = segment.a[0] + (segment.b[0] - segment.a[0]) * t;
    const y = segment.a[1] + (segment.b[1] - segment.a[1]) * t;
    const inside = inwardPoint(x, y, polygon, offsetMm);
    points.push({ x: inside.x, y: inside.y, wall: { x, y }, edgeIndex: segments.indexOf(segment) });
  }
  return points;
}

function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function manhattanSegments(a, b) {
  return [
    { from: a, to: { x: b.x, y: a.y } },
    { from: { x: b.x, y: a.y }, to: b }
  ].filter(segment => segment.from.x !== segment.to.x || segment.from.y !== segment.to.y);
}

function minimumSpanningTree(points) {
  if (points.length < 2) return { length_mm: 0, edges: [] };
  const inTree = new Array(points.length).fill(false);
  const best = new Array(points.length).fill(Infinity);
  const parent = new Array(points.length).fill(-1);
  best[0] = 0;
  const edges = [];
  let length = 0;
  for (let step = 0; step < points.length; step++) {
    let next = -1;
    for (let i = 0; i < points.length; i++) if (!inTree[i] && (next < 0 || best[i] < best[next])) next = i;
    inTree[next] = true;
    if (parent[next] >= 0) {
      edges.push({ from: points[parent[next]], to: points[next], length_mm: best[next] });
      length += best[next];
    }
    for (let i = 0; i < points.length; i++) {
      if (inTree[i]) continue;
      const distance = manhattan(points[next], points[i]);
      if (distance < best[i]) { best[i] = distance; parent[i] = next; }
    }
  }
  return { length_mm: length, edges };
}

function nearestLight(point, lights) {
  let best = null;
  for (const light of lights) {
    const distance = manhattan(point, light);
    if (!best || distance < best.distance) best = { light, distance };
  }
  return best;
}

function round(value, digits = 3) {
  return Number(value.toFixed(digits));
}

/**
 * Build a provisional lighting and electrical layout.
 *
 * @param {object} input
 * @param {Array<{id:string,name:string,polygon:number[][],ceilingHeightMm?:number,floorAreaM2?:number,perimeterM?:number,symbols?:Array}>} input.zones
 * @param {Array<{id:string,zone_id:string,center:{x:number,y:number},width_mm:number}>} [input.doors]
 * @param {object} [options]
 * @returns {object}
 */
export function buildElectricalDesign(input, options = {}) {
  if (!input || !Array.isArray(input.zones) || input.zones.length === 0) {
    throw new TypeError('zones must be a non-empty array');
  }
  const settings = { ...DEFAULT_OPTIONS, ...options, board: { ...DEFAULT_OPTIONS.board, ...(options.board ?? {}) } };
  const fallbackBoardPoint = polygonCentroid(input.zones[0].polygon);
  const zones = [];
  const allLights = [];
  let totalLightCount = 0, totalOutletCount = 0, totalSwitchCount = 0;
  let totalCeilingM = 0, totalDropM = 0, totalHomeRunM = 0, totalCable2cM = 0, totalCable3cM = 0, totalConduitM = 0;

  for (const zone of input.zones) {
    const polygon = zone.polygon;
    if (!Array.isArray(polygon) || polygon.length < 3) throw new TypeError(`zone ${zone.id} needs a polygon`);
    const areaM2 = zone.floorAreaM2 ?? polygonAreaM2(polygon);
    const perimeterM = zone.perimeterM ?? polygonPerimeterM(polygon);
    const ceilingHeightMm = zone.ceilingHeightMm ?? 3000;
    const profile = roomProfile(zone.name);
    const fixtureType = selectFixtureType(areaM2);
    const requiredLumens = profile.target_lux * areaM2;
    const luminousPerFixture = fixtureType.lumens * settings.utilizationFactor * settings.maintenanceFactor;
    const lightCount = Math.max(1, Math.ceil(requiredLumens / luminousPerFixture * settings.lightingSlack));
    const lightPoints = layoutLights(polygon, lightCount);
    const lights = lightPoints.map((point, index) => ({
      id: `${zone.id}-L${String(index + 1).padStart(2, '0')}`,
      type: fixtureType.id,
      name: fixtureType.name,
      x: round(point.x, 1),
      y: round(point.y, 1),
      lumens: fixtureType.lumens,
      watt: fixtureType.watt,
      mounting: 'ceiling'
    }));

    const zoneSymbols = Array.isArray(zone.symbols) ? zone.symbols : [];
    const deskCount = zoneSymbols.filter(symbol => symbol.name === '長机').length;
    const kitchenCount = zoneSymbols.filter(symbol => symbol.name === '流し台' || symbol.name === '洗面台').length;
    const acCount = zoneSymbols.filter(symbol => symbol.name === 'エアコン' || symbol.name === 'エアコン（壁掛け）').length;
    const generalOutletCount = Math.max(2, Math.ceil(perimeterM / (settings.outletSpacingMm / 1000)));
    const generalPoints = pointsAlongPolygon(polygon, generalOutletCount, settings.wallOffsetMm);
    const outlets = generalPoints.map((point, index) => ({
      id: `${zone.id}-O${String(index + 1).padStart(2, '0')}`,
      type: 'OUTLET-2',
      name: '2口コンセント（壁付）',
      purpose: 'general',
      x: round(point.x, 1),
      y: round(point.y, 1),
      wall_x: round(point.wall.x, 1),
      wall_y: round(point.wall.y, 1),
      height_mm: settings.outletHeightMm
    }));
    const dedicated = [];
    for (const symbol of zoneSymbols) {
      if (!['長机', '流し台', '洗面台', 'エアコン', 'エアコン（壁掛け）'].includes(symbol.name)) continue;
      const center = symbol.center;
      if (!validPoint(center)) continue;
      const inside = inwardPoint(center.x, center.y, polygon, settings.wallOffsetMm);
      const purpose = symbol.name === '長机' ? 'desk' : symbol.name.startsWith('エアコン') ? 'ac' : 'kitchen';
      dedicated.push({
        id: `${zone.id}-D${String(dedicated.length + 1).padStart(2, '0')}`,
        type: purpose === 'ac' ? 'OUTLET-AC' : 'OUTLET-2',
        name: purpose === 'ac' ? '専用コンセント（エアコン）' : purpose === 'desk' ? '専用コンセント（机）' : '専用コンセント（厨房）',
        purpose,
        x: round(inside.x, 1),
        y: round(inside.y, 1),
        wall_x: round(inside.x, 1),
        wall_y: round(inside.y, 1),
        height_mm: purpose === 'ac' ? 1800 : settings.outletHeightMm,
        symbol_id: symbol.id
      });
    }
    outlets.push(...dedicated);

    const zoneDoors = (input.doors ?? []).filter(door => door.zone_id === zone.id);
    const switches = [];
    for (const door of zoneDoors) {
      const point = inwardPoint(door.center.x, door.center.y, polygon, settings.wallOffsetMm);
      switches.push({
        id: `${zone.id}-S${String(switches.length + 1).padStart(2, '0')}`,
        type: 'SWITCH-3',
        name: '3路スイッチ（壁付）',
        near_door: door.id,
        x: round(point.x, 1),
        y: round(point.y, 1),
        height_mm: settings.switchHeightMm
      });
    }
    if (switches.length === 0) {
      const boardPoint = settings.board.position ?? fallbackBoardPoint;
      const point = inwardPoint(boardPoint.x, boardPoint.y, polygon, settings.wallOffsetMm);
      switches.push({
        id: `${zone.id}-S01`,
        type: 'SWITCH-3',
        name: '3路スイッチ（壁付）',
        near_door: null,
        x: round(point.x, 1),
        y: round(point.y, 1),
        height_mm: settings.switchHeightMm
      });
    }

    const mst = minimumSpanningTree(lights);
    const boardPoint = settings.board.position ?? fallbackBoardPoint;
    const nearestToBoard = lights.reduce((best, light) => {
      const distance = manhattan(light, boardPoint);
      return !best || distance < best.distance ? { light, distance } : best;
    }, null);
    const homeRunSegments = nearestToBoard ? manhattanSegments(nearestToBoard.light, boardPoint) : [];
    const homeRunM = nearestToBoard ? nearestToBoard.distance / 1000 * settings.homeRunFactor : 0;
    const switchDropM = switches.reduce((sum, item) => {
      const nearest = nearestLight(item, lights);
      return sum + (ceilingHeightMm - item.height_mm) / 1000 + (nearest ? nearest.distance / 1000 : 0);
    }, 0);
    const outletDropM = outlets.reduce((sum, item) => {
      const nearest = nearestLight(item, lights);
      return sum + (ceilingHeightMm - item.height_mm) / 1000 + (nearest ? nearest.distance / 1000 : 0);
    }, 0);
    const ceilingM = mst.length_mm / 1000;
    const dropM = switchDropM + outletDropM;
    const totalM = ceilingM + dropM + homeRunM;
    const cable2cM = (ceilingM + outletDropM + homeRunM * 0.7) * settings.cableSlack;
    const cable3cM = (switchDropM + homeRunM * 0.3) * settings.cableSlack;
    const conduitM = dropM;

    zones.push({
      id: zone.id,
      name: zone.name,
      room_type: profile.room_type,
      floor_area_m2: round(areaM2),
      perimeter_m: round(perimeterM),
      ceiling_height_mm: ceilingHeightMm,
      target_illuminance_lx: profile.target_lux,
      required_lumens_lm: round(requiredLumens, 0),
      fixture_type: fixtureType.id,
      fixture_name: fixtureType.name,
      light_count: lights.length,
      outlet_count: outlets.length,
      general_outlet_count: generalOutletCount,
      dedicated_outlet_count: dedicated.length,
      switch_count: switches.length,
      lights,
      outlets,
      switches,
      wiring: {
        ceiling_m: round(ceilingM),
        switch_drop_m: round(switchDropM),
        outlet_drop_m: round(outletDropM),
        home_run_m: round(homeRunM),
        total_m: round(totalM),
        cable_2c_m: round(cable2cM),
        cable_3c_m: round(cable3cM),
        conduit_m: round(conduitM),
        ceiling_edges: mst.edges.map(edge => ({ from: edge.from, to: edge.to, length_mm: edge.length_mm })),
        home_run_segments: homeRunSegments
      }
    });
    allLights.push(...lights);
    totalLightCount += lights.length;
    totalOutletCount += outlets.length;
    totalSwitchCount += switches.length;
    totalCeilingM += ceilingM;
    totalDropM += dropM;
    totalHomeRunM += homeRunM;
    totalCable2cM += cable2cM;
    totalCable3cM += cable3cM;
    totalConduitM += conduitM;
  }

  const boardPosition = settings.board.position ?? fallbackBoardPoint;
  const boardZone = input.zones.find(zone => pointInPolygon(boardPosition.x, boardPosition.y, zone.polygon));
  const acCount = input.zones.reduce((sum, zone) => sum + (zone.symbols ?? []).filter(symbol => symbol.name === 'エアコン' || symbol.name === 'エアコン（壁掛け）').length, 0);
  const kitchenCount = input.zones.reduce((sum, zone) => sum + (zone.symbols ?? []).filter(symbol => symbol.name === '流し台' || symbol.name === '洗面台').length, 0);
  const lightingCircuits = Math.ceil(totalLightCount / 8);
  const outletCircuits = Math.ceil(totalOutletCount / 6);
  const circuitBreakdown = {
    lighting: lightingCircuits,
    outlet: outletCircuits,
    air_conditioner: acCount,
    kitchen: kitchenCount > 0 ? 2 : 0,
    spare: 0
  };
  const requiredCircuits = lightingCircuits + outletCircuits + acCount + (kitchenCount > 0 ? 2 : 0);
  const boardCircuits = Math.max(settings.board.circuits, requiredCircuits);
  circuitBreakdown.spare = boardCircuits - requiredCircuits;

  return {
    method: 'room-polygon rule-based provisional layout (lumen method + perimeter outlets + door switches + ceiling MST wiring)',
    status: 'provisional_auto_layout_not_electrical_design',
    settings: {
      utilization_factor: settings.utilizationFactor,
      maintenance_factor: settings.maintenanceFactor,
      outlet_spacing_mm: settings.outletSpacingMm,
      outlet_height_mm: settings.outletHeightMm,
      switch_height_mm: settings.switchHeightMm,
      wall_offset_mm: settings.wallOffsetMm,
      home_run_factor: settings.homeRunFactor,
      cable_slack: settings.cableSlack
    },
    fixture_types: FIXTURE_TYPES.map(type => ({ ...type })),
    board: {
      id: settings.board.id,
      name: settings.board.name,
      circuits: boardCircuits,
      x: boardPosition.x,
      y: boardPosition.y,
      zone_id: boardZone?.id ?? null,
      zone_name: boardZone?.name ?? null,
      circuit_breakdown: circuitBreakdown
    },
    zones,
    totals: {
      zone_count: zones.length,
      light_count: totalLightCount,
      outlet_count: totalOutletCount,
      switch_count: totalSwitchCount,
      board_count: 1,
      ceiling_cable_m: round(totalCeilingM),
      drop_cable_m: round(totalDropM),
      home_run_m: round(totalHomeRunM),
      total_cable_m: round(totalCable2cM + totalCable3cM),
      cable_2c_m: round(totalCable2cM),
      cable_3c_m: round(totalCable3cM),
      conduit_m: round(totalConduitM)
    },
    assumptions: [
      '照明は部屋の用途別の目標照度から、LEDベースライト40W（4000lm）またはLEDダウンライト10W（1000lm）を天井へ格子配置した。',
      '照明率0.65、保守率0.8、余裕率1.0で計算した。実際の器具効率・反射率・昼光は反映していない。',
      'コンセントは外周長3mごと（最低2口）に壁付2口を置き、長机・流し台・洗面台・エアコンには専用コンセントを追加した。',
      'スイッチは扉1か所につき1個、扉のない部屋は1個。高さ1200mm、コンセント高さ300mm（エアコン専用は1800mm）と仮定した。',
      '分電盤は事務室（z5）の階段側に1台、30回路と仮定した。回路数は照明・コンセント・エアコン・厨房の概算。',
      '配線長は天井の照明間をマンハッタン距離の最小全域木で結び、分電盤までの幹線、スイッチ・コンセントの垂直降下、10%の余長を加えた概算。',
      '壁内・天井裏の実際の経路、電圧降下、許容電流、接地、防火区画、予備回路は検討していない。',
      'この配置は見積の初期数量であり、電気設備設計ではない。施工前に有資格者の確認が必要。'
    ]
  };
}
