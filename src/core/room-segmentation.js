/* Room/zone segmentation from wall-like CAD linework.
 *
 * This is a review-oriented geometric segmentation, not semantic room
 * classification or a validated accuracy claim. It selects a wall layer,
 * groups nearby wall strokes into plan units, closes small drafting gaps on a
 * bounded raster, floods the empty cells, and returns vectorized room polygons.
 *
 * Browser/CPU friendly: no DOM, no Node APIs, typed arrays only.
 */

function validNumber(value) { return Number.isFinite(value); }
function lineLength(line) { return Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y); }

const SPACE_LABELS = [
  { type: 'stair', pattern: /階段/ },
  { type: 'toilet', pattern: /便所|トイレ|WC|化粧室/i },
  { type: 'bath', pattern: /浴室|洗面所|洗面室|脱衣/ },
  { type: 'office', pattern: /事務室|応接室|会議室|OFFICE/i }
];

function classifyRoom(polygon, textCandidates) {
  if (!textCandidates?.length || polygon.length < 4) return { space_type: 'unknown', label_text: null, tags: [] };
  let best = null;
  for (const text of textCandidates) {
    if (typeof text?.text !== 'string' || !text.position || !validNumber(text.position.x) || !validNumber(text.position.y)) continue;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[i], b = polygon[j];
      if ((a[1] > text.position.y) !== (b[1] > text.position.y)
          && text.position.x < (b[0] - a[0]) * (text.position.y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    if (!inside) continue;
    for (const label of SPACE_LABELS) {
      if (label.pattern.test(text.text)) { best = { space_type: label.type, label_text: text.text, tags: [`LABEL_${label.type.toUpperCase()}`] }; break; }
    }
    if (best) break;
  }
  return best ?? { space_type: 'room', label_text: null, tags: [] };
}

function boundsOfLines(lines) {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const line of lines) {
    b.minX = Math.min(b.minX, line.start.x, line.end.x);
    b.maxX = Math.max(b.maxX, line.start.x, line.end.x);
    b.minY = Math.min(b.minY, line.start.y, line.end.y);
    b.maxY = Math.max(b.maxY, line.start.y, line.end.y);
  }
  return b;
}

function bboxOverlapsOrTouches(a, b, gap) {
  return a.minX <= b.maxX + gap && a.maxX >= b.minX - gap
    && a.minY <= b.maxY + gap && a.maxY >= b.minY - gap;
}

function unionFind(n) {
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  function find(x) {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    while (parent[x] !== x) { const next = parent[x]; parent[x] = root; x = next; }
    return root;
  }
  function union(a, b) {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  }
  return { find, union };
}

/** Pick the layer whose medium/long linework contributes the most length. */
export function selectWallLayers(geometry, options = {}) {
  const minWallLength = options.minWallLength ?? 0.5;
  const maxWallLength = options.maxWallLength ?? 100;
  const maxLayers = options.maxWallLayers ?? 1;
  const excludedPrimitiveIndices = new Set((options.lineClassification?.lines ?? [])
    .filter(item => item.decision === 'dimension_line')
    .map(item => item.primitive_index));
  const stats = new Map();
  const primitives = geometry?.primitives ?? [];
  for (let index = 0; index < primitives.length; index++) {
    if (excludedPrimitiveIndices.has(index)) continue;
    const line = primitives[index];
    if (line?.kind !== 'line' || !line.start || !line.end) continue;
    if (![line.start.x, line.start.y, line.end.x, line.end.y].every(validNumber)) continue;
    const length = lineLength(line);
    if (length < minWallLength || length > maxWallLength) continue;
    const layer = String(line.layer ?? '0');
    const item = stats.get(layer) ?? { layer, score: 0, line_count: 0 };
    item.score += length;
    item.line_count++;
    stats.set(layer, item);
  }
  const ranked = [...stats.values()].sort((a, b) => b.score - a.score || b.line_count - a.line_count);
  return {
    layers: ranked.slice(0, Math.max(1, maxLayers)).map(item => item.layer),
    ranked: ranked.map(item => ({ ...item, score: Number(item.score.toFixed(3)) })),
    diagnostics: ranked.length ? [] : [{ code: 'NO_WALL_LAYER_CANDIDATE', message: 'No finite linework in the configured wall-length range was found.' }]
  };
}

function groupWallLines(lines, tolerance) {
  const uf = unionFind(lines.length);
  const endpoints = new Map();
  for (const [index, line] of lines.entries()) {
    for (const point of [line.start, line.end]) {
      const key = `${Math.round(point.x / tolerance)},${Math.round(point.y / tolerance)}`;
      if (endpoints.has(key)) uf.union(index, endpoints.get(key));
      else endpoints.set(key, index);
    }
  }
  const groups = new Map();
  for (const [index, line] of lines.entries()) {
    const root = uf.find(index);
    const group = groups.get(root) ?? { lines: [], bounds: boundsOfLines([line]) };
    group.lines.push(line);
    group.bounds = {
      minX: Math.min(group.bounds.minX, line.start.x, line.end.x),
      maxX: Math.max(group.bounds.maxX, line.start.x, line.end.x),
      minY: Math.min(group.bounds.minY, line.start.y, line.end.y),
      maxY: Math.max(group.bounds.maxY, line.start.y, line.end.y)
    };
    groups.set(root, group);
  }
  return [...groups.values()];
}

function mergeUnitGroups(groups, gap) {
  const uf = unionFind(groups.length);
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      if (bboxOverlapsOrTouches(groups[i].bounds, groups[j].bounds, gap)) uf.union(i, j);
    }
  }
  const merged = new Map();
  for (let i = 0; i < groups.length; i++) {
    const root = uf.find(i);
    const item = merged.get(root) ?? { lines: [], bounds: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity } };
    const group = groups[i];
    item.lines.push(...group.lines);
    item.bounds.minX = Math.min(item.bounds.minX, group.bounds.minX);
    item.bounds.maxX = Math.max(item.bounds.maxX, group.bounds.maxX);
    item.bounds.minY = Math.min(item.bounds.minY, group.bounds.minY);
    item.bounds.maxY = Math.max(item.bounds.maxY, group.bounds.maxY);
    merged.set(root, item);
  }
  return [...merged.values()];
}

