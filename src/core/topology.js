/* Endpoint-graph face candidates from normalized line primitives.
 * This is a topology aid, not semantic room recognition. Optional intersection
 * noding is bounded and opt-in; curved edges and semantic classification remain out of scope.
 */

function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function edgeKey(a, b) { return a < b ? `${a}:${b}` : `${b}:${a}`; }
function cross(ax, ay, bx, by) { return ax * by - ay * bx; }
function areaOf(points) {
  const origin = points[0];
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const ax = a.x - origin.x, ay = a.y - origin.y;
    const bx = b.x - origin.x, by = b.y - origin.y;
    sum += ax * by - bx * ay;
  }
  return sum / 2;
}
function perimeterOf(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    sum += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return sum;
}

// Cell size is an indexing aid, never the distance threshold. Keeping shifted
// indices near 2**48 bounds subtraction/division rounding well below one cell;
// the fixed two-cell halo covers that rounding as well as the tolerance radius.
const MAX_ENDPOINT_CELL = 2 ** 48;
function createEndpointGrid(points, tolerance) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return { code: 'TOPOLOGY_COORDINATE_INVALID' };
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
  }
  if (minX === Infinity) minX = minY = maxX = maxY = 0;
  const extentX = maxX - minX, extentY = maxY - minY;
  if (!Number.isFinite(extentX) || !Number.isFinite(extentY)) return { code: 'TOPOLOGY_COORDINATE_EXTENT_INVALID' };
  const cellSize = Math.max(tolerance, Math.max(extentX, extentY) / MAX_ENDPOINT_CELL);
  const key = (x, y) => `${x},${y}`;
  function cell(point) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    if (tolerance === 0) return { x: point.x, y: point.y, key: key(point.x, point.y) };
    const x = Math.floor((point.x - minX) / cellSize), y = Math.floor((point.y - minY) / cellSize);
    // One extra cell allows rounding of extent / cellSize at the upper bound.
    // All halo additions are still distinct safe integers, including at zero.
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 0 || y < 0
        || x > MAX_ENDPOINT_CELL + 1 || y > MAX_ENDPOINT_CELL + 1) return null;
    return { x, y, key: key(x, y) };
  }
  function* neighborKeys(location) {
    if (tolerance === 0) { yield location.key; return; }
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) yield key(location.x + dx, location.y + dy);
  }
  return { cell, neighborKeys };
}

function* lineEndpoints(lines) {
  for (const line of lines) if (validLine(line)) { yield line.start; yield line.end; }
}

function createSnapper(tolerance, points, maxEndpointChecks) {
  const grid = createEndpointGrid(points, tolerance);
  const nodes = [];
  const cells = new Map();
  const state = { add, nodes, endpointChecks: 0, failure: grid.code ?? null };
  function add(point) {
    if (state.failure) return -1;
    const location = grid.cell(point);
    if (!location) { state.failure = 'TOPOLOGY_GRID_PRECISION_UNSAFE'; return -1; }
    if (tolerance === 0) {
      const found = cells.get(location.key);
      if (found !== undefined) return found;
      const id = nodes.push({ x: point.x, y: point.y }) - 1;
      cells.set(location.key, id);
      return id;
    }
    let best = -1, bestDistance = tolerance;
    for (const key of grid.neighborKeys(location)) {
      for (const id of cells.get(key) ?? []) {
        if (state.endpointChecks >= maxEndpointChecks) { state.failure = 'SNAP_ENDPOINT_CHECK_LIMIT_EXCEEDED'; return -1; }
        state.endpointChecks++;
        const d = distance(point, nodes[id]);
        if (d <= bestDistance && (best < 0 || d < bestDistance || id < best)) { best = id; bestDistance = d; }
      }
    }
    if (best >= 0) return best;
    const id = nodes.push({ x: point.x, y: point.y }) - 1;
    const key = location.key;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(id);
    return id;
  }
  return state;
}

function validLine(line) {
  return line?.start && line?.end && Number.isFinite(line.start.x) && Number.isFinite(line.start.y)
    && Number.isFinite(line.end.x) && Number.isFinite(line.end.y);
}

