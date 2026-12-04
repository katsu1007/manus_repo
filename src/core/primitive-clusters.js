/* Bounded, review-only connected components of canonical LINE/ARC/CIRCLE geometry.
 * No tessellation, intersection noding, semantic labels, scale inference or snapping.
 * Full circles (including full-turn arcs) have no connection anchors.
 */
const TAU = 2 * Math.PI;
const DEFAULTS = Object.freeze({
  endpointTolerance: 0,
  precisionUlps: 16,
  minPrimitivesPerCandidate: 3,
  maxPrimitivesPerCandidate: 512,
  maxPrimitives: 100_000,
  maxCandidates: 10_000,
  maxEndpointComparisons: 2_000_000
});
const finitePoint = p => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const positiveFinite = n => Number.isFinite(n) && n > 0;
const cleanZero = n => n === 0 ? 0 : n;
const normalizeAngle = angle => {
  const remainder = angle % TAU;
  return remainder < 0 ? remainder + TAU : cleanZero(remainder);
};
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const validBounds = b => Object.values(b).every(Number.isFinite);
function integer(value, name, min) {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError(`${name} must be a safe integer >= ${min}`);
  return value;
}
function normalizedOptions(options) {
  const o = { ...DEFAULTS };
  for (const key of Object.keys(o)) o[key] = options[key] ?? o[key];
  if (!Number.isFinite(o.endpointTolerance) || o.endpointTolerance < 0) {
    throw new RangeError('endpointTolerance must be finite and >= 0 drawing units');
  }
  integer(o.precisionUlps, 'precisionUlps', 0);
  integer(o.minPrimitivesPerCandidate, 'minPrimitivesPerCandidate', 1);
  integer(o.maxPrimitivesPerCandidate, 'maxPrimitivesPerCandidate', o.minPrimitivesPerCandidate);
  integer(o.maxPrimitives, 'maxPrimitives', 1);
  integer(o.maxCandidates, 'maxCandidates', 1);
  integer(o.maxEndpointComparisons, 'maxEndpointComparisons', 0);
  return o;
}
function boundsOfPoints(points) {
  return {
    minX: cleanZero(Math.min(...points.map(p => p.x))),
    minY: cleanZero(Math.min(...points.map(p => p.y))),
    maxX: cleanZero(Math.max(...points.map(p => p.x))),
    maxY: cleanZero(Math.max(...points.map(p => p.y)))
  };
}
function circularBounds(p) {
  return { minX: cleanZero(p.center.x - p.radius), minY: cleanZero(p.center.y - p.radius),
    maxX: cleanZero(p.center.x + p.radius), maxY: cleanZero(p.center.y + p.radius) };
}
function describe(p, primitiveIndex) {
  if (p.kind === 'line') {
    if (!finitePoint(p.start) || !finitePoint(p.end)) return null;
    const chord = distance(p.start, p.end);
    if (!positiveFinite(chord)) return null;
    return { primitive: p, primitiveIndex, endpoints: [p.start, p.end], chord,
      bounds: boundsOfPoints([p.start, p.end]), closed: false };
  }
  if (!finitePoint(p.center) || !positiveFinite(p.radius)) return null;
  const fullBounds = circularBounds(p);
  if (p.kind === 'circle') {
    if (!validBounds(fullBounds)) return null;
    return { primitive: p, primitiveIndex, endpoints: [], chord: null, bounds: fullBounds, closed: true };
  }
  if (!Number.isFinite(p.startAngleRad) || !Number.isFinite(p.sweepRad)
      || !Number.isFinite(p.endAngleRad) || p.sweepRad === 0 || Math.abs(p.sweepRad) > TAU) return null;
  // sweepRad is authoritative; endAngleRad is canonical metadata, not a second sweep.
  if (Math.abs(p.sweepRad) === TAU) {
    if (!validBounds(fullBounds)) return null;
    return { primitive: p, primitiveIndex, endpoints: [], chord: null, bounds: fullBounds, closed: true };
  }
  const start = normalizeAngle(p.startAngleRad);
  const end = start + p.sweepRad;
  const at = angle => ({ x: p.center.x + p.radius * Math.cos(angle), y: p.center.y + p.radius * Math.sin(angle) });
  const endpoints = [at(start), at(end)];
  const chord = p.radius * (2 * Math.abs(Math.sin(p.sweepRad / 2)));
  if (!endpoints.every(finitePoint) || !positiveFinite(chord) || !positiveFinite(distance(...endpoints))) return null;
  const points = [...endpoints];
  // Cardinal extrema are native circle extrema, not tessellated sample bounds.
  const cardinalPoints = [
    { x: p.center.x + p.radius, y: p.center.y },
    { x: p.center.x, y: p.center.y + p.radius },
    { x: p.center.x - p.radius, y: p.center.y },
    { x: p.center.x, y: p.center.y - p.radius }
  ];
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI / 2;
    const travelled = normalizeAngle(p.sweepRad > 0 ? angle - start : start - angle);
    if (travelled <= Math.abs(p.sweepRad)) points.push(cardinalPoints[i]);
  }
  const bounds = boundsOfPoints(points);
  if (!validBounds(bounds)) return null;
  return { primitive: p, primitiveIndex, endpoints, chord, bounds, closed: false };
}
function sourceRef({ primitive: p, primitiveIndex }) {
  return {
    primitiveIndex, handle: p.handle ?? null, sourceType: p.sourceType ?? p.kind.toUpperCase(),
    segmentIndex: p.segmentIndex ?? 0, layer: p.layer ?? '0',
    blockPath: Array.isArray(p.blockPath) ? [...p.blockPath] : [],
    insertHandlePath: Array.isArray(p.insertHandlePath) ? [...p.insertHandlePath] : [],
    insertArrayPath: Array.isArray(p.insertArrayPath) ? p.insertArrayPath.map(cell => ({ ...cell })) : []
  };
}

