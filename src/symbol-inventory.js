/* Room-scoped symbol inventory for review and dictionary building.
 *
 * This module does not recognize rooms and does not assign final semantic
 * labels. It takes caller-provided room/zone polygons, collects small native
 * primitives inside each zone, groups nearby strokes into symbol candidates,
 * measures simple shape features, proposes transparent review labels, and
 * deduplicates repeated shapes into families.
 *
 * Browser/CPU friendly: no DOM, no Node APIs, typed arrays only.
 */

const DEFAULT_LIMITS = Object.freeze({
  maxPrimitives: 200_000,
  maxSymbols: 20_000,
  maxSymbolWidth: 4_000,
  maxSymbolHeight: 4_000,
  clusterGap: 15,
  endpointTolerance: 8,
  minPrimitives: 1
});

const SYMBOL_RULES = Object.freeze([
  {
    id: 'column',
    name: '柱',
    category: '構造',
    confidence: 'high',
    reason: '900〜1100mm角で、四辺と対角線を持つ',
    test: f => f.width >= 900 && f.width <= 1100 && f.height >= 900 && f.height <= 1100 && f.lineCount >= 4 && f.diagonalCount >= 2
  },
  {
    id: 'locker',
    name: 'ロッカー',
    category: '家具',
    confidence: 'medium',
    reason: '奥行150〜300mm、高さ700〜900mmの縦長の箱で、対角線またはXを持つ',
    test: f => Math.min(f.width, f.height) >= 150 && Math.min(f.width, f.height) <= 300
      && Math.max(f.width, f.height) >= 700 && Math.max(f.width, f.height) <= 900 && f.diagonalCount >= 1
      && f.height >= f.width
  },
  {
    id: 'shelf',
    name: '棚',
    category: '家具',
    confidence: 'medium',
    reason: '奥行150〜300mm、幅700〜900mmの横長の箱で、対角線またはXを持つ',
    test: f => Math.min(f.width, f.height) >= 150 && Math.min(f.width, f.height) <= 300
      && Math.max(f.width, f.height) >= 700 && Math.max(f.width, f.height) <= 900 && f.diagonalCount >= 1
      && f.width > f.height
  },
  {
    id: 'desk',
    name: '事務机',
    category: '家具',
    confidence: 'medium',
    reason: '奥行400〜600mm、幅1100〜1400mmで、円形の脚または配線孔を持つ',
    test: f => Math.min(f.width, f.height) >= 400 && Math.min(f.width, f.height) <= 600
      && Math.max(f.width, f.height) >= 1100 && Math.max(f.width, f.height) <= 1400 && f.circleCount >= 1
  },
  {
    id: 'counter',
    name: 'カウンター',
    category: '家具',
    confidence: 'low',
    reason: '奥行150〜300mm、幅1100〜1400mmで、円形の穴または脚を持つ',
    test: f => Math.min(f.width, f.height) >= 150 && Math.min(f.width, f.height) <= 300
      && Math.max(f.width, f.height) >= 1100 && Math.max(f.width, f.height) <= 1400 && f.circleCount >= 1
  },
  {
    id: 'handwash',
    name: '手洗器',
    category: '衛生器具',
    confidence: 'low',
    reason: '約100mm角で、直線と円弧で作られた小さな水盤',
    test: f => f.width >= 80 && f.width <= 120 && f.height >= 80 && f.height <= 120 && f.arcCount >= 1
  },
  {
    id: 'sink',
    name: '流し',
    category: '衛生器具',
    confidence: 'low',
    reason: '350〜450mm×400〜520mmの箱で、内側に水盤状の線を持つ',
    test: f => Math.min(f.width, f.height) >= 350 && Math.min(f.width, f.height) <= 450
      && Math.max(f.width, f.height) >= 400 && Math.max(f.width, f.height) <= 520 && f.lineCount >= 3
  },
  {
    id: 'sink_counter',
    name: '流し台または実験台',
    category: '家具・衛生',
    confidence: 'low',
    reason: '奥行450〜550mm、幅1100〜1300mmの箱で、天板と水盤を持つ',
    test: f => Math.min(f.width, f.height) >= 450 && Math.min(f.width, f.height) <= 550
      && Math.max(f.width, f.height) >= 1100 && Math.max(f.width, f.height) <= 1300 && f.lineCount >= 3
  },
  {
    id: 'lab_bench',
    name: '実験台または作業台',
    category: '家具',
    confidence: 'low',
    reason: '奥行450〜600mm、幅900〜1100mmの箱で、天板状の線を持つ',
    test: f => Math.min(f.width, f.height) >= 450 && Math.min(f.width, f.height) <= 600
      && Math.max(f.width, f.height) >= 900 && Math.max(f.width, f.height) <= 1100 && f.lineCount >= 3
  },
  {
    id: 'shelf_counter',
    name: '棚または作業台',
    category: '家具',
    confidence: 'low',
    reason: '奥行250〜350mm、幅1100〜1300mmの細長い箱',
    test: f => Math.min(f.width, f.height) >= 250 && Math.min(f.width, f.height) <= 350
      && Math.max(f.width, f.height) >= 1100 && Math.max(f.width, f.height) <= 1300 && f.lineCount >= 3
  },
  {
    id: 'toilet_compartment',
    name: '流し台または大便器',
    category: '衛生器具',
    confidence: 'low',
    reason: '450〜550mm角の箱で、内側に水盤または便器形状を持つ。実験室では流し台の可能性もある',
    test: f => f.width >= 450 && f.width <= 550 && f.height >= 450 && f.height <= 550 && f.lineCount >= 4
  },
  {
    id: 'toilet',
    name: '大便器',
    category: '衛生器具',
    confidence: 'low',
    reason: '750〜850mm×950〜1050mmの箱で、内側に便器形状を持つ',
    test: f => Math.min(f.width, f.height) >= 750 && Math.min(f.width, f.height) <= 850
      && Math.max(f.width, f.height) >= 950 && Math.max(f.width, f.height) <= 1050 && f.lineCount >= 4
  },
  {
    id: 'partition',
    name: 'パーテーションまたはホワイトボード',
    category: '家具',
    confidence: 'low',
    reason: '厚さ40〜60mm、長さ700〜1300mmの細長い線状の記号',
    test: f => Math.min(f.width, f.height) >= 40 && Math.min(f.width, f.height) <= 60
      && Math.max(f.width, f.height) >= 700 && Math.max(f.width, f.height) <= 1300
  },
  {
    id: 'light_or_stool',
    name: '照明器具または丸椅子',
    category: '未確認',
    confidence: 'ambiguous',
    reason: '直径180〜220mmの単円。照明器具か丸椅子かは配置では決められない',
    test: f => f.circleCount === 1 && f.width >= 180 && f.width <= 220 && f.height >= 180 && f.height <= 220
  },
  {
    id: 'double_outlet_or_burner',
    name: '2連コンセントまたは2口器具',
    category: '未確認',
    confidence: 'ambiguous',
    reason: '直径230〜270mmの円の中に、小さな円を2つ以上持つ',
    test: f => f.circleCount >= 3 && f.width >= 230 && f.width <= 270 && f.height >= 230 && f.height <= 270
  }
]);