function approximateArc(arc, tolerance, maxSegments) {
  if (!arc?.center || !Number.isFinite(arc.center.x) || !Number.isFinite(arc.center.y)
      || !Number.isFinite(arc.radius) || arc.radius <= 0 || !Number.isFinite(arc.startAngleRad)
      || !Number.isFinite(arc.sweepRad) || arc.sweepRad === 0) return null;
  const ratio = Math.min(2, tolerance / arc.radius);
  const maxStep = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - ratio)));
  if (!(maxStep > 0)) return null;
  const segmentCount = Math.max(1, Math.ceil(Math.abs(arc.sweepRad) / maxStep), Math.ceil(Math.abs(arc.sweepRad) / (Math.PI / 2)));
  if (!Number.isSafeInteger(segmentCount) || segmentCount > maxSegments) return null;
  const points = [];
  for (let i = 0; i <= segmentCount; i++) {
    const angle = arc.startAngleRad + arc.sweepRad * i / segmentCount;
    points.push({ x: arc.center.x + arc.radius * Math.cos(angle), y: arc.center.y + arc.radius * Math.sin(angle) });
  }
  const lines = [];
  for (let i = 0; i < segmentCount; i++) lines.push({
    kind: 'line', sourceType: arc.sourceType ?? 'ARC', handle: arc.handle ?? null, layer: arc.layer ?? '0',
    segmentIndex: arc.segmentIndex ?? 0, start: points[i], end: points[i + 1],
    blockPath: arc.blockPath ?? [], insertHandlePath: arc.insertHandlePath ?? [], insertArrayPath: arc.insertArrayPath ?? [],
    curveApproximation: true
  });
  return lines;
}

function connectedArcIndices(primitives, snapTolerance, maxEndpointChecks) {
  const endpoints = [];
  for (const [primitiveIndex, primitive] of primitives.entries()) {
    if (primitive.kind === 'line' && validLine(primitive)) {
      endpoints.push({ primitiveIndex, point: primitive.start }, { primitiveIndex, point: primitive.end });
    } else if (primitive.kind === 'arc' && primitive.center && Number.isFinite(primitive.radius)
        && primitive.radius > 0 && Number.isFinite(primitive.startAngleRad) && Number.isFinite(primitive.sweepRad)) {
      for (const angle of [primitive.startAngleRad, primitive.startAngleRad + primitive.sweepRad]) {
        endpoints.push({ primitiveIndex, point: { x: primitive.center.x + primitive.radius * Math.cos(angle), y: primitive.center.y + primitive.radius * Math.sin(angle) } });
      }
    }
  }
  const grid = createEndpointGrid(endpoints.map(endpoint => endpoint.point), snapTolerance);
  if (grid.code) return { connected: new Set(), endpointChecks: 0, complete: false, code: grid.code };
  const buckets = new Map();
  for (const endpoint of endpoints) {
    const location = grid.cell(endpoint.point);
    if (!location) return { connected: new Set(), endpointChecks: 0, complete: false, code: 'TOPOLOGY_GRID_PRECISION_UNSAFE' };
    const key = location.key;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(endpoint);
  }
  let endpointChecks = 0, aborted = false, code = null;
  function touchesAnotherPrimitive(point, ownPrimitiveIndex) {
    const location = grid.cell(point);
    if (!location) { aborted = true; code = 'TOPOLOGY_GRID_PRECISION_UNSAFE'; return false; }
    for (const key of grid.neighborKeys(location)) {
      for (const candidate of buckets.get(key) ?? []) {
        if (endpointChecks >= maxEndpointChecks) { aborted = true; return false; }
        endpointChecks++;
        if (candidate.primitiveIndex === ownPrimitiveIndex) continue;
        if (distance(point, candidate.point) <= snapTolerance) return true;
      }
    }
    return false;
  }
  const connected = new Set();
  for (const [primitiveIndex, arc] of primitives.entries()) {
    if (aborted) break;
    if (arc.kind !== 'arc' || !arc.center || !Number.isFinite(arc.radius) || arc.radius <= 0
        || !Number.isFinite(arc.startAngleRad) || !Number.isFinite(arc.sweepRad)) continue;
    const start = { x: arc.center.x + arc.radius * Math.cos(arc.startAngleRad), y: arc.center.y + arc.radius * Math.sin(arc.startAngleRad) };
    const endAngle = arc.startAngleRad + arc.sweepRad;
    const end = { x: arc.center.x + arc.radius * Math.cos(endAngle), y: arc.center.y + arc.radius * Math.sin(endAngle) };
    if (touchesAnotherPrimitive(start, primitiveIndex) && !aborted && touchesAnotherPrimitive(end, primitiveIndex)) connected.add(primitiveIndex);
  }
  return { connected, endpointChecks, complete: !aborted, code };
}