function rasterizeLine(grid, width, height, minX, minY, cellSize, line) {
  const x0 = Math.floor((line.start.x - minX) / cellSize);
  const y0 = Math.floor((line.start.y - minY) / cellSize);
  const x1 = Math.floor((line.end.x - minX) / cellSize);
  const y1 = Math.floor((line.end.y - minY) / cellSize);
  let x = x0, y = y0;
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let error = dx - dy;
  for (;;) {
    if (x >= 0 && y >= 0 && x < width && y < height) grid[y * width + x] = 1;
    if (x === x1 && y === y1) break;
    const e2 = 2 * error;
    if (e2 > -dy) { error -= dy; x += sx; }
    if (e2 < dx) { error += dx; y += sy; }
  }
}

function dilate(source, width, height, radius) {
  if (radius <= 0) return source;
  const target = new Uint8Array(source.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!source[y * width + x]) continue;
      const x0 = Math.max(0, x - radius), x1 = Math.min(width - 1, x + radius);
      const y0 = Math.max(0, y - radius), y1 = Math.min(height - 1, y + radius);
      for (let yy = y0; yy <= y1; yy++) target.fill(1, yy * width + x0, yy * width + x1 + 1);
    }
  }
  return target;
}

function floodRooms(blocked, width, height) {
  const component = new Int32Array(width * height).fill(-1);
  const sizes = [];
  const queue = new Int32Array(width * height);
  for (let start = 0; start < blocked.length; start++) {
    if (blocked[start] || component[start] >= 0) continue;
    const id = sizes.length;
    let head = 0, tail = 0, size = 0;
    queue[tail++] = start;
    component[start] = id;
    while (head < tail) {
      const cell = queue[head++];
      size++;
      const x = cell % width, y = (cell / width) | 0;
      if (x > 0) { const n = cell - 1; if (!blocked[n] && component[n] < 0) { component[n] = id; queue[tail++] = n; } }
      if (x + 1 < width) { const n = cell + 1; if (!blocked[n] && component[n] < 0) { component[n] = id; queue[tail++] = n; } }
      if (y > 0) { const n = cell - width; if (!blocked[n] && component[n] < 0) { component[n] = id; queue[tail++] = n; } }
      if (y + 1 < height) { const n = cell + width; if (!blocked[n] && component[n] < 0) { component[n] = id; queue[tail++] = n; } }
    }
    sizes.push(size);
  }
  return { component, sizes };
}