// Text near a symbol can settle a name that shape alone cannot. These rules
// run before the shape rules, but only when the caller supplied textCandidates.
// They are still review proposals, not ground-truth labels.
const TEXT_SYMBOL_RULES = Object.freeze([
  {
    id: 'security_sensor',
    name: 'セコム（防犯センサー）',
    category: '防犯設備',
    confidence: 'high',
    family_key: 'light_or_stool',
    reason: '近くに「セコム」の文字があり、200mm前後の単円である',
    test: (f, text) => text.includes('セコム')
      && f.circleCount === 1 && f.minDimension >= 180 && f.maxDimension <= 220
  },
  {
    id: 'water_heater_basin',
    name: '洗面台',
    category: '衛生器具',
    confidence: 'medium',
    family_key: 'toilet_compartment',
    reason: '近くに「電気温水器」の文字があるため、電気温水器の付いた洗面台の可能性が高い',
    test: (f, text) => text.includes('電気温水器')
      && f.minDimension >= 300 && f.maxDimension <= 800 && f.lineCount >= 3
  },
  {
    id: 'pc_desk',
    name: '事務机',
    category: '家具',
    confidence: 'high',
    family_key: 'desk',
    reason: '近くに「PC機材」の文字があり、机の寸法（奥行400〜600mm・幅1100〜1400mm）に合う',
    test: (f, text) => text.includes('PC機材')
      && f.minDimension >= 400 && f.minDimension <= 600
      && f.maxDimension >= 1100 && f.maxDimension <= 1400
  },
  {
    id: 'kitchen_sink',
    name: '流し',
    category: '衛生器具',
    confidence: 'high',
    family_key: 'sink',
    reason: '近くに「給湯」の文字があり、流しの寸法（350〜450mm×400〜520mm）に合う',
    test: (f, text) => text.includes('給湯')
      && f.minDimension >= 350 && f.minDimension <= 450
      && f.maxDimension >= 400 && f.maxDimension <= 520
  }
]);

