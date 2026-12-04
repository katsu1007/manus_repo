/* Explainable LINE-role classification: dimension annotation vs wall/partition.
 *
 * The hard problem this module targets is a partition wall that carries a
 * numeric length label. A numeric string alone must NOT turn a line into a
 * dimension line. Dimension evidence needs annotation support: extension
 * lines, ticks/arrows, a dimension layer, or a text value that matches the
 * line. Wall evidence wins when the line is a closed-region boundary, has a
 * parallel wall-thickness pair, meets long structural lines at its ends, or
 * touches a door/opening.
 *
 * This is a heuristic review aid, not a trained classifier and not a claim of
 * measured precision. No DOM, Node APIs, GPU, or external dependencies.
 */

const DEFAULTS = Object.freeze({
  unitScale: null,
  textHeightReference: 160,
  maxTextDistance: 600,
  maxTextValueDeviation: 0.03,
  wallThicknessRange: [20, 500],
  minWallLength: 300,
  connectionTolerance: 50,
  openingGapRange: [300, 2000],
  maxAnnotationLineLength: 1200,
  maxTickLength: 300,
  endpointRadius: 300,
  minRegionArea: 1_000_000,
  wallMinScore: 0.55,
  dimensionMinScore: 0.55,
  decisionMargin: 0.1,
  maxCandidatesPerLine: 64,
  wallLayers: [],
  partitionLayers: [],
  dimensionLayers: [],
  wallLayerPattern: /(?:^|[_\-\s])(?:WALL|WALLS|PARTITION|PARTITIONS|壁|間仕切)(?:$|[_\-\s])/i,
  dimensionLayerPattern: /(?:^|[_\-\s])(?:DIM|DIMS|DIMENSION|DIMENSIONS|寸法)(?:$|[_\-\s])/i,
  openingTextPattern: /扉|ドア|開口|窓|入口|出入口|シャッター|建具/i
});

const NUMERIC_TEXT = /^[+-]?\d[\d,]*(?:\.\d+)?\s*(?:mm|cm|m)?$/i;
const EPSILON = 1e-9;

function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
function clamp01(value) { return Math.max(0, Math.min(1, value)); }
function lengthOf(line) { return Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y); }
function midpointOf(line) { return { x: (line.start.x + line.end.x) / 2, y: (line.start.y + line.end.y) / 2 }; }
function unitOf(line) {
  const length = lengthOf(line);
  return length > EPSILON ? { x: (line.end.x - line.start.x) / length, y: (line.end.y - line.start.y) / length } : { x: 0, y: 0 };
}
function angleOf(line) {
  let angle = Math.atan2(line.end.y - line.start.y, line.end.x - line.start.x);
  if (angle < 0) angle += Math.PI;
  if (angle >= Math.PI) angle -= Math.PI;
  return angle;
}
function angleDifference(a, b) {
  const difference = Math.abs(a - b);
  return Math.min(difference, Math.PI - difference);
}
function dot(a, b) { return a.x * b.x + a.y * b.y; }
function pointSegmentDistance(point, start, end) {
  const dx = end.x - start.x, dy = end.y - start.y;
  const denominator = dx * dx + dy * dy;
  if (denominator <= EPSILON) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = clamp01(((point.x - start.x) * dx + (point.y - start.y) * dy) / denominator);
  return Math.hypot(point.x - (start.x + dx * t), point.y - (start.y + dy * t));
}
function pointLineDistance(point, line) {
  return pointSegmentDistance(point, line.start, line.end);
}
function lineBBox(line, padding = 0) {
  return {
    minX: Math.min(line.start.x, line.end.x) - padding,
    minY: Math.min(line.start.y, line.end.y) - padding,
    maxX: Math.max(line.start.x, line.end.x) + padding,
    maxY: Math.max(line.start.y, line.end.y) + padding
  };
}
function bboxOfPoints(points, padding = 0) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
  }
  return { minX: minX - padding, minY: minY - padding, maxX: maxX + padding, maxY: maxY + padding };
}
function bboxCells(bbox, cellSize) {
  const x0 = Math.floor(bbox.minX / cellSize), x1 = Math.floor(bbox.maxX / cellSize);
  const y0 = Math.floor(bbox.minY / cellSize), y1 = Math.floor(bbox.maxY / cellSize);
  return { x0, x1, y0, y1 };
}
function makeGrid(cellSize) {
  const cells = new Map();
  function key(x, y) { return `${x},${y}`; }
  function insert(item, bbox) {
    const { x0, x1, y0, y1 } = bboxCells(bbox, cellSize);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const k = key(x, y);
      const bucket = cells.get(k);
      if (bucket) bucket.push(item); else cells.set(k, [item]);
    }
  }
  function query(bbox, limit = Infinity) {
    const { x0, x1, y0, y1 } = bboxCells(bbox, cellSize);
    const seen = new Set();
    const result = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const bucket = cells.get(key(x, y));
      if (!bucket) continue;
      for (const item of bucket) {
        if (seen.has(item)) continue;
        seen.add(item);
        result.push(item);
        if (result.length >= limit) return result;
      }
    }
    return result;
  }
  return { insert, query };
}