function inUnitInterval(t) { return t >= -1e-12 && t <= 1 + 1e-12; }
function addInteriorParameter(list, t) {
  if (inUnitInterval(t) && t > 1e-12 && t < 1 - 1e-12) list.push(Math.max(0, Math.min(1, t)));
}
function parameterOnSegment(point, start, dx, dy) {
  const length2 = dx * dx + dy * dy;
  if (length2 === 0) return null;
  const qx = point.x - start.x, qy = point.y - start.y;
  const t = (qx * dx + qy * dy) / length2;
  const crossError = Math.abs(cross(qx, qy, dx, dy));
  const tolerance = 32 * Number.EPSILON * Math.max(1, Math.hypot(qx, qy) * Math.hypot(dx, dy));
  return inUnitInterval(t) && crossError <= tolerance ? Math.max(0, Math.min(1, t)) : null;
}

// Returns true when the pair adds at least one interior split point. Collinear
// overlaps are handled by inserting the overlapping endpoints into the opposite segment.
function addIntersectionParameters(a, b, paramsA, paramsB) {
  const px = a.start.x, py = a.start.y;
  const rx = a.end.x - px, ry = a.end.y - py;
  const qx = b.start.x, qy = b.start.y;
  const sx = b.end.x - qx, sy = b.end.y - qy;
  const qpx = qx - px, qpy = qy - py;
  const denominator = cross(rx, ry, sx, sy);
  const scale = Math.max(1, Math.hypot(rx, ry) * Math.hypot(sx, sy));
  const determinantTolerance = 32 * Number.EPSILON * scale;
  let beforeA = paramsA.length, beforeB = paramsB.length;

  if (Math.abs(denominator) <= determinantTolerance) {
    const collinearTolerance = 32 * Number.EPSILON * Math.max(1, Math.hypot(qpx, qpy) * Math.hypot(rx, ry));
    if (Math.abs(cross(qpx, qpy, rx, ry)) > collinearTolerance) return false;
    const ta0 = parameterOnSegment(b.start, a.start, rx, ry);
    const ta1 = parameterOnSegment(b.end, a.start, rx, ry);
    const bdx = b.end.x - b.start.x, bdy = b.end.y - b.start.y;
    const tb0 = parameterOnSegment(a.start, b.start, bdx, bdy);
    const tb1 = parameterOnSegment(a.end, b.start, bdx, bdy);
    if (ta0 !== null) addInteriorParameter(paramsA, ta0);
    if (ta1 !== null) addInteriorParameter(paramsA, ta1);
    if (tb0 !== null) addInteriorParameter(paramsB, tb0);
    if (tb1 !== null) addInteriorParameter(paramsB, tb1);
  } else {
    const t = cross(qpx, qpy, sx, sy) / denominator;
    const u = cross(qpx, qpy, rx, ry) / denominator;
    if (inUnitInterval(t) && inUnitInterval(u)) {
      addInteriorParameter(paramsA, t);
      addInteriorParameter(paramsB, u);
    }
  }
  return (paramsA.length - beforeA) + (paramsB.length - beforeB);
}