function finitePoint(p) { return !!p && Number.isFinite(p.x) && Number.isFinite(p.y); }
function finitePositive(n) { return Number.isFinite(n) && n > 0; }
function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function clean(n) { return Math.abs(n) < 1e-9 ? 0 : n; }
function integer(value, name, min) {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError(`${name} must be a safe integer >= ${min}`);
  return value;
}
function number(value, name, min) {
  if (!Number.isFinite(value) || value < min) throw new RangeError(`${name} must be a finite number >= ${min}`);
  return value;
}

function primitiveBounds(p) {
  if (p.kind === 'line') {
    if (!finitePoint(p.start) || !finitePoint(p.end)) return null;
    return {
      minX: clean(Math.min(p.start.x, p.end.x)), minY: clean(Math.min(p.start.y, p.end.y)),
      maxX: clean(Math.max(p.start.x, p.end.x)), maxY: clean(Math.max(p.start.y, p.end.y))
    };
  }
  if ((p.kind === 'circle' || p.kind === 'arc') && finitePoint(p.center) && finitePositive(p.radius)) {
    return {
      minX: clean(p.center.x - p.radius), minY: clean(p.center.y - p.radius),
      maxX: clean(p.center.x + p.radius), maxY: clean(p.center.y + p.radius)
    };
  }
  return null;
}