function parseNumericText(text) {
  if (typeof text !== 'string') return null;
  const compact = text.trim().replace(/,/g, '').replace(/\s+/g, '');
  if (!NUMERIC_TEXT.test(compact)) return null;
  const match = compact.match(/^[+-]?(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function medianTextHeight(textItems, fallback) {
  const heights = textItems.map(item => item?.height).filter(value => finite(value) && value > 0).sort((a, b) => a - b);
  return heights.length ? heights[Math.floor(heights.length / 2)] : fallback;
}

function normalizeLayerName(layer) { return String(layer ?? '0').trim(); }

function layerMatches(layer, list, pattern) {
  const name = normalizeLayerName(layer);
  if (list.some(item => normalizeLayerName(item) === name)) return true;
  return pattern.test(name);
}

function resolveOptions(options, textItems) {
  const referenceHeight = finite(options.textHeightReference) && options.textHeightReference > 0
    ? options.textHeightReference : DEFAULTS.textHeightReference;
  const measuredHeight = medianTextHeight(textItems, referenceHeight);
  const autoScale = measuredHeight > 0 ? measuredHeight / referenceHeight : 1;
  const unitScale = finite(options.unitScale) && options.unitScale > 0 ? options.unitScale : Math.max(1e-6, Math.min(1e6, autoScale));
  const length = (value, fallback) => finite(value) ? value : fallback * unitScale;
  const range = (value, fallback) => Array.isArray(value) && value.length === 2 && value.every(finite)
    ? [value[0], value[1]] : [fallback[0] * unitScale, fallback[1] * unitScale];
  return {
    ...DEFAULTS,
    ...options,
    unitScale,
    textHeightReference: referenceHeight,
    maxTextDistance: length(options.maxTextDistance, DEFAULTS.maxTextDistance),
    wallThicknessRange: range(options.wallThicknessRange, DEFAULTS.wallThicknessRange),
    minWallLength: length(options.minWallLength, DEFAULTS.minWallLength),
    structuralLineMinLength: length(options.structuralLineMinLength, DEFAULTS.minWallLength * 2),
    connectionTolerance: length(options.connectionTolerance, DEFAULTS.connectionTolerance),
    openingGapRange: range(options.openingGapRange, DEFAULTS.openingGapRange),
    maxAnnotationLineLength: length(options.maxAnnotationLineLength, DEFAULTS.maxAnnotationLineLength),
    maxTickLength: length(options.maxTickLength, DEFAULTS.maxTickLength),
    endpointRadius: length(options.endpointRadius, DEFAULTS.endpointRadius),
    minRegionArea: finite(options.minRegionArea) ? options.minRegionArea : DEFAULTS.minRegionArea * unitScale * unitScale
  };
}

function collectTextItems(text) {
  const items = [];
  const seen = new Set();
  const source = [...(text?.items ?? []), ...(text?.reconstructedCandidates ?? [])];
  for (const item of source) {
    if (!item || typeof item.text !== 'string' || !item.position || !finite(item.position.x) || !finite(item.position.y)) continue;
    const key = `${item.text}|${Math.round(item.position.x * 1000)}|${Math.round(item.position.y * 1000)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  return items;
}

function collectBoundaryEvidence(topology, lineCount, minRegionArea) {
  const regionCountBySourceIndex = new Uint32Array(lineCount);
  const maxAreaBySourceIndex = new Float64Array(lineCount);
  for (const region of topology?.regions ?? []) {
    const area = finite(region?.area) ? region.area : 0;
    if (area < minRegionArea) continue;
    const seen = new Set();
    for (const ref of region.boundary_entity_refs ?? []) {
      const index = ref?.sourceIndex;
      if (!Number.isInteger(index) || index < 0 || index >= lineCount || seen.has(index)) continue;
      seen.add(index);
      regionCountBySourceIndex[index]++;
      maxAreaBySourceIndex[index] = Math.max(maxAreaBySourceIndex[index], area);
    }
  }
  return { regionCountBySourceIndex, maxAreaBySourceIndex };
}

function overlapRatio(a, b) {
  const u = unitOf(a);
  const a0 = dot(a.start, u), a1 = dot(a.end, u);
  const b0 = dot(b.start, u), b1 = dot(b.end, u);
  const start = Math.max(Math.min(a0, a1), Math.min(b0, b1));
  const end = Math.min(Math.max(a0, a1), Math.max(b0, b1));
  const overlap = Math.max(0, end - start);
  return overlap > 0 ? overlap / Math.min(lengthOf(a), lengthOf(b)) : 0;
}

function findParallelPairEvidence(line, lineGrid, options) {
  const [minGap, maxGap] = options.wallThicknessRange;
  const candidates = lineGrid.query(lineBBox(line, maxGap), options.maxCandidatesPerLine);
  let count = 0, best = 0, bestGap = null;
  for (const candidate of candidates) {
    if (candidate === line) continue;
    const candidateLength = lengthOf(candidate);
    if (candidateLength <= EPSILON) continue;
    const difference = angleDifference(angleOf(line), angleOf(candidate));
    if (difference > 5 * Math.PI / 180) continue;
    const ratio = overlapRatio(line, candidate);
    if (ratio < 0.5) continue;
    const gap = pointLineDistance(midpointOf(candidate), line);
    if (gap < minGap || gap > maxGap) continue;
    const quality = clamp01(ratio * (1 - difference / (5 * Math.PI / 180)) * (1 - Math.abs(gap - (minGap + maxGap) / 2) / Math.max(EPSILON, (maxGap - minGap) / 2)));
    count++;
    if (quality > best) { best = quality; bestGap = gap; }
  }
  return { count, score: best, gap: bestGap };
}

function countStructuralConnections(line, point, longLineGrid, options) {
  const candidates = longLineGrid.query({
    minX: point.x - options.connectionTolerance, minY: point.y - options.connectionTolerance,
    maxX: point.x + options.connectionTolerance, maxY: point.y + options.connectionTolerance
  }, options.maxCandidatesPerLine);
  let count = 0;
  for (const candidate of candidates) {
    if (candidate === line) continue;
    if (lengthOf(candidate) < options.structuralLineMinLength) continue;
    if (pointSegmentDistance(point, candidate.start, candidate.end) <= options.connectionTolerance) count++;
  }
  return count;
}

function hasOpeningContact(line, point, openingGrid, textItems, options) {
  const [minGap, maxGap] = options.openingGapRange;
  for (const text of textItems) {
    if (!options.openingTextPattern.test(text.text)) continue;
    if (Math.hypot(text.position.x - point.x, text.position.y - point.y) <= maxGap) return true;
  }
  const candidates = openingGrid.query({
    minX: point.x - maxGap, minY: point.y - maxGap, maxX: point.x + maxGap, maxY: point.y + maxGap
  }, options.maxCandidatesPerLine);
  for (const candidate of candidates) {
    if (candidate === line) continue;
    if (normalizeLayerName(candidate.layer) !== normalizeLayerName(line.layer)) continue;
    if (angleDifference(angleOf(line), angleOf(candidate)) > 5 * Math.PI / 180) continue;
    if (pointLineDistance(point, candidate) > options.connectionTolerance * 2) continue;
    const gap = Math.min(
      Math.hypot(point.x - candidate.start.x, point.y - candidate.start.y),
      Math.hypot(point.x - candidate.end.x, point.y - candidate.end.y)
    );
    if (gap >= minGap && gap <= maxGap) return true;
  }
  return false;
}

function textEvidenceForLine(line, textGrid, options) {
  const length = lengthOf(line);
  const radius = Math.max(options.maxTextDistance, 4 * options.textHeightReference * options.unitScale);
  const u = unitOf(line);
  const n = { x: -u.y, y: u.x };
  const candidates = textGrid.query(lineBBox(line, radius), 512);
  let nearbyNumericCount = 0, matchingCount = 0, bestScore = 0, onLineScore = 0;
  let bestValue = null, bestMatch = 0;
  for (const text of candidates) {
    const value = parseNumericText(text.text);
    if (value === null) continue;
    const relative = { x: text.position.x - line.start.x, y: text.position.y - line.start.y };
    const along = dot(relative, u);
    const perpendicular = Math.abs(dot(relative, n));
    if (perpendicular > radius) continue;
    if (along < -0.1 * length || along > 1.1 * length) continue;
    nearbyNumericCount++;
    const proximity = clamp01(1 - perpendicular / radius);
    let match = 0;
    const tolerance = Math.max(1, length * options.maxTextValueDeviation);
    if (Math.abs(value - length) <= tolerance) match = 1;
    else {
      const toStart = Math.abs(along), toEnd = Math.abs(length - along);
      if (Math.abs(value - toStart) <= Math.max(1, toStart * options.maxTextValueDeviation)
          || Math.abs(value - toEnd) <= Math.max(1, toEnd * options.maxTextValueDeviation)) match = 0.8;
      else if (value <= length * 1.5) match = 0.15;
    }
    const score = proximity * match;
    if (match >= 0.5 && perpendicular <= 0.3 * (finite(text.height) && text.height > 0 ? text.height : options.textHeightReference * options.unitScale)) {
      onLineScore = Math.max(onLineScore, score);
    }
    if (score > bestScore) { bestScore = score; bestValue = value; bestMatch = match; }
    if (match >= 0.5) matchingCount++;
  }
  return { nearbyNumericCount, matchingCount, score: bestScore, onLineScore, value: bestValue, match: bestMatch };
}

function annotationEvidenceForLine(line, shortLineGrid, options) {
  const endpoints = [line.start, line.end];
  let extensionEnds = 0, tickCount = 0;
  for (const endpoint of endpoints) {
    const candidates = shortLineGrid.query({
      minX: endpoint.x - options.endpointRadius - options.maxAnnotationLineLength,
      minY: endpoint.y - options.endpointRadius - options.maxAnnotationLineLength,
      maxX: endpoint.x + options.endpointRadius + options.maxAnnotationLineLength,
      maxY: endpoint.y + options.endpointRadius + options.maxAnnotationLineLength
    }, options.maxCandidatesPerLine);
    let extension = false;
    for (const candidate of candidates) {
      if (candidate === line) continue;
      const candidateLength = lengthOf(candidate);
      if (candidateLength <= EPSILON || candidateLength > options.maxAnnotationLineLength) continue;
      if (pointSegmentDistance(endpoint, candidate.start, candidate.end) > options.endpointRadius) continue;
      const cosine = Math.abs(dot(unitOf(line), unitOf(candidate)));
      if (cosine <= Math.sin(10 * Math.PI / 180)) extension = true;
      if (candidateLength <= options.maxTickLength && cosine >= 0.5 && cosine <= Math.cos(30 * Math.PI / 180)) tickCount++;
    }
    if (extension) extensionEnds++;
  }
  return { extensionEnds, extensionScore: extensionEnds / 2, tickCount, tickScore: clamp01(tickCount / 2) };
}

function wallEndCapEvidence(line, shortLineGrid, options) {
  const minimumStub = options.maxTickLength * 0.5;
  const maximumStub = options.wallThicknessRange[1];
  let ends = 0;
  for (const endpoint of [line.start, line.end]) {
    const candidates = shortLineGrid.query({
      minX: endpoint.x - options.maxAnnotationLineLength,
      minY: endpoint.y - options.maxAnnotationLineLength,
      maxX: endpoint.x + options.maxAnnotationLineLength,
      maxY: endpoint.y + options.maxAnnotationLineLength
    }, options.maxCandidatesPerLine);
    let found = false;
    for (const candidate of candidates) {
      if (candidate === line) continue;
      if (normalizeLayerName(candidate.layer) !== normalizeLayerName(line.layer)) continue;
      const candidateLength = lengthOf(candidate);
      if (candidateLength < minimumStub || candidateLength > maximumStub) continue;
      if (pointSegmentDistance(endpoint, candidate.start, candidate.end) > options.connectionTolerance * 2) continue;
      const cosine = Math.abs(dot(unitOf(line), unitOf(candidate)));
      if (cosine <= Math.sin(10 * Math.PI / 180)) { found = true; break; }
    }
    if (found) ends++;
  }
  return ends / 2;
}

/**
 * Classify native LINE primitives as wall/partition, dimension annotation, or
 * unresolved. The result is explainable and review-only.
 *
 * @param {{primitives:Array}} geometry
 * @param {{items?:Array, reconstructedCandidates?:Array}} text
 * @param {{regions?:Array}} topology
 * @param {{segments?:Array}} lineStructure
 * @param {object} options
 */
export function classifyLineRoles(geometry, text, topology, lineStructure, options = {}) {
  if (!geometry || !Array.isArray(geometry.primitives)) throw new TypeError('geometry.primitives must be an array');
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('options must be an object');

  const textItems = collectTextItems(text);
  const config = resolveOptions(options, textItems);
  const primitives = geometry.primitives;
  const lines = [];
  const primitiveIndices = [];
  for (let index = 0; index < primitives.length; index++) {
    const line = primitives[index];
    if (line?.kind !== 'line' || !line.start || !line.end) continue;
    if (![line.start.x, line.start.y, line.end.x, line.end.y].every(finite)) continue;
    if (lengthOf(line) <= EPSILON) continue;
    lines.push(line);
    primitiveIndices.push(index);
  }

  const boundary = collectBoundaryEvidence(topology, lines.length, config.minRegionArea);
  const parallelByPrimitive = new Map((lineStructure?.segments ?? []).map(item => [item.primitive_index, item]));

  const textGrid = makeGrid(Math.max(config.maxTextDistance, 1));
  for (const item of textItems) textGrid.insert(item, { minX: item.position.x, minY: item.position.y, maxX: item.position.x, maxY: item.position.y });

  const shortLineGrid = makeGrid(Math.max(config.maxAnnotationLineLength, 1));
  for (const line of lines) {
    if (lengthOf(line) <= config.maxAnnotationLineLength) shortLineGrid.insert(line, lineBBox(line));
  }

  const lineGrid = makeGrid(Math.max(config.wallThicknessRange[1], 1));
  for (const line of lines) lineGrid.insert(line, lineBBox(line, config.wallThicknessRange[1]));

  const longLineGrid = makeGrid(Math.max(config.connectionTolerance * 2, 1));
  for (const line of lines) {
    if (lengthOf(line) >= config.minWallLength) longLineGrid.insert(line, lineBBox(line, config.connectionTolerance));
  }

  const openingGrid = makeGrid(Math.max(config.openingGapRange[1], 1));
  for (const line of lines) openingGrid.insert(line, lineBBox(line, config.openingGapRange[1]));

  const results = [];
  for (let sourceIndex = 0; sourceIndex < lines.length; sourceIndex++) {
    const line = lines[sourceIndex];
    const length = lengthOf(line);
    const layer = normalizeLayerName(line.layer);
    const wallLayer = layerMatches(layer, config.wallLayers, config.wallLayerPattern)
      || layerMatches(layer, config.partitionLayers, config.wallLayerPattern);
    const dimensionLayer = layerMatches(layer, config.dimensionLayers, config.dimensionLayerPattern);
    const layerWallScore = wallLayer ? 1 : 0;
    const layerDimensionScore = dimensionLayer ? 1 : 0;

    const localParallel = findParallelPairEvidence(line, lineGrid, config);
    const structural = parallelByPrimitive.get(primitiveIndices[sourceIndex]);
    const parallelPairCount = Math.max(localParallel.count, structural?.parallel_pair_count ?? 0);
    const parallelPairScore = Math.max(localParallel.score, structural?.parallel_pair_score ?? 0);
    const parallelPairGap = localParallel.gap;

    const closedRegionCount = boundary.regionCountBySourceIndex[sourceIndex] ?? 0;
    const maxRegionArea = boundary.maxAreaBySourceIndex[sourceIndex] ?? 0;
    const boundaryScore = closedRegionCount > 0 ? 1 : 0;

    const startConnections = countStructuralConnections(line, line.start, longLineGrid, config);
    const endConnections = countStructuralConnections(line, line.end, longLineGrid, config);
    const structuralEndpointCount = (startConnections > 0 ? 1 : 0) + (endConnections > 0 ? 1 : 0);
    const structuralScore = structuralEndpointCount / 2;

    const openingContact = hasOpeningContact(line, line.start, openingGrid, textItems, config)
      || hasOpeningContact(line, line.end, openingGrid, textItems, config);
    const textEvidence = textEvidenceForLine(line, textGrid, config);
    const annotation = annotationEvidenceForLine(line, shortLineGrid, config);
    const wallEndCapScore = wallEndCapEvidence(line, shortLineGrid, config);
    const wallLengthLabel = textEvidence.onLineScore >= 0.5 && layerDimensionScore === 0;

    let dimensionScore = 0.45 * textEvidence.score + 0.25 * annotation.extensionScore
      + 0.15 * annotation.tickScore + 0.15 * layerDimensionScore;
    const noAnnotationSupport = annotation.extensionScore < 0.5 && annotation.tickScore < 0.5;
    if (noAnnotationSupport) dimensionScore = Math.min(dimensionScore, 0.45);

    const dimensionExcludedBy = [];
    if (layerWallScore >= 0.5) dimensionExcludedBy.push('WALL_OR_PARTITION_LAYER');
    if (closedRegionCount > 0) dimensionExcludedBy.push('CLOSED_REGION_BOUNDARY');
    if (parallelPairCount > 0 && parallelPairGap !== null) dimensionExcludedBy.push('WALL_THICKNESS_PAIR');
    if (openingContact) dimensionExcludedBy.push('OPENING_OR_DOOR_CONTACT');
    if (structuralScore >= 0.5 && closedRegionCount > 0) dimensionExcludedBy.push('STRUCTURAL_WALL_CONNECTION');
    if (wallEndCapScore >= 0.5 && layerDimensionScore === 0) dimensionExcludedBy.push('PERPENDICULAR_WALL_END_CAPS');
    if (wallLengthLabel) dimensionExcludedBy.push('WALL_LENGTH_LABEL_ON_LINE');
    if (dimensionExcludedBy.length) dimensionScore = Math.min(dimensionScore, 0.3);

    let wallScore = 0.30 * parallelPairScore + 0.25 * boundaryScore + 0.15 * (openingContact ? 1 : 0)
      + 0.10 * layerWallScore + 0.20 * structuralScore + 0.15 * wallEndCapScore;
    if (layerWallScore >= 0.5) wallScore = Math.max(wallScore, 0.55);
    if (closedRegionCount > 0 && structuralScore >= 0.5) wallScore = Math.max(wallScore, 0.65);
    if (closedRegionCount > 0 && parallelPairCount > 0) wallScore = Math.max(wallScore, 0.8);
    if (wallLengthLabel && (structuralScore >= 0.5 || closedRegionCount > 0 || wallEndCapScore >= 0.5)
        && length >= config.minWallLength * 2) wallScore = Math.max(wallScore, 0.55);
    if (wallEndCapScore >= 0.5 && layerDimensionScore === 0 && length >= config.minWallLength * 2
        && (structuralScore >= 0.5 || closedRegionCount > 0 || wallLengthLabel)) wallScore = Math.max(wallScore, 0.6);
    wallScore = clamp01(wallScore);

    const reasonCodes = [];
    if (textEvidence.nearbyNumericCount > 0) reasonCodes.push('NUMERIC_TEXT_NEARBY');
    if (textEvidence.matchingCount > 0) reasonCodes.push('DIMENSION_TEXT_MATCHES_LINE');
    if (noAnnotationSupport && textEvidence.nearbyNumericCount > 0) reasonCodes.push('NO_EXTENSION_OR_TICK_SUPPORT');
    if (layerDimensionScore > 0) reasonCodes.push('DIMENSION_LAYER');
    if (parallelPairCount > 0) reasonCodes.push('PARALLEL_WALL_THICKNESS_PAIR');
    if (closedRegionCount > 0) reasonCodes.push('CLOSED_REGION_BOUNDARY');
    if (structuralScore >= 0.5) reasonCodes.push('STRUCTURAL_ENDPOINT_CONNECTIONS');
    if (wallEndCapScore >= 0.5) reasonCodes.push('PERPENDICULAR_WALL_END_CAPS');
    if (wallLengthLabel) reasonCodes.push('LENGTH_LABEL_ON_WALL_LINE');
    if (openingContact) reasonCodes.push('OPENING_OR_DOOR_CONTACT');
    if (layerWallScore > 0) reasonCodes.push('WALL_OR_PARTITION_LAYER');
    if (dimensionExcludedBy.length) reasonCodes.push('DIMENSION_EXCLUDED_BY_WALL_EVIDENCE');

    let decision = 'unresolved';
    if (wallScore >= config.wallMinScore
        && (wallScore >= dimensionScore + config.decisionMargin || dimensionExcludedBy.length > 0)) decision = 'wall';
    else if (dimensionScore >= config.dimensionMinScore
        && dimensionExcludedBy.length === 0
        && dimensionScore >= wallScore + config.decisionMargin) decision = 'dimension_line';
    if (decision === 'unresolved' && !reasonCodes.length) reasonCodes.push('NO_LINE_ROLE_EVIDENCE');

    results.push({
      primitive_index: primitiveIndices[sourceIndex],
      decision,
      wall_score: Number(wallScore.toFixed(3)),
      dimension_score: Number(dimensionScore.toFixed(3)),
      excluded_by: dimensionExcludedBy,
      reason_codes: reasonCodes,
      features: {
        length: Number(length.toFixed(6)),
        layer,
        layer_wall: layerWallScore > 0,
        layer_dimension: layerDimensionScore > 0,
        nearby_numeric_text_count: textEvidence.nearbyNumericCount,
        matching_dimension_text_count: textEvidence.matchingCount,
        dimension_text_score: Number(textEvidence.score.toFixed(3)),
        length_label_on_line_score: Number(textEvidence.onLineScore.toFixed(3)),
        dimension_text_value: textEvidence.value,
        extension_line_ends: annotation.extensionEnds,
        extension_score: Number(annotation.extensionScore.toFixed(3)),
        tick_count: annotation.tickCount,
        tick_score: Number(annotation.tickScore.toFixed(3)),
        parallel_pair_count: parallelPairCount,
        parallel_pair_score: Number(parallelPairScore.toFixed(3)),
        parallel_pair_gap: parallelPairGap === null ? null : Number(parallelPairGap.toFixed(3)),
        closed_region_count: closedRegionCount,
        max_closed_region_area: Number(maxRegionArea.toFixed(3)),
        structural_endpoint_count: structuralEndpointCount,
        structural_score: Number(structuralScore.toFixed(3)),
        wall_end_cap_score: Number(wallEndCapScore.toFixed(3)),
        opening_contact: openingContact
      }
    });
  }

  const summary = { input_line_count: lines.length, wall: 0, dimension_line: 0, unresolved: 0 };
  for (const item of results) summary[item.decision]++;
  return {
    lines: results,
    summary: { ...summary, method: 'annotation_supported_dimension_vs_wall_heuristic_not_validated' },
    diagnostics: [
      { code: 'LINE_CLASSIFICATION_HEURISTIC_UNCALIBRATED', message: 'Wall/dimension decisions use geometric and text evidence; they are review aids, not measured accuracy.' },
      { code: 'DIMENSION_TEXT_REQUIRES_ANNOTATION_SUPPORT', message: 'A nearby number alone is capped below the dimension decision threshold; extension lines, ticks, a dimension layer, or a matching value are required.' }
    ]
  };
}