/**
 * Group native primitives by endpoint proximity only. By default the sole nonzero
 * tolerance is bounded floating-point roundoff repair; precisionUlps: 0 disables it.
 * All limits and unsafe spatial cells fail closed: incomplete, with no candidates.
 * complete describes the bounded supported-geometry scan, never semantic completeness.
 */
export function findPrimitiveClusterCandidates(geometry, options = {}) {
  const o = normalizedOptions(options);
  const input = geometry?.primitives ?? [];
  const inheritedCount = Array.isArray(geometry?.diagnostics) ? geometry.diagnostics.length : 0;
  const stats = {
    inputPrimitiveCount: Array.isArray(input) ? input.length : 0,
    processedPrimitiveCount: 0, supportedPrimitiveCount: 0, validPrimitiveCount: 0,
    invalidPrimitiveCount: 0, ignoredPrimitiveCount: 0, inheritedGeometryDiagnosticCount: inheritedCount,
    endpointComparisonCount: 0, componentCount: 0, smallComponentCount: 0,
    oversizedComponentCount: 0, oversizedPrimitiveCount: 0, candidateCount: 0
  };
  const diagnostics = [];
  const notes = ['Geometric candidates for review only; complete does not imply semantic or full-drawing completeness. Unsupported/malformed primitives are not reconstructed.'];
  if (inheritedCount) {
    diagnostics.push({ code: 'PRIMITIVE_CLUSTER_INHERITED_GEOMETRY_DIAGNOSTICS', count: inheritedCount,
      message: 'Upstream geometry diagnostics remain unresolved; candidates may use incomplete or uncertain geometry.' });
    notes.push('Inherited geometry diagnostics require review; extraction does not resolve coordinate, transform or expansion warnings.');
  }
  let numericTolerance = 0, effectiveTolerance = o.endpointTolerance, gridCellSize = 0;
  const finish = (status, candidates, diagnostic) => {
    if (diagnostic) diagnostics.push(diagnostic);
    return { status, candidates, stats: { ...stats, candidateCount: candidates.length }, diagnostics,
      notes, options: o, numericTolerance, effectiveTolerance, gridCellSize,
      toleranceSource: o.endpointTolerance > 0 ? 'explicit_drawing_units' : numericTolerance > 0 ? 'numeric_roundoff_only' : 'exact',
      semanticStatus: 'geometry_clusters_review_only_not_ground_truth' };
  };
  if (!Array.isArray(input)) return finish('incomplete', [], { code: 'PRIMITIVE_CLUSTER_INVALID_INPUT', message: 'geometry.primitives must be an array.' });
  // Cap the raw input, including unsupported records, before scanning/allocating it.
  if (input.length > o.maxPrimitives) return finish('incomplete', [], {
    code: 'PRIMITIVE_CLUSTER_INPUT_LIMIT_EXCEEDED', omittedPrimitiveCount: input.length,
    message: 'Raw primitive input exceeds maxPrimitives; no scan was performed.'
  });
  const entries = [];
  let minChord = Infinity, maxAbs = 1;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let primitiveIndex = 0; primitiveIndex < input.length; primitiveIndex++) {
    const p = input[primitiveIndex];
    stats.processedPrimitiveCount++;
    if (!p || !['line', 'arc', 'circle'].includes(p.kind)) { stats.ignoredPrimitiveCount++; continue; }
    stats.supportedPrimitiveCount++;
    const entry = describe(p, primitiveIndex);
    if (!entry) { stats.invalidPrimitiveCount++; continue; }
    entries.push(entry);
    const b = entry.bounds;
    minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
    maxAbs = Math.max(maxAbs, Math.abs(b.minX), Math.abs(b.maxX), Math.abs(b.minY), Math.abs(b.maxY));
    if (p.center) maxAbs = Math.max(maxAbs, Math.abs(p.center.x), Math.abs(p.center.y));
    if (entry.chord !== null) minChord = Math.min(minChord, entry.chord);
  }
  stats.validPrimitiveCount = entries.length;
  if (stats.ignoredPrimitiveCount) diagnostics.push({ code: 'PRIMITIVE_CLUSTER_UNSUPPORTED_PRIMITIVES_IGNORED', count: stats.ignoredPrimitiveCount, message: 'Only canonical line, arc and circle primitives are supported.' });
  if (stats.invalidPrimitiveCount) diagnostics.push({ code: 'PRIMITIVE_CLUSTER_INVALID_PRIMITIVES_IGNORED', count: stats.invalidPrimitiveCount, message: 'Malformed, degenerate or nonrepresentable primitives were skipped.' });
  // Extent contributes when representable. Overflowing global extents are rejected
  // by the safe-cell check if proximity search is needed; exact hashing needs no grid.
  for (const extent of [maxX - minX, maxY - minY]) if (Number.isFinite(extent)) maxAbs = Math.max(maxAbs, extent);
  if (o.precisionUlps > 0 && Number.isFinite(minChord)) {
    numericTolerance = Math.min(o.precisionUlps * Number.EPSILON * maxAbs, minChord * 1e-8);
  }
  effectiveTolerance = Math.max(o.endpointTolerance, numericTolerance);
  const parent = new Int32Array(entries.length);
  const sizes = new Uint32Array(entries.length).fill(1);
  const matched = new Uint8Array(entries.length * 2);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = i => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    while (parent[i] !== i) { const next = parent[i]; parent[i] = root; i = next; }
    return root;
  };
  const join = (a, b) => {
    let ra = find(a), rb = find(b);
    if (ra === rb) return true;
    if (sizes[ra] < sizes[rb]) [ra, rb] = [rb, ra];
    if (sizes[ra] + sizes[rb] > o.maxPrimitivesPerCandidate) {
      stats.oversizedPrimitiveCount = sizes[ra] + sizes[rb];
      return false;
    }
    parent[rb] = ra; sizes[ra] += sizes[rb];
    return true;
  };
  const budgetFailure = code => finish('incomplete', [], {
    code, omittedPrimitiveCount: entries.length, message: 'No partial candidates are returned after a resource/safety limit.'
  });
  const compare = (i, end, other, p) => {
    if (other.i === i) return null;
    if (stats.endpointComparisonCount >= o.maxEndpointComparisons) return 'PRIMITIVE_CLUSTER_COMPARISON_BUDGET_EXCEEDED';
    stats.endpointComparisonCount++;
    if (distance(p, other.point) <= effectiveTolerance) {
      if (!join(i, other.i)) {
        stats.oversizedComponentCount++;
        return 'PRIMITIVE_CLUSTER_COMPONENT_LIMIT_EXCEEDED';
      }
      matched[i * 2 + end] = 1; matched[other.i * 2 + other.end] = 1;
    }
    return null;
  };
  if (effectiveTolerance === 0) {
    const firstAt = new Map();
    for (let i = 0; i < entries.length; i++) for (let end = 0; end < entries[i].endpoints.length; end++) {
      const p = entries[i].endpoints[end];
      const key = `${cleanZero(p.x)},${cleanZero(p.y)}`;
      const other = firstAt.get(key);
      if (other) {
        const failure = compare(i, end, other, p);
        if (failure) return budgetFailure(failure);
      } else firstAt.set(key, { i, end, point: p });
    }
  } else {
    const grid = new Map();
    gridCellSize = effectiveTolerance;
    if (o.endpointTolerance === 0 && numericTolerance > 0) {
      const extent = Math.max(maxX-minX,maxY-minY);
      if (Number.isFinite(extent)) gridCellSize = Math.max(gridCellSize,extent / 2 ** 48);
      if (gridCellSize > effectiveTolerance) notes.push('Spatial index cells were widened for numerical safety; endpoint distance tolerance was not widened.');
    }
    // Shift to an endpoint origin, not world zero. Use fixed offset loops, never
    // coordinate increments (which can stop progressing beyond safe integers).
    const origin = entries.find(entry => entry.endpoints.length)?.endpoints[0];
    const cell = p => [Math.floor((p.x - origin.x) / gridCellSize), Math.floor((p.y - origin.y) / gridCellSize)];
    const safeCell = xy => xy.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 2 ** 50);
    // Preflight all cells so unsafe quotients never enter neighbor traversal.
    for (const entry of entries) for (const p of entry.endpoints) {
      if (!safeCell(cell(p))) return budgetFailure('PRIMITIVE_CLUSTER_UNSAFE_GRID_COORDINATES');
    }
    for (let i = 0; i < entries.length; i++) for (let end = 0; end < entries[i].endpoints.length; end++) {
      const p = entries[i].endpoints[end], [gx, gy] = cell(p);
      // Two-cell halo covers division/subtraction roundoff at the safe-cell limit.
      for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
        for (const other of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
          const failure = compare(i, end, other, p);
          if (failure) return budgetFailure(failure);
        }
      }
      const key = `${gx},${gy}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push({ i, end, point: p });
    }
  }
  const groups = new Map();
  for (let i = 0; i < entries.length; i++) {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(i);
  }
  stats.componentCount = groups.size;
  const candidates = [];
  for (const indices of groups.values()) {
    if (indices.length < o.minPrimitivesPerCandidate && !(indices.length === 1 && entries[indices[0]].closed)) {
      stats.smallComponentCount++; continue;
    }
    if (candidates.length >= o.maxCandidates) return budgetFailure('PRIMITIVE_CLUSTER_CANDIDATE_LIMIT_EXCEEDED');
    const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    let lineCount = 0, arcCount = 0, circleCount = 0, endpointCount = 0, matchedCount = 0;
    const sourceRefs = [];
    for (const i of indices) {
      const entry = entries[i], b = entry.bounds;
      bounds.minX = Math.min(bounds.minX, b.minX); bounds.minY = Math.min(bounds.minY, b.minY);
      bounds.maxX = Math.max(bounds.maxX, b.maxX); bounds.maxY = Math.max(bounds.maxY, b.maxY);
      if (entry.primitive.kind === 'line') lineCount++;
      else if (entry.primitive.kind === 'arc') arcCount++;
      else circleCount++;
      endpointCount += entry.endpoints.length;
      for (let end = 0; end < entry.endpoints.length; end++) matchedCount += matched[i * 2 + end];
      sourceRefs.push(sourceRef(entry));
    }
    candidates.push({ id: '', status: 'candidate_not_ground_truth', bounds, lineCount, arcCount, circleCount,
      primitiveCount: indices.length, endpointMatchRatio: endpointCount ? matchedCount / endpointCount : null, sourceRefs });
  }
  candidates.sort((a, b) => a.bounds.minX - b.bounds.minX || a.bounds.minY - b.bounds.minY
    || a.primitiveCount - b.primitiveCount || a.sourceRefs[0].primitiveIndex - b.sourceRefs[0].primitiveIndex);
  candidates.forEach((candidate, index) => { candidate.id = `PC-${String(index + 1).padStart(5, '0')}`; });
  return finish('complete', candidates);
}