function boundsCenter(b) { return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }; }

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a[1] > point.y) !== (b[1] > point.y)
      && point.x < (b[0] - a[0]) * (point.y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function normalizeRegions(regions) {
  if (!Array.isArray(regions) || !regions.length) throw new TypeError('regions must be a non-empty array.');
  return regions.map((region, index) => {
    const id = typeof region.id === 'string' && region.id ? region.id : `region-${index + 1}`;
    const name = typeof region.name === 'string' && region.name ? region.name : id;
    let polygon = region.polygon_xy;
    if (!polygon && region.bounds) {
      const b = region.bounds;
      polygon = [[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]];
    }
    if (!Array.isArray(polygon) || polygon.length < 3) throw new TypeError(`region ${id} needs polygon_xy or bounds.`);
    const cleanPolygon = polygon.map(point => {
      if (!Array.isArray(point) || point.length < 2 || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
        throw new TypeError(`region ${id} has an invalid polygon point.`);
      }
      return [point[0], point[1]];
    });
    let area = 0;
    for (let i = 0; i < cleanPolygon.length; i++) {
      const a = cleanPolygon[i], b = cleanPolygon[(i + 1) % cleanPolygon.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    if (Math.abs(area) < 1e-9) throw new RangeError(`region ${id} has zero area.`);
    return { id, name, polygon_xy: cleanPolygon };
  });
}

function unionFind(n) {
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const sizes = new Uint32Array(n).fill(1);
  function find(x) {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    while (parent[x] !== x) { const next = parent[x]; parent[x] = root; x = next; }
    return root;
  }
  function union(a, b) {
    let ra = find(a), rb = find(b);
    if (ra === rb) return;
    if (sizes[ra] < sizes[rb]) [ra, rb] = [rb, ra];
    parent[rb] = ra;
    sizes[ra] += sizes[rb];
  }
  return { find, union };
}

function bboxGap(a, b) {
  const dx = Math.max(a.minX - b.maxX, b.minX - a.maxX, 0);
  const dy = Math.max(a.minY - b.maxY, b.minY - a.maxY, 0);
  return Math.hypot(dx, dy);
}

function bboxContains(outer, inner, margin = 0) {
  return inner.minX >= outer.minX - margin && inner.maxX <= outer.maxX + margin
    && inner.minY >= outer.minY - margin && inner.maxY <= outer.maxY + margin;
}

function groupBounds(entries) {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const entry of entries) {
    bounds.minX = Math.min(bounds.minX, entry.bounds.minX);
    bounds.minY = Math.min(bounds.minY, entry.bounds.minY);
    bounds.maxX = Math.max(bounds.maxX, entry.bounds.maxX);
    bounds.maxY = Math.max(bounds.maxY, entry.bounds.maxY);
  }
  return bounds;
}

function shouldMergeGroups(a, b, clusterGap, endpointTolerance) {
  const ab = groupBounds(a), bb = groupBounds(b);
  if (bboxGap(ab, bb) <= clusterGap) return true;
  const smallCurve = entries => entries.some(entry => entry.primitive.kind !== 'line'
    && finitePositive(entry.primitive.radius) && entry.primitive.radius <= 60);
  if ((smallCurve(a) || smallCurve(b)) && (bboxContains(ab, bb) || bboxContains(bb, ab))) return true;
  for (const ea of a) {
    if (ea.primitive.kind !== 'line') continue;
    for (const eb of b) {
      if (eb.primitive.kind !== 'line') continue;
      for (const pa of [ea.primitive.start, ea.primitive.end]) {
        for (const pb of [eb.primitive.start, eb.primitive.end]) {
          if (distance(pa, pb) <= endpointTolerance) return true;
        }
      }
    }
  }
  return false;
}

function lineAngle(line) {
  const angle = Math.atan2(line.end.y - line.start.y, line.end.x - line.start.x) * 180 / Math.PI;
  return ((angle % 180) + 180) % 180;
}

function isAxisAligned(line, toleranceDeg = 5) {
  const angle = lineAngle(line);
  return angle <= toleranceDeg || angle >= 180 - toleranceDeg || Math.abs(angle - 90) <= toleranceDeg;
}

function endpointKey(point, tolerance) {
  return `${Math.round(point.x / tolerance)},${Math.round(point.y / tolerance)}`;
}

function isClosedLinework(lines, tolerance) {
  if (lines.length < 3) return false;
  const degrees = new Map();
  for (const line of lines) {
    for (const point of [line.start, line.end]) {
      const key = endpointKey(point, tolerance);
      degrees.set(key, (degrees.get(key) ?? 0) + 1);
    }
  }
  return [...degrees.values()].every(degree => degree === 2);
}

function measureFeatures(entries) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let lineCount = 0, arcCount = 0, circleCount = 0, diagonalCount = 0, horizontalCount = 0, verticalCount = 0;
  const lines = [];
  for (const { primitive } of entries) {
    const b = primitiveBounds(primitive);
    minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
    if (primitive.kind === 'line') {
      lineCount++;
      lines.push(primitive);
      const angle = lineAngle(primitive);
      if (angle <= 5 || angle >= 175) horizontalCount++;
      else if (Math.abs(angle - 90) <= 5) verticalCount++;
      else diagonalCount++;
    } else if (primitive.kind === 'arc') arcCount++;
    else if (primitive.kind === 'circle') circleCount++;
  }
  const width = maxX - minX, height = maxY - minY;
  const innerCircleCount = entries.filter(({ primitive }) => primitive.kind === 'circle'
    && primitive.center.x > minX + width * 0.05 && primitive.center.x < maxX - width * 0.05
    && primitive.center.y > minY + height * 0.05 && primitive.center.y < maxY - height * 0.05
    && primitive.radius < Math.min(width, height) * 0.45).length;
  return {
    width: clean(width), height: clean(height),
    minDimension: clean(Math.min(width, height)), maxDimension: clean(Math.max(width, height)),
    aspectRatio: width > 0 ? Number((height / width).toFixed(3)) : null,
    lineCount, arcCount, circleCount, diagonalCount, horizontalCount, verticalCount,
    innerCircleCount,
    closed: isClosedLinework(lines, 8),
    bounds: { minX: clean(minX), minY: clean(minY), maxX: clean(maxX), maxY: clean(maxY) }
  };
}

function proposeLabel(features, nearbyText = []) {
  const text = nearbyText.map(item => String(item.text ?? '')).join('').replace(/\s+/gu, '').normalize('NFKC');
  if (text) {
    for (const rule of TEXT_SYMBOL_RULES) {
      if (rule.test(features, text)) return { proposed_name: rule.name, category: rule.category, confidence: rule.confidence, rule_id: rule.id, family_key: rule.family_key, reason: rule.reason };
    }
  }
  for (const rule of SYMBOL_RULES) {
    if (rule.test(features)) return { proposed_name: rule.name, category: rule.category, confidence: rule.confidence, rule_id: rule.id, reason: rule.reason };
  }
  return { proposed_name: '未確認', category: '未確認', confidence: 'unknown', rule_id: null, reason: '既知の形ルールに一致しない' };
}

function familySignature(features, ruleId) {
  const q = n => Math.round(n / 50) * 50;
  if (ruleId) return `${ruleId}|${q(features.width)}x${q(features.height)}`;
  return [q(features.width), q(features.height), features.lineCount, features.arcCount, features.circleCount,
    features.diagonalCount, features.innerCircleCount].join('|');
}

function nearbyTextFor(bounds, textCandidates, margin = 500) {
  if (!Array.isArray(textCandidates) || !textCandidates.length) return [];
  const found = [];
  for (const text of textCandidates) {
    if (typeof text?.text !== 'string' || !text.text || !text.position) continue;
    if (!finitePoint(text.position)) continue;
    if (/^[\d.,+\-−±/\\×xXφΦRr\s]+$/u.test(text.text)) continue;
    if (text.position.x < bounds.minX - margin || text.position.x > bounds.maxX + margin) continue;
    if (text.position.y < bounds.minY - margin || text.position.y > bounds.maxY + margin) continue;
    found.push({ text: text.text, position: { x: text.position.x, y: text.position.y }, layer: text.layer ?? null });
    if (found.length >= 3) break;
  }
  return found;
}

/**
 * Build a room-scoped symbol inventory from native CAD primitives.
 * @param {{primitives?: Array}} geometry
 * @param {{
 *   regions: Array<{id?: string, name?: string, polygon_xy?: number[][], bounds?: {minX:number,minY:number,maxX:number,maxY:number}}>,
 *   symbolLayers?: string[],
 *   textCandidates?: Array,
 *   maxPrimitives?: number,
 *   maxSymbols?: number,
 *   maxSymbolWidth?: number,
 *   maxSymbolHeight?: number,
 *   clusterGap?: number,
 *   endpointTolerance?: number,
 *   minPrimitives?: number,
 *   separateByLayer?: boolean
 * }} options
 */
export function buildSymbolInventory(geometry, options = {}) {
  const regions = normalizeRegions(options.regions);
  const maxPrimitives = integer(options.maxPrimitives ?? DEFAULT_LIMITS.maxPrimitives, 'maxPrimitives', 1);
  const maxSymbols = integer(options.maxSymbols ?? DEFAULT_LIMITS.maxSymbols, 'maxSymbols', 1);
  const maxSymbolWidth = number(options.maxSymbolWidth ?? DEFAULT_LIMITS.maxSymbolWidth, 'maxSymbolWidth', 1);
  const maxSymbolHeight = number(options.maxSymbolHeight ?? DEFAULT_LIMITS.maxSymbolHeight, 'maxSymbolHeight', 1);
  const clusterGap = number(options.clusterGap ?? DEFAULT_LIMITS.clusterGap, 'clusterGap', 0);
  const endpointTolerance = number(options.endpointTolerance ?? DEFAULT_LIMITS.endpointTolerance, 'endpointTolerance', 0);
  const minPrimitives = integer(options.minPrimitives ?? DEFAULT_LIMITS.minPrimitives, 'minPrimitives', 1);
  const separateByLayer = options.separateByLayer === true;
  const symbolLayers = options.symbolLayers ? new Set(options.symbolLayers.map(String)) : null;
  const primitives = geometry?.primitives;
  if (!Array.isArray(primitives)) throw new TypeError('geometry.primitives must be an array.');
  if (primitives.length > maxPrimitives) throw new RangeError(`geometry.primitives exceeds maxPrimitives (${maxPrimitives}).`);

  const diagnostics = [];
  const candidates = [];
  let skippedOutside = 0, skippedLayer = 0, skippedSize = 0, skippedInvalid = 0, skippedDegenerate = 0, skippedDegeneratePrimitiveCount = 0;
  for (let primitiveIndex = 0; primitiveIndex < primitives.length; primitiveIndex++) {
    const primitive = primitives[primitiveIndex];
    if (!primitive || !['line', 'arc', 'circle'].includes(primitive.kind)) { skippedInvalid++; continue; }
    if (symbolLayers && !symbolLayers.has(String(primitive.layer ?? '0'))) { skippedLayer++; continue; }
    const bounds = primitiveBounds(primitive);
    if (!bounds) { skippedInvalid++; continue; }
    const width = bounds.maxX - bounds.minX, height = bounds.maxY - bounds.minY;
    if (width > maxSymbolWidth || height > maxSymbolHeight) { skippedSize++; continue; }
    const center = boundsCenter(bounds);
    let region = null;
    for (const candidateRegion of regions) {
      if (pointInPolygon(center, candidateRegion.polygon_xy)) { region = candidateRegion; break; }
    }
    if (!region) { skippedOutside++; continue; }
    candidates.push({ primitive, primitiveIndex, bounds, center, region });
  }
  if (!candidates.length) diagnostics.push({ code: 'NO_SYMBOL_PRIMITIVE_IN_REGIONS', message: 'No supported primitive center fell inside the supplied regions.' });

  const symbols = [];
  for (const region of regions) {
    const inRegion = candidates.filter(candidate => candidate.region.id === region.id);
    if (!inRegion.length) continue;
    const layerPartitions = new Map();
    for (const entry of inRegion) {
      const key = separateByLayer ? String(entry.primitive.layer ?? '0') : '*';
      if (!layerPartitions.has(key)) layerPartitions.set(key, []);
      layerPartitions.get(key).push(entry);
    }
    const mergedGroups = [];
    for (const layerEntries of layerPartitions.values()) {
    const uf = unionFind(layerEntries.length);
    for (let i = 0; i < layerEntries.length; i++) {
      for (let j = i + 1; j < layerEntries.length; j++) {
        const a = layerEntries[i], b = layerEntries[j];
        if (bboxGap(a.bounds, b.bounds) <= clusterGap) { uf.union(i, j); continue; }
        // A desk grommet or a basin drain can be a circle fully inside the
        // outline of a larger symbol. Merge only when at least one side is a
        // curve, so two overlapping line-drawn symbols are not collapsed.
        const smallCurve = primitive => primitive.kind !== 'line' && finitePositive(primitive.radius) && primitive.radius <= 60;
        if ((smallCurve(a.primitive) || smallCurve(b.primitive))
            && (bboxContains(a.bounds, b.bounds) || bboxContains(b.bounds, a.bounds))) {
          uf.union(i, j);
          continue;
        }
        if (a.primitive.kind === 'line' && b.primitive.kind === 'line') {
          const endpointsA = [a.primitive.start, a.primitive.end];
          const endpointsB = [b.primitive.start, b.primitive.end];
          let joined = false;
          for (const pa of endpointsA) for (const pb of endpointsB) if (distance(pa, pb) <= endpointTolerance) joined = true;
          if (joined) uf.union(i, j);
        }
      }
    }
    const groups = new Map();
    for (let i = 0; i < layerEntries.length; i++) {
      const root = uf.find(i);
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(layerEntries[i]);
    }
    // Second pass: an inner circle (desk grommet, drain) can be fully inside
    // the aggregate bounds of a symbol even when it touches no individual line.
    // Merge by aggregate bounds, then repeat until stable.
    const layerMergedGroups = [...groups.values()].map(group => [...group]);
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < layerMergedGroups.length && !changed; i++) {
        for (let j = i + 1; j < layerMergedGroups.length; j++) {
          if (shouldMergeGroups(layerMergedGroups[i], layerMergedGroups[j], clusterGap, endpointTolerance)) {
            layerMergedGroups[i].push(...layerMergedGroups[j]);
            layerMergedGroups.splice(j, 1);
            changed = true;
            break;
          }
        }
      }
    }
    mergedGroups.push(...layerMergedGroups);
    }
    const regionSymbols = [];
    for (const entries of mergedGroups) {
      if (entries.length < minPrimitives) continue;
      const features = measureFeatures(entries);
      if (!(features.width > 0) && !(features.height > 0)) continue;
      if (features.minDimension < 10) { skippedDegenerate++; skippedDegeneratePrimitiveCount += entries.length; continue; }
      if (features.width > maxSymbolWidth || features.height > maxSymbolHeight) { skippedSize++; continue; }
      const nearbyText = nearbyTextFor(features.bounds, options.textCandidates);
      const label = proposeLabel(features, nearbyText);
      const symbol = {
        id: `SYM-${String(symbols.length + regionSymbols.length + 1).padStart(5, '0')}`,
        region_id: region.id,
        region_name: region.name,
        bounds: features.bounds,
        center: boundsCenter(features.bounds),
        width_mm: Number(features.width.toFixed(3)),
        height_mm: Number(features.height.toFixed(3)),
        layer: entries[0].primitive.layer ?? '0',
        layers: [...new Set(entries.map(entry => String(entry.primitive.layer ?? '0')))],
        primitive_count: entries.length,
        primitive_indices: entries.map(entry => entry.primitiveIndex),
        primitive_kinds: {
          line: features.lineCount, arc: features.arcCount, circle: features.circleCount
        },
        features,
        proposed_name: label.proposed_name,
        category: label.category,
        confidence: label.confidence,
        rule_id: label.rule_id,
        family_key: label.family_key ?? label.rule_id,
        reason: label.reason,
        status: label.confidence === 'high' ? 'proposed_high_confidence_review' : label.confidence === 'unknown' ? 'unknown_requires_user_identification' : 'proposed_requires_user_confirmation',
        nearby_text: nearbyText
      };
      regionSymbols.push(symbol);
      if (symbols.length + regionSymbols.length >= maxSymbols) break;
    }
    regionSymbols.sort((a, b) => a.bounds.minY - b.bounds.minY || a.bounds.minX - b.bounds.minX);
    for (const symbol of regionSymbols) symbols.push(symbol);
    if (symbols.length >= maxSymbols) {
      diagnostics.push({ code: 'SYMBOL_LIMIT_REACHED', maxSymbols });
      break;
    }
  }

  const familyMap = new Map();
  for (const symbol of symbols) {
      const signature = familySignature(symbol.features, symbol.family_key ?? symbol.rule_id);
    if (!familyMap.has(signature)) {
      familyMap.set(signature, {
        id: '',
        signature,
        proposed_name: symbol.proposed_name,
        category: symbol.category,
        confidence: symbol.confidence,
        reason: symbol.reason,
        width_mm: symbol.width_mm,
        height_mm: symbol.height_mm,
        count: 0,
        region_ids: [],
        instance_ids: [],
        representative_symbol_id: symbol.id,
        variants: []
      });
    }
    const family = familyMap.get(signature);
    family.count++;
    const variant = family.variants.find(item => item.primitive_count === symbol.primitive_count);
    if (variant) variant.count++;
    else family.variants.push({ primitive_count: symbol.primitive_count, count: 1 });
    if (!family.region_ids.includes(symbol.region_id)) family.region_ids.push(symbol.region_id);
    family.instance_ids.push(symbol.id);
    symbol.family_id = null;
  }
  const families = [...familyMap.values()].sort((a, b) => b.count - a.count || a.width_mm - b.width_mm || a.height_mm - b.height_mm);
  families.forEach((family, index) => { family.id = `FAM-${String(index + 1).padStart(3, '0')}`; });
  const familyBySignature = new Map(families.map(family => [family.signature, family]));
  for (const symbol of symbols) symbol.family_id = familyBySignature.get(familySignature(symbol.features, symbol.family_key ?? symbol.rule_id)).id;

  const unknownFamilies = families.filter(family => family.confidence === 'unknown' || family.confidence === 'ambiguous');
  const accountedPrimitiveCount = symbols.reduce((sum, symbol) => sum + symbol.primitive_count, 0);
  const unassignedPrimitiveCount = candidates.length - accountedPrimitiveCount - skippedDegeneratePrimitiveCount;
  const stats = {
    inputPrimitiveCount: primitives.length,
    candidatePrimitiveCount: candidates.length,
    accountedPrimitiveCount,
    unassignedPrimitiveCount,
    symbolCount: symbols.length,
    familyCount: families.length,
    regionCount: regions.length,
    regionsWithSymbols: new Set(symbols.map(symbol => symbol.region_id)).size,
    unknownFamilyCount: unknownFamilies.length,
    unknownSymbolCount: symbols.filter(symbol => symbol.confidence === 'unknown' || symbol.confidence === 'ambiguous').length,
    skippedOutsidePrimitiveCount: skippedOutside,
    skippedLayerPrimitiveCount: skippedLayer,
    skippedSizePrimitiveCount: skippedSize,
    skippedInvalidPrimitiveCount: skippedInvalid,
    skippedDegenerateSymbolCount: skippedDegenerate,
    skippedDegeneratePrimitiveCount
  };
  if (skippedOutside) diagnostics.push({ code: 'PRIMITIVE_CENTERS_OUTSIDE_REGIONS', count: skippedOutside });
  if (skippedSize) diagnostics.push({ code: 'PRIMITIVE_SIZE_LIMIT_EXCEEDED', count: skippedSize });
  if (skippedInvalid) diagnostics.push({ code: 'INVALID_OR_UNSUPPORTED_PRIMITIVES_IGNORED', count: skippedInvalid });
  if (skippedDegenerate) diagnostics.push({ code: 'DEGENERATE_SYMBOLS_IGNORED', count: skippedDegenerate });
  if (unassignedPrimitiveCount > 0) diagnostics.push({ code: 'UNASSIGNED_SYMBOL_PRIMITIVES', count: unassignedPrimitiveCount });

  return {
    status: 'review_only_symbol_inventory_not_ground_truth',
    regions,
    symbols,
    families,
    stats,
    diagnostics,
    settings: { maxPrimitives, maxSymbols, maxSymbolWidth, maxSymbolHeight, clusterGap, endpointTolerance, minPrimitives, separateByLayer, symbolLayers: symbolLayers ? [...symbolLayers] : null },
    note: 'Symbols and families are geometric review candidates. Proposed names are rule-based suggestions, not confirmed labels. Ambiguous and unknown symbols require user identification.'
  };
}