function splitAtIntersections(lines, maxIntersectionChecks, maxNodedSegments, maxGridCellReferences, maxBroadphasePairVisits) {
  const valid = [];
  const invalid = [];
  for (const [sourceIndex, line] of lines.entries()) {
    if (!validLine(line)) { invalid.push({ sourceIndex, line }); continue; }
    const minX = Math.min(line.start.x, line.end.x), maxX = Math.max(line.start.x, line.end.x);
    const minY = Math.min(line.start.y, line.end.y), maxY = Math.max(line.start.y, line.end.y);
    valid.push({ sourceIndex, line, minX, maxX, minY, maxY, params: [0, 1] });
  }

  const categoryFor = line => ({
    sourceType: line.sourceType === 'LWPOLYLINE' ? 'LWPOLYLINE' : line.sourceType === 'LINE' ? 'LINE' : 'OTHER',
    origin: line.blockPath?.length || line.insertHandlePath?.length || line.insertArrayPath?.length ? 'block' : 'direct'
  });
  const categoryKey = category => `${category.sourceType}|${category.origin}`;
  const categoryByIndex = valid.map(item => categoryFor(item.line));
  const groupStats = new Map();
  const pairStats = new Map();
  for (const category of categoryByIndex) {
    const key = categoryKey(category);
    if (!groupStats.has(key)) groupStats.set(key, { ...category, inputLines: 0, wideSegments: 0, gridCellReferences: 0, finalSplitPoints: 0, outputSegments: 0 });
    groupStats.get(key).inputLines++;
  }
  function pairStatsFor(aIndex, bIndex) {
    const a = categoryByIndex[aIndex], b = categoryByIndex[bIndex];
    const aKey = categoryKey(a), bKey = categoryKey(b);
    const ordered = aKey <= bKey ? [a, b] : [b, a];
    const key = `${categoryKey(ordered[0])}~${categoryKey(ordered[1])}`;
    if (!pairStats.has(key)) pairStats.set(key, {
      first: ordered[0], second: ordered[1], pairVisits: 0, overlappingBoxChecks: 0,
      pairsWithSplitParameters: 0, splitParameterInsertions: 0
    });
    return pairStats.get(key);
  }
  function snapshotStatistics(traversalComplete) {
    const sourceGroups = [...groupStats.values()].sort((a, b) => categoryKey(a).localeCompare(categoryKey(b)));
    const pairGroups = [...pairStats.values()].sort((a, b) => `${categoryKey(a.first)}~${categoryKey(a.second)}`.localeCompare(`${categoryKey(b.first)}~${categoryKey(b.second)}`));
    return {
      traversalComplete,
      totals: {
        inputLines: sourceGroups.reduce((sum, group) => sum + group.inputLines, 0),
        pairVisits: pairGroups.reduce((sum, pair) => sum + pair.pairVisits, 0),
        overlappingBoxChecks: pairGroups.reduce((sum, pair) => sum + pair.overlappingBoxChecks, 0),
        splitParameterInsertions: pairGroups.reduce((sum, pair) => sum + pair.splitParameterInsertions, 0),
        gridCellReferences: sourceGroups.reduce((sum, group) => sum + group.gridCellReferences, 0),
        wideSegments: sourceGroups.reduce((sum, group) => sum + group.wideSegments, 0),
        finalSplitPoints: sourceGroups.reduce((sum, group) => sum + group.finalSplitPoints, 0),
        outputSegments: sourceGroups.reduce((sum, group) => sum + group.outputSegments, 0)
      },
      sourceGroups,
      pairGroups
    };
  }

  if (!valid.length) return { ok: true, segments: [], invalid, checks: 0, splitPairs: 0, splitPoints: 0, gridReferences: 0, broadphasePairVisits: 0, statistics: snapshotStatistics(true) };
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const item of valid) {
    minX = Math.min(minX, item.minX); maxX = Math.max(maxX, item.maxX);
    minY = Math.min(minY, item.minY); maxY = Math.max(maxY, item.maxY);
  }
  const extentX = maxX - minX, extentY = maxY - minY, maxExtent = Math.max(extentX, extentY);
  if (!Number.isFinite(extentX) || !Number.isFinite(extentY)) return { ok: false, invalid, checks: 0, code: 'GRID_EXTENT_INVALID', statistics: snapshotStatistics(false) };
  const targetSide = Math.max(1, Math.ceil(Math.sqrt(valid.length)));
  const columns = extentX === 0 ? 1 : Math.max(1, Math.ceil(targetSide * (extentX / maxExtent)));
  const rows = extentY === 0 ? 1 : Math.max(1, Math.ceil(targetSide * (extentY / maxExtent)));
  const cellWidth = extentX === 0 ? 1 : extentX / columns;
  const cellHeight = extentY === 0 ? 1 : extentY / rows;
  const cellX = x => Math.min(columns - 1, Math.max(0, Math.floor((x - minX) / cellWidth)));
  const cellY = y => Math.min(rows - 1, Math.max(0, Math.floor((y - minY) / cellHeight)));
  const grid = new Map(), wideSegments = [], seen = new Uint32Array(valid.length);
  const maxCellsPerSegment = 64;
  let gridReferences = 0, broadphasePairVisits = 0, checks = 0, splitPairs = 0;
  let abortedCode = null;

  function checkPair(currentIndex, previousIndex) {
    if (seen[previousIndex] === currentIndex + 1) return true;
    seen[previousIndex] = currentIndex + 1;
    if (broadphasePairVisits >= maxBroadphasePairVisits) { abortedCode = 'BROADPHASE_VISIT_LIMIT_EXCEEDED'; return false; }
    broadphasePairVisits++;
    const pairStatsRecord = pairStatsFor(currentIndex, previousIndex);
    pairStatsRecord.pairVisits++;
    const current = valid[currentIndex], previous = valid[previousIndex];
    if (previous.maxX < current.minX || current.maxX < previous.minX || previous.maxY < current.minY || current.maxY < previous.minY) return true;
    pairStatsRecord.overlappingBoxChecks++;
    if (checks >= maxIntersectionChecks) { abortedCode = 'INTERSECTION_CHECK_LIMIT_EXCEEDED'; return false; }
    checks++;
    const addedParameters = addIntersectionParameters(previous.line, current.line, previous.params, current.params);
    if (addedParameters > 0) {
      splitPairs++;
      pairStatsRecord.pairsWithSplitParameters++;
      pairStatsRecord.splitParameterInsertions += addedParameters;
    }
    return true;
  }

  for (let currentIndex = 0; currentIndex < valid.length; currentIndex++) {
    const current = valid[currentIndex];
    const x0 = cellX(current.minX), x1 = cellX(current.maxX);
    const y0 = cellY(current.minY), y1 = cellY(current.maxY);
    const cellCount = (x1 - x0 + 1) * (y1 - y0 + 1);
    const isWide = cellCount > maxCellsPerSegment;

    for (const previousIndex of wideSegments) {
      if (!checkPair(currentIndex, previousIndex)) break;
    }
    if (!abortedCode && isWide) {
      for (let previousIndex = 0; previousIndex < currentIndex; previousIndex++) {
        if (!checkPair(currentIndex, previousIndex)) break;
      }
    } else if (!abortedCode) {
      for (let cx = x0; cx <= x1 && !abortedCode; cx++) for (let cy = y0; cy <= y1 && !abortedCode; cy++) {
        for (const previousIndex of grid.get(`${cx},${cy}`) ?? []) {
          if (!checkPair(currentIndex, previousIndex)) break;
        }
      }
    }
    if (abortedCode) return { ok: false, invalid, checks, gridReferences, broadphasePairVisits, code: abortedCode, count: abortedCode === 'BROADPHASE_VISIT_LIMIT_EXCEEDED' ? broadphasePairVisits : checks, statistics: snapshotStatistics(false) };

    if (isWide) {
      wideSegments.push(currentIndex);
      groupStats.get(categoryKey(categoryByIndex[currentIndex])).wideSegments++;
    } else {
      if (gridReferences + cellCount > maxGridCellReferences) {
        return { ok: false, invalid, checks, gridReferences, broadphasePairVisits, code: 'GRID_REFERENCE_LIMIT_EXCEEDED', count: gridReferences + cellCount, statistics: snapshotStatistics(false) };
      }
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const key = `${cx},${cy}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(currentIndex);
        gridReferences++;
        groupStats.get(categoryKey(categoryByIndex[currentIndex])).gridCellReferences++;
      }
    }
  }

  let outputCount = 0;
  for (const [index, item] of valid.entries()) {
    item.params.sort((a, b) => a - b);
    item.params = item.params.filter((t, index, values) => index === 0 || t - values[index - 1] > 1e-12);
    const group = groupStats.get(categoryKey(categoryByIndex[index]));
    group.finalSplitPoints += item.params.length - 2;
    group.outputSegments += item.params.length - 1;
    outputCount += item.params.length - 1;
  }
  if (outputCount > maxNodedSegments) return { ok: false, invalid, checks, gridReferences, broadphasePairVisits, code: 'NODED_SEGMENT_LIMIT_EXCEEDED', count: outputCount, statistics: snapshotStatistics(true) };

  const segments = [];
  let splitPoints = 0;
  for (const item of valid) {
    const { params, line, sourceIndex } = item;
    splitPoints += params.length - 2;
    for (let i = 0; i + 1 < params.length; i++) {
      const interpolate = t => ({ x: line.start.x + (line.end.x - line.start.x) * t, y: line.start.y + (line.end.y - line.start.y) * t });
      segments.push({ sourceIndex, line: { ...line, start: interpolate(params[i]), end: interpolate(params[i + 1]) } });
    }
  }
  return { ok: true, segments, invalid, checks, splitPairs, splitPoints, gridReferences, broadphasePairVisits, statistics: snapshotStatistics(true) };
}

/**
 * Trace bounded planar faces from endpoint-connected normalized LINE primitives.
 * @param {{primitives:Array, diagnostics?:Array}} geometry normalized geometry result
 * @param {{snapTolerance?:number, minArea?:number, maxEdges?:number, maxFaces?:number,
 *   maxSnapEndpointChecks?:number,
 *   nodeIntersections?:boolean, maxIntersectionChecks?:number, maxNodedSegments?:number,
 *   maxGridCellReferences?:number, maxBroadphasePairVisits?:number, curveTolerance?:number,
 *   maxCurveSegments?:number, maxCurveEndpointChecks?:number}} options
 */
export function findClosedRegions(geometry, options = {}) {
  const snapTolerance = options.snapTolerance ?? 0;
  const minArea = options.minArea ?? 0;
  const maxEdges = options.maxEdges ?? 100_000;
  const maxFaces = options.maxFaces ?? 20_000;
  const maxSnapEndpointChecks = options.maxSnapEndpointChecks ?? 2_000_000;
  const nodeIntersectionsEnabled = options.nodeIntersections === true;
  const maxIntersectionChecks = options.maxIntersectionChecks ?? 250_000;
  const maxNodedSegments = options.maxNodedSegments ?? 200_000;
  const maxGridCellReferences = options.maxGridCellReferences ?? 300_000;
  const maxBroadphasePairVisits = options.maxBroadphasePairVisits ?? 1_000_000;
  const curveTolerance = options.curveTolerance;
  const maxCurveSegments = options.maxCurveSegments ?? 20_000;
  const maxCurveEndpointChecks = options.maxCurveEndpointChecks ?? 1_000_000;
  if (!Number.isFinite(snapTolerance) || snapTolerance < 0) throw new RangeError('snapTolerance must be a finite non-negative number');
  if (!Number.isFinite(minArea) || minArea < 0) throw new RangeError('minArea must be a finite non-negative number');
  if (!Number.isSafeInteger(maxSnapEndpointChecks) || maxSnapEndpointChecks < 0) throw new RangeError('maxSnapEndpointChecks must be a non-negative safe integer');
  if (curveTolerance !== undefined && (!Number.isFinite(curveTolerance) || curveTolerance <= 0)) throw new RangeError('curveTolerance must be a finite positive drawing-unit distance');
  if (!Number.isInteger(maxCurveSegments) || maxCurveSegments < 1) throw new RangeError('maxCurveSegments must be a positive integer');
  if (!Number.isInteger(maxCurveEndpointChecks) || maxCurveEndpointChecks < 0) throw new RangeError('maxCurveEndpointChecks must be a non-negative integer');
  if (!Number.isInteger(maxIntersectionChecks) || maxIntersectionChecks < 0) throw new RangeError('maxIntersectionChecks must be a non-negative integer');
  if (!Number.isInteger(maxNodedSegments) || maxNodedSegments < 0) throw new RangeError('maxNodedSegments must be a non-negative integer');
  if (!Number.isInteger(maxGridCellReferences) || maxGridCellReferences < 0) throw new RangeError('maxGridCellReferences must be a non-negative integer');
  if (!Number.isInteger(maxBroadphasePairVisits) || maxBroadphasePairVisits < 0) throw new RangeError('maxBroadphasePairVisits must be a non-negative integer');
  const diagnostics = [];
  const primitives = geometry.primitives ?? [];
  const linePrimitives = primitives.filter(p => p.kind === 'line');
  const arcs = primitives.filter(p => p.kind === 'arc');
  const circles = primitives.filter(p => p.kind === 'circle');
  function abandonTopology(code, count) {
    diagnostics.push({ code, ...(count === undefined ? {} : { count }), message: code === 'SNAP_ENDPOINT_CHECK_LIMIT_EXCEEDED'
      ? `Endpoint snapping was abandoned atomically at maxSnapEndpointChecks=${maxSnapEndpointChecks}; no partial topology is returned.`
      : 'Topology was abandoned atomically because coordinates or derived numeric quantities cannot be processed safely; no partial topology is returned.' });
    return { regions: [], diagnostics, graph: { inputLines: linePrimitives.length, nodes: 0, edges: 0 } };
  }
  let ignoredCurves = circles.length;
  if (curveTolerance !== undefined && arcs.length) {
    const endpointResult = connectedArcIndices(primitives, snapTolerance, maxCurveEndpointChecks);
    if (endpointResult.code) return abandonTopology(endpointResult.code);
    if (!endpointResult.complete) {
      ignoredCurves += arcs.length;
      diagnostics.push({ code: 'CURVE_ENDPOINT_CHECK_LIMIT_EXCEEDED', count: endpointResult.endpointChecks, message: 'Arc endpoint connectivity analysis was abandoned atomically at the configured comparison budget.' });
    }
    const connectedArcs = endpointResult.complete
      ? primitives.filter((primitive, index) => primitive.kind === 'arc' && endpointResult.connected.has(index))
      : [];
    if (endpointResult.complete) ignoredCurves += arcs.length - connectedArcs.length;
    if (endpointResult.complete && arcs.length !== connectedArcs.length) diagnostics.push({ code: 'CURVES_NOT_CONNECTED_TO_BOUNDARY_ENDPOINTS', count: arcs.length - connectedArcs.length, message: 'Arcs whose endpoints do not both meet another line/arc endpoint within snapTolerance were not approximated.' });
    const approximated = [];
    let aborted = false;
    for (const arc of connectedArcs) {
      const lines = approximateArc(arc, curveTolerance, maxCurveSegments - approximated.length);
      if (!lines) { aborted = true; break; }
      if (lines.some(line => !validLine(line))) return abandonTopology('TOPOLOGY_COORDINATE_INVALID');
      approximated.push(...lines);
    }
    if (aborted) {
      ignoredCurves += connectedArcs.length;
      diagnostics.push({ code: 'CURVE_APPROXIMATION_LIMIT_EXCEEDED', count: maxCurveSegments, message: 'Arc approximation was abandoned atomically at the configured segment budget.' });
    } else if (connectedArcs.length) {
      linePrimitives.push(...approximated);
      diagnostics.push({ code: 'CURVES_APPROXIMATED', count: connectedArcs.length, message: `Arcs were approximated within curveTolerance=${curveTolerance} drawing units using ${approximated.length} line segments.` });
    }
  } else {
    ignoredCurves += arcs.length;
  }
  if (ignoredCurves) diagnostics.push({ code: 'CURVED_EDGES_IGNORED', count: ignoredCurves, message: 'Unapproximated arc/circle primitives are not part of the line-only graph.' });
  if (geometry.primitives?.some(p => p.kind === 'line' && p.sourceType === 'INSERT')) {
    diagnostics.push({ code: 'INSERT_GEOMETRY_UNEXPANDED', message: 'Nested INSERT geometry is not included.' });
  }
  if (linePrimitives.length > maxEdges) {
    return { regions: [], diagnostics: [...diagnostics, { code: 'EDGE_LIMIT_EXCEEDED', count: linePrimitives.length, message: `Line count exceeds maxEdges=${maxEdges}.` }], graph: { inputLines: linePrimitives.length, nodes: 0, edges: 0 } };
  }
  // Reject an overflowing span before optional noding can fall back to a graph
  // whose directions/areas would be non-finite, including the exact-hash path.
  const inputGrid = createEndpointGrid(lineEndpoints(linePrimitives), snapTolerance);
  if (inputGrid.code) return abandonTopology(inputGrid.code);

  let lineEntries = linePrimitives.map((line, sourceIndex) => ({ line, sourceIndex }));
  if (nodeIntersectionsEnabled && linePrimitives.length) {
    const noding = splitAtIntersections(linePrimitives, maxIntersectionChecks, maxNodedSegments, maxGridCellReferences, maxBroadphasePairVisits);
    for (const invalid of noding.invalid) diagnostics.push({ code: 'INVALID_LINE_SKIPPED', handle: invalid.line?.handle ?? null });
    if (noding.ok) {
      if (noding.segments.some(entry => !validLine(entry.line))) return abandonTopology('TOPOLOGY_COORDINATE_INVALID');
      lineEntries = noding.segments;
      diagnostics.push({ code: 'INTERSECTION_NODING_APPLIED', count: noding.splitPoints, message: `Bounded 2-D grid completed after ${noding.broadphasePairVisits} pair visits, ${noding.checks} overlapping-box checks, and ${noding.gridReferences} cell references.`, statistics: noding.statistics });
    } else {
      diagnostics.push({ code: noding.code, count: noding.count ?? noding.checks, message: `Intersection noding was abandoned in full after ${noding.broadphasePairVisits ?? 0} pair visits and ${noding.checks} overlapping-box checks; endpoint-only input is used instead.`, statistics: noding.statistics });
      diagnostics.push({ code: 'ENDPOINTS_ONLY_NO_NODING', message: 'Intersection noding limit reached; crossing/overlapping segments were not split.' });
    }
  } else if (linePrimitives.length) {
    diagnostics.push({ code: 'ENDPOINTS_ONLY_NO_NODING', message: 'Crossing/overlapping segments are not split at intersections; only endpoint-connected loops are discoverable.' });
  }

  const snapper = createSnapper(snapTolerance, lineEndpoints(lineEntries.map(entry => entry.line)), maxSnapEndpointChecks);
  if (snapper.failure) return abandonTopology(snapper.failure);
  const edges = new Map();
  for (const { line, sourceIndex } of lineEntries) {
    if (!validLine(line)) {
      if (!nodeIntersectionsEnabled) diagnostics.push({ code: 'INVALID_LINE_SKIPPED', handle: line?.handle ?? null });
      continue;
    }
    const a = snapper.add(line.start), b = snapper.add(line.end);
    if (snapper.failure) return abandonTopology(snapper.failure, snapper.endpointChecks);
    if (a === b) {
      diagnostics.push({ code: 'COLLAPSED_EDGE_SKIPPED', handle: line.handle ?? null });
      continue;
    }
    const key = edgeKey(a, b);
    if (!edges.has(key)) edges.set(key, { a: Math.min(a, b), b: Math.max(a, b), refs: [] });
    edges.get(key).refs.push({ sourceIndex, handle: line.handle ?? null, layer: line.layer ?? '0', sourceType: line.sourceType ?? 'LINE', segmentIndex: line.segmentIndex ?? 0, blockPath: line.blockPath ?? [], insertHandlePath: line.insertHandlePath ?? [], insertArrayPath: line.insertArrayPath ?? [], curveApproximation: line.curveApproximation === true });
  }

  const adjacency = Array.from({ length: snapper.nodes.length }, () => []);
  const halfEdges = [];
  for (const edge of edges.values()) {
    const h = halfEdges.length;
    halfEdges.push({ from: edge.a, to: edge.b, twin: h + 1, visited: false, refs: edge.refs });
    halfEdges.push({ from: edge.b, to: edge.a, twin: h, visited: false, refs: edge.refs });
    adjacency[edge.a].push(h);
    adjacency[edge.b].push(h + 1);
  }
  for (let node = 0; node < adjacency.length; node++) {
    adjacency[node].sort((ha, hb) => {
      const a = snapper.nodes[halfEdges[ha].to], b = snapper.nodes[halfEdges[hb].to], o = snapper.nodes[node];
      const da = Math.atan2(a.y - o.y, a.x - o.x), db = Math.atan2(b.y - o.y, b.x - o.x);
      return da - db || halfEdges[ha].to - halfEdges[hb].to;
    });
  }

  const regions = [];
  for (let seed = 0; seed < halfEdges.length; seed++) {
    if (halfEdges[seed].visited) continue;
    let current = seed;
    const walk = [];
    const local = new Set();
    let closed = false;
    for (let steps = 0; steps <= halfEdges.length; steps++) {
      if (local.has(current)) { closed = current === seed; break; }
      if (halfEdges[current].visited) break;
      local.add(current);
      const h = halfEdges[current];
      walk.push(h.from);
      h.visited = true;
      const outgoing = adjacency[h.to];
      const reverseIndex = outgoing.indexOf(h.twin);
      if (reverseIndex < 0 || outgoing.length === 0) break;
      // Select the clockwise neighbor from the incoming reverse direction; this keeps the face on the left.
      current = outgoing[(reverseIndex - 1 + outgoing.length) % outgoing.length];
    }
    if (!closed || walk.length < 3 || new Set(walk).size !== walk.length) continue;
    const points = walk.map(id => snapper.nodes[id]);
    const signedArea = areaOf(points);
    if (!Number.isFinite(signedArea)) return abandonTopology('TOPOLOGY_NUMERIC_OVERFLOW');
    // Each bounded face is CCW; the unbounded exterior is clockwise.
    if (signedArea <= minArea) continue;
    const perimeter = perimeterOf(points);
    if (!Number.isFinite(perimeter)) return abandonTopology('TOPOLOGY_NUMERIC_OVERFLOW');
    if (regions.length >= maxFaces) {
      diagnostics.push({ code: 'FACE_LIMIT_EXCEEDED', count: regions.length, message: `Region count reached maxFaces=${maxFaces}.` });
      break;
    }
    const refs = new Map();
    for (const hId of local) for (const ref of halfEdges[hId].refs) {
      const k = `${ref.sourceIndex}|${ref.handle ?? ''}|${ref.layer}|${ref.segmentIndex}|${ref.insertHandlePath.join('/')}|${JSON.stringify(ref.insertArrayPath)}`;
      refs.set(k, ref);
    }
    regions.push({
      id: `C-${String(regions.length + 1).padStart(5, '0')}`,
      polygon_xy: [...points.map(p => [p.x, p.y]), [points[0].x, points[0].y]],
      area: signedArea,
      perimeter,
      boundary_entity_refs: [...refs.values()],
      status: 'candidate_not_ground_truth'
    });
  }
  return {
    regions,
    diagnostics,
    graph: { inputLines: linePrimitives.length, nodes: snapper.nodes.length, edges: edges.size, directedEdges: halfEdges.length }
  };
}