function touchesBorder(component, id, width, height) {
  for (let x = 0; x < width; x++) if (component[x] === id || component[(height - 1) * width + x] === id) return true;
  for (let y = 0; y < height; y++) if (component[y * width] === id || component[y * width + width - 1] === id) return true;
  return false;
}

function pointSegmentDistance(point, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point[0] - a[0], point[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSquared));
  return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dy));
}

function simplifyOpen(points, tolerance) {
  if (points.length <= 2 || tolerance <= 0) return points;
  let maxDistance = -1, index = -1;
  for (let i = 1; i < points.length - 1; i++) {
    const distance = pointSegmentDistance(points[i], points[0], points.at(-1));
    if (distance > maxDistance) { maxDistance = distance; index = i; }
  }
  if (maxDistance <= tolerance) return [points[0], points.at(-1)];
  const left = simplifyOpen(points.slice(0, index + 1), tolerance);
  const right = simplifyOpen(points.slice(index), tolerance);
  return [...left.slice(0, -1), ...right];
}

function simplifyRing(points, tolerance) {
  if (points.length <= 4 || tolerance <= 0) return points;
  // Split the closed ring at its farthest point from the first vertex.
  let farthest = 1, maxDistance = -1;
  for (let i = 1; i < points.length; i++) {
    const distance = Math.hypot(points[i][0] - points[0][0], points[i][1] - points[0][1]);
    if (distance > maxDistance) { maxDistance = distance; farthest = i; }
  }
  const first = simplifyOpen(points.slice(0, farthest + 1), tolerance);
  const second = simplifyOpen([...points.slice(farthest), points[0]], tolerance);
  const ring = [...first.slice(0, -1), ...second.slice(0, -1)];
  return ring.length >= 3 ? ring : points;
}

