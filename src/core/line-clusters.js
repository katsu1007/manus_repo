/* Bounded review-only grouping of connected line primitives.
 * This module groups source geometry; it does not infer furniture, fixtures, or rooms.
 * Tolerances are drawing-coordinate units and are never interpreted as millimetres.
 */
const DEFAULTS = Object.freeze({
  endpointTolerance: 0,
  minEdgesPerCandidate: 3,
  maxEdgesPerCandidate: 256,
  maxInputEdges: 100_000,
  maxCandidates: 10_000,
  maxEndpointComparisons: 2_000_000
});
const finitePoint = p => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const distanceSquared = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
function safeInt(value, name, min) {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError(`${name} must be a safe integer >= ${min}`);
  return value;
}
function result(status, candidates, stats, diagnostics, options) {
  return { status, candidates, stats, diagnostics, options, semanticStatus: 'geometry_clusters_review_only_not_ground_truth' };
}

/**
 * Form connected components from line endpoints using a bounded grid search.
 * By default only exactly coincident endpoints connect; callers may supply an
 * explicit tolerance in drawing units. Crossings without endpoints do not join.
 */
export function findLineClusterCandidates(geometry, options = {}) {
  const endpointTolerance = options.endpointTolerance ?? DEFAULTS.endpointTolerance;
  if (!Number.isFinite(endpointTolerance) || endpointTolerance < 0) throw new RangeError('endpointTolerance must be finite and >= 0 drawing units');
  const minEdgesPerCandidate = safeInt(options.minEdgesPerCandidate ?? DEFAULTS.minEdgesPerCandidate, 'minEdgesPerCandidate', 1);
  const maxEdgesPerCandidate = safeInt(options.maxEdgesPerCandidate ?? DEFAULTS.maxEdgesPerCandidate, 'maxEdgesPerCandidate', minEdgesPerCandidate);
  const maxInputEdges = safeInt(options.maxInputEdges ?? DEFAULTS.maxInputEdges, 'maxInputEdges', 1);
  const maxCandidates = safeInt(options.maxCandidates ?? DEFAULTS.maxCandidates, 'maxCandidates', 1);
  const maxEndpointComparisons = safeInt(options.maxEndpointComparisons ?? DEFAULTS.maxEndpointComparisons, 'maxEndpointComparisons', 1);
  const input = geometry?.primitives ?? [];
  const lines = input.map((primitive, primitiveIndex) => ({ primitive, primitiveIndex }))
    .filter(entry => entry.primitive?.kind === 'line');
  const isValidLine = ({ primitive }) => finitePoint(primitive.start) && finitePoint(primitive.end)
    && (primitive.start.x !== primitive.end.x || primitive.start.y !== primitive.end.y)
    && Number.isFinite(Math.hypot(primitive.end.x - primitive.start.x, primitive.end.y - primitive.start.y));
  const invalidLineCount = lines.filter(entry => !isValidLine(entry)).length;
  const validLines = lines.filter(isValidLine);
  const effectiveOptions = { endpointTolerance, minEdgesPerCandidate, maxEdgesPerCandidate, maxInputEdges, maxCandidates, maxEndpointComparisons };
  const baseStats = { inputLineCount: lines.length, validLineCount: validLines.length, invalidLineCount, endpointComparisonCount: 0, componentCount: 0, smallComponentCount: 0, oversizedComponentCount: 0, candidateCount: 0 };
  if (validLines.length > maxInputEdges) {
    return result('incomplete', [], baseStats, [{ code: 'LINE_CLUSTER_INPUT_LIMIT_EXCEEDED', omittedLineCount: validLines.length - maxInputEdges }], effectiveOptions);
  }

  const parent = new Int32Array(validLines.length);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = i => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    while (parent[i] !== i) { const next = parent[i]; parent[i] = root; i = next; }
    return root;
  };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };
  const matchedEndpointIds = new Set();
  let comparisons = 0;
  const failBudget = () => result('incomplete', [], { ...baseStats, endpointComparisonCount: comparisons }, [
    { code: 'LINE_CLUSTER_COMPARISON_BUDGET_EXCEEDED', omittedLineCount: validLines.length }
  ], effectiveOptions);

  if (endpointTolerance === 0) {
    const firstAt = new Map();
    for (let i = 0; i < validLines.length; i++) {
      for (let end = 0; end < 2; end++) {
        const line = validLines[i].primitive;
        const p = end === 0 ? line.start : line.end;
        const x = p.x === 0 ? 0 : p.x, y = p.y === 0 ? 0 : p.y;
        const key = `${x},${y}`;
        const existing = firstAt.get(key);
        if (existing !== undefined && existing.lineIndex !== i) {
          comparisons++;
          if (comparisons > maxEndpointComparisons) return failBudget();
          union(i, existing.lineIndex);
          matchedEndpointIds.add(existing.lineIndex * 2 + existing.end);
          matchedEndpointIds.add(i * 2 + end);
        } else if (existing === undefined) firstAt.set(key, { lineIndex: i, end });
      }
    }
  } else {
    const grid = new Map();
    const cellKey = (x, y) => `${x},${y}`;
    const origin = validLines[0]?.primitive.start ?? {x:0,y:0};
    for (let i = 0; i < validLines.length; i++) {
      for (let end = 0; end < 2; end++) {
        const line = validLines[i].primitive;
        const p = end === 0 ? line.start : line.end;
        const gx = Math.floor((p.x-origin.x) / endpointTolerance), gy = Math.floor((p.y-origin.y) / endpointTolerance);
        if (![gx,gy].every(n=>Number.isSafeInteger(n) && Math.abs(n)<Number.MAX_SAFE_INTEGER-1)) {
          return result('incomplete', [], { ...baseStats, endpointComparisonCount: comparisons }, [
            {code:'LINE_CLUSTER_GRID_PRECISION_UNSAFE',omittedLineCount:validLines.length}
          ], effectiveOptions);
        }
        for (const dx of [-1,0,1]) for (const dy of [-1,0,1]) {
          const x=gx+dx, y=gy+dy;
          for (const other of grid.get(cellKey(x, y)) ?? []) {
            if (other.lineIndex === i) continue;
            comparisons++;
            if (comparisons > maxEndpointComparisons) return failBudget();
            if (Math.hypot(p.x-other.point.x,p.y-other.point.y) <= endpointTolerance) {
              union(i, other.lineIndex);
              matchedEndpointIds.add(other.lineIndex * 2 + other.end);
              matchedEndpointIds.add(i * 2 + end);
            }
          }
        }
        const key = cellKey(gx, gy);
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push({ lineIndex: i, end, point: p });
      }
    }
  }

  const groups = new Map();
  for (let i = 0; i < validLines.length; i++) {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(i);
  }
  const candidates = [];
  let smallComponentCount = 0, oversizedComponentCount = 0;
  const sortedGroups = [...groups.values()].sort((a, b) => a[0] - b[0]);
  for (const indices of sortedGroups) {
    if (indices.length < minEdgesPerCandidate) { smallComponentCount++; continue; }
    if (indices.length > maxEdgesPerCandidate) { oversizedComponentCount++; continue; }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, paired = 0, totalLineLength = 0;
    let minLineLength = Infinity, maxLineLength = 0;
    const sourceRefs = [];
    const layerNames = new Set();
    for (const i of indices) {
      const { primitive: p, primitiveIndex } = validLines[i];
      minX = Math.min(minX, p.start.x, p.end.x); minY = Math.min(minY, p.start.y, p.end.y);
      maxX = Math.max(maxX, p.start.x, p.end.x); maxY = Math.max(maxY, p.start.y, p.end.y);
      const lineLength = Math.hypot(p.end.x - p.start.x, p.end.y - p.start.y);
      totalLineLength += lineLength;
      minLineLength = Math.min(minLineLength, lineLength);
      maxLineLength = Math.max(maxLineLength, lineLength);
      layerNames.add(p.layer ?? '0');
      if (matchedEndpointIds.has(i * 2)) paired++;
      if (matchedEndpointIds.has(i * 2 + 1)) paired++;
      sourceRefs.push({ primitiveIndex, sourceType: p.sourceType ?? 'LINE', handle: p.handle ?? null, layer: p.layer ?? '0', segmentIndex: p.segmentIndex ?? 0,
        blockPath:p.blockPath??[],insertHandlePath:p.insertHandlePath??[],insertArrayPath:p.insertArrayPath??[] });
    }
    const bboxWidth = maxX - minX, bboxHeight = maxY - minY;
    const bboxDiagonal = Math.hypot(bboxWidth, bboxHeight);
    const smallerExtent = Math.min(bboxWidth, bboxHeight), largerExtent = Math.max(bboxWidth, bboxHeight);
    if (![bboxWidth,bboxHeight,bboxDiagonal,totalLineLength].every(Number.isFinite)) {
      return result('incomplete', [], { ...baseStats, endpointComparisonCount: comparisons, componentCount:groups.size }, [
        {code:'LINE_CLUSTER_FEATURE_OVERFLOW',omittedLineCount:validLines.length}
      ], effectiveOptions);
    }
    candidates.push({
      id: `LC-${String(candidates.length + 1).padStart(5, '0')}`,
      status: 'candidate_not_ground_truth',
      bounds: { minX, minY, maxX, maxY },
      lineCount: indices.length,
      endpointMatchRatio: paired / (indices.length * 2),
      geometryFeatures: {
        bboxWidth,
        bboxHeight,
        bboxAspectRatio: smallerExtent > 0 ? largerExtent / smallerExtent : null,
        bboxDiagonal,
        totalLineLength,
        normalizedTotalLineLength: bboxDiagonal > 0 ? totalLineLength / bboxDiagonal : null,
        minLineLength,
        maxLineLength,
        uniqueLayerCount: layerNames.size,
        featureStatus: 'descriptive_only_unvalidated_not_semantic'
      },
      sourceRefs
    });
    if (candidates.length > maxCandidates) {
      return result('incomplete', [], { ...baseStats, endpointComparisonCount: comparisons, componentCount: groups.size, smallComponentCount, oversizedComponentCount }, [
        { code: 'LINE_CLUSTER_CANDIDATE_LIMIT_EXCEEDED', omittedCandidateCount: candidates.length - maxCandidates }
      ], effectiveOptions);
    }
  }
  candidates.sort((a, b) => a.bounds.minX - b.bounds.minX || a.bounds.minY - b.bounds.minY || a.lineCount - b.lineCount);
  candidates.forEach((candidate, index) => { candidate.id = `LC-${String(index + 1).padStart(5, '0')}`; });
  return result('complete', candidates, {
    ...baseStats, endpointComparisonCount: comparisons, componentCount: groups.size,
    smallComponentCount, oversizedComponentCount, candidateCount: candidates.length
  }, [], effectiveOptions);
}