// Clockwise axis-aligned boundary edges, then a right-turn-first walk.
function vectorizeComponent(component, id, width, height, minX, minY, cellSize, tolerance) {
  const inside = (x, y) => x >= 0 && y >= 0 && x < width && y < height && component[y * width + x] === id;
  const edges = new Map();
  const add = (x0, y0, x1, y1) => {
    const key = `${x0},${y0}`;
    const list = edges.get(key) ?? [];
    list.push({ x: x1, y: y1, dir: x1 > x0 ? 0 : y1 > y0 ? 1 : x1 < x0 ? 2 : 3 });
    edges.set(key, list);
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (component[y * width + x] !== id) continue;
      if (!inside(x, y - 1)) add(x, y, x + 1, y);
      if (!inside(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!inside(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!inside(x - 1, y)) add(x, y + 1, x, y);
    }
  }
  const loops = [];
  const unused = new Set(edges.keys());
  for (const startKey of [...edges.keys()]) {
    if (!unused.has(startKey)) continue;
    const start = startKey.split(',').map(Number);
    const points = [];
    let x = start[0], y = start[1], guard = 0;
    while (guard++ < width * height * 8) {
      const key = `${x},${y}`;
      if (!unused.has(key)) break;
      const options = edges.get(key) ?? [];
      if (!options.length) break;
      points.push([x, y]);
      unused.delete(key);
      const incoming = points.length > 1
        ? (x > points.at(-2)[0] ? 0 : y > points.at(-2)[1] ? 1 : x < points.at(-2)[0] ? 2 : 3) : -1;
      let pick = 0;
      if (options.length > 1 && incoming >= 0) {
        // right turn, straight, left turn, back; keeps the component on the right.
        const priority = [(incoming + 1) % 4, incoming, (incoming + 3) % 4, (incoming + 2) % 4];
        pick = options.reduce((best, candidate, index) => {
          const rank = priority.indexOf(candidate.dir);
          return rank < priority.indexOf(options[best].dir) ? index : best;
        }, 0);
      }
      const next = options[pick];
      x = next.x; y = next.y;
      if (x === start[0] && y === start[1]) break;
    }
    if (points.length >= 4) loops.push(points);
  }
  if (!loops.length) return null;
  let best = loops[0], bestArea = -Infinity;
  for (const loop of loops) {
    let area = 0;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    if (Math.abs(area) > bestArea) { best = loop; bestArea = Math.abs(area); }
  }
  // Remove collinear points and close the ring.
  const simplified = [];
  for (let i = 0; i < best.length; i++) {
    const prev = best[(i - 1 + best.length) % best.length], cur = best[i], next = best[(i + 1) % best.length];
    const cross = (cur[0] - prev[0]) * (next[1] - cur[1]) - (cur[1] - prev[1]) * (next[0] - cur[0]);
    if (cross !== 0) simplified.push(cur);
  }
  const ring = simplifyRing(simplified.length >= 3 ? simplified : best, tolerance);
  const polygon = ring.map(([x, y]) => [minX + x * cellSize, minY + y * cellSize]);
  if (polygon.length && (polygon[0][0] !== polygon.at(-1)[0] || polygon[0][1] !== polygon.at(-1)[1])) polygon.push([...polygon[0]]);
  let area = 0;
  for (let i = 0; i < polygon.length - 1; i++) area += polygon[i][0] * polygon[i + 1][1] - polygon[i + 1][0] * polygon[i][1];
  return { polygon_xy: polygon, area: Math.abs(area) / 2 };
}

/**
 * Segment room-like empty spaces from wall linework.
 * @returns review-only room masks/vector polygons; never gold labels.
 */
export function segmentRooms(geometry, options = {}) {
  const minWallLength = options.minWallLength ?? 0.5;
  const maxWallLength = options.maxWallLength ?? 100;
  const componentTolerance = options.componentTolerance ?? 0.5;
  const unitMergeGap = options.unitMergeGap ?? 2;
  const minUnitWidth = options.minUnitWidth ?? 8;
  const minUnitHeight = options.minUnitHeight ?? 8;
  const minRoomArea = options.minRoomArea ?? 4;
  const minRoomAreaRatio = options.minRoomAreaRatio ?? 0;
  const minRoomWidth = options.minRoomWidth ?? 1;
  const minRoomHeight = options.minRoomHeight ?? 1;
  const maxRooms = options.maxRooms ?? 300;
  const maxGridCells = options.maxGridCells ?? 600_000;
  const gapCadUnits = options.gapCadUnits ?? 0.45;
  const marginCadUnits = options.marginCadUnits ?? 0.5;
  const wallThicknessCadUnits = options.wallThicknessCadUnits ?? 0.12;
  const vectorToleranceCells = options.vectorToleranceCells ?? 1.0;
  const textCandidates = options.textCandidates ?? [];
  const selected = options.wallLayers?.length
    ? { layers: [...options.wallLayers], ranked: [], diagnostics: [] }
    : selectWallLayers(geometry, {
        minWallLength,
        maxWallLength,
        maxWallLayers: options.maxWallLayers ?? 1,
        lineClassification: options.lineClassification
      });
  if (!selected.layers.length) {
    return { rooms: [], units: [], wallLayers: [], summary: { wall_layer_count: 0, wall_line_count: 0, unit_count: 0, room_count: 0, total_room_area: 0, method: 'raster_gap_closed_review_only' }, diagnostics: selected.diagnostics };
  }
  const layerSet = new Set(selected.layers);
  const lines = (geometry?.primitives ?? []).filter(line => line?.kind === 'line' && layerSet.has(String(line.layer ?? '0'))
    && line.start && line.end && [line.start.x, line.start.y, line.end.x, line.end.y].every(validNumber)
    && lineLength(line) >= minWallLength && lineLength(line) <= maxWallLength);
  if (!lines.length) {
    return { rooms: [], units: [], wallLayers: selected.layers, summary: { wall_layer_count: selected.layers.length, wall_line_count: 0, unit_count: 0, room_count: 0, total_room_area: 0, method: 'raster_gap_closed_review_only' }, diagnostics: [...selected.diagnostics, { code: 'NO_WALL_LINE_IN_RANGE', message: 'Selected wall layers contain no lines in the configured length range.' }] };
  }
  const groups = groupWallLines(lines, componentTolerance);
  const merged = mergeUnitGroups(groups, unitMergeGap);
  const drawingBounds = boundsOfLines(lines);
  const drawingWidth = Math.max(1e-9, drawingBounds.maxX - drawingBounds.minX);
  const drawingHeight = Math.max(1e-9, drawingBounds.maxY - drawingBounds.minY);
  const units = [];
  const rooms = [];
  const diagnostics = [...selected.diagnostics];
  for (const group of merged) {
    const b = group.bounds;
    const width = b.maxX - b.minX, height = b.maxY - b.minY;
    if (width < minUnitWidth || height < minUnitHeight) continue;
    if (group.lines.length < 4) continue;
    const margin = Math.max(0, marginCadUnits);
    const minX = b.minX - margin, maxX = b.maxX + margin, minY = b.minY - margin, maxY = b.maxY + margin;
    const cellSize = Math.max(width, height) / Math.sqrt(maxGridCells);
    const gridWidth = Math.max(8, Math.min(1600, Math.ceil((maxX - minX) / cellSize)));
    const gridHeight = Math.max(8, Math.min(1600, Math.ceil((maxY - minY) / cellSize)));
    const actualCellX = (maxX - minX) / gridWidth, actualCellY = (maxY - minY) / gridHeight;
    const cell = Math.max(actualCellX, actualCellY);
    const minAreaForUnit = Math.max(minRoomArea, width * height * minRoomAreaRatio);
    const minWidthForUnit = Math.max(minRoomWidth, width * 0.02);
    const minHeightForUnit = Math.max(minRoomHeight, height * 0.02);
    const wall = new Uint8Array(gridWidth * gridHeight);
    for (const line of group.lines) {
      const savedStart = line.start, savedEnd = line.end;
      // Rasterize with the same cell size on both axes; the grid is a square-cell view.
      rasterizeLine(wall, gridWidth, gridHeight, minX, minY, cell, line);
      line.start = savedStart; line.end = savedEnd;
    }
    const thickness = Math.max(1, Math.round(wallThicknessCadUnits / cell));
    const closed = dilate(wall, gridWidth, gridHeight, Math.max(thickness, Math.round(gapCadUnits / cell)));
    const { component, sizes } = floodRooms(closed, gridWidth, gridHeight);
    const unitRooms = [];
    for (let id = 0; id < sizes.length; id++) {
      const area = sizes[id] * cell * cell;
      if (area < minAreaForUnit) continue;
      if (touchesBorder(component, id, gridWidth, gridHeight)) continue;
      const vector = vectorizeComponent(component, id, gridWidth, gridHeight, minX, minY, cell, vectorToleranceCells);
      if (!vector || vector.polygon_xy.length < 4) continue;
      const xs = vector.polygon_xy.map(point => point[0]), ys = vector.polygon_xy.map(point => point[1]);
      if (Math.max(...xs) - Math.min(...xs) < minWidthForUnit) continue;
      if (Math.max(...ys) - Math.min(...ys) < minHeightForUnit) continue;
      const classification = classifyRoom(vector.polygon_xy, textCandidates);
      const room = {
        id: `room-${rooms.length + 1}`,
        unit_id: `unit-${units.length + 1}`,
        bounds: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) },
        area: Number(vector.area.toFixed(3)),
        raster_area: Number(area.toFixed(3)),
        polygon_xy: vector.polygon_xy,
        space_type: classification.space_type,
        label_text: classification.label_text,
        tags: classification.tags,
        confidence: 'review',
        reason_codes: ['WALL_LAYER_GAP_CLOSED', 'RASTER_FLOOD_FILL', 'VECTORIZED_MASK_BOUNDARY']
      };
      unitRooms.push(room);
      if (rooms.length >= maxRooms) break;
    }
    unitRooms.sort((a, b) => b.area - a.area);
    if (!unitRooms.length) continue;
    units.push({ id: `unit-${units.length + 1}`, bounds: b, wall_line_count: group.lines.length, grid: { width: gridWidth, height: gridHeight, cellSize: Number(cell.toFixed(6)) }, room_count: unitRooms.length });
    rooms.push(...unitRooms);
    if (rooms.length >= maxRooms) break;
  }
  rooms.sort((a, b) => b.area - a.area);
  for (const [index, room] of rooms.entries()) room.id = `room-${index + 1}`;
  const totalArea = rooms.reduce((sum, room) => sum + room.area, 0);
  if (!rooms.length) diagnostics.push({ code: 'NO_ROOM_AFTER_FILTER', message: 'Wall linework was found, but no non-border raster component passed the room filters.' });
  return {
    rooms,
    units,
    wallLayers: selected.layers,
    summary: {
      wall_layer_count: selected.layers.length,
      wall_line_count: lines.length,
      unit_count: units.length,
      room_count: rooms.length,
      total_room_area: Number(totalArea.toFixed(3)),
      method: 'raster_gap_closed_review_only'
    },
    diagnostics
  };
}
