/* Bounded geometric evidence for parallel, nearby, overlapping line pairs.
 * A pair is only a wall-like clue; it is not a wall label.
 */
const PI = Math.PI;
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function vector(line) { return { x: line.end.x - line.start.x, y: line.end.y - line.start.y }; }
function length(v) { return Math.hypot(v.x, v.y); }
function dot(a, b) { return a.x * b.x + a.y * b.y; }
function cross(a, b) { return a.x * b.y - a.y * b.x; }
function midpoint(line) { return { x: (line.start.x + line.end.x) / 2, y: (line.start.y + line.end.y) / 2 }; }
function angleFor(line) {
  const d = vector(line);
  let angle = Math.atan2(d.y, d.x);
  if (angle < 0) angle += PI;
  if (angle >= PI) angle -= PI;
  return angle;
}
function project(entry, theta) {
  const u = { x: Math.cos(theta), y: Math.sin(theta) };
  const n = { x: -u.y, y: u.x };
  const a = dot(entry.line.start, u), b = dot(entry.line.end, u);
  return { ...entry, rho: dot(entry.mid, n), t0: Math.min(a, b), t1: Math.max(a, b) };
}
function lowerBound(items, rho) {
  let low = 0, high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (items[middle].rho < rho) low = middle + 1;
    else high = middle;
  }
  return low;
}

function comparePair(a, b, config, pairsByIndex) {
  if (a.index === b.index) return false;
  const diff = Math.abs(a.angle - b.angle);
  const parallelDifference = Math.min(diff, PI - diff);
  if (parallelDifference > config.maxAngleRad) return false;
  const u = { x: (a.line.end.x - a.line.start.x) / a.length, y: (a.line.end.y - a.line.start.y) / a.length };
  const a0 = dot(a.line.start, u), a1 = dot(a.line.end, u);
  const b0 = dot(b.line.start, u), b1 = dot(b.line.end, u);
  const start = Math.max(Math.min(a0, a1), Math.min(b0, b1));
  const end = Math.min(Math.max(a0, a1), Math.max(b0, b1));
  const overlap = Math.max(0, end - start);
  const overlapRatio = overlap / Math.min(a.length, b.length);
  if (overlapRatio < config.minOverlapRatio || overlap <= 0) return false;

  const t = (start + end) / 2;
  const uB = { x: (b.line.end.x - b.line.start.x) / b.length, y: (b.line.end.y - b.line.start.y) / b.length };
  const projectionAtStart = dot(b.line.start, u);
  const denominator = dot(uB, u);
  if (Math.abs(denominator) < 1e-9) return false;
  const parameter = (t - projectionAtStart) / (b.length * denominator);
  if (parameter < -1e-9 || parameter > 1 + 1e-9) return false;
  const pointB = { x: b.line.start.x + (b.line.end.x - b.line.start.x) * parameter, y: b.line.start.y + (b.line.end.y - b.line.start.y) * parameter };
  const pointA = { x: a.line.start.x + u.x * (t - a0), y: a.line.start.y + u.y * (t - a0) };
  const gap = Math.abs(cross(u, { x: pointB.x - pointA.x, y: pointB.y - pointA.y }));
  if (gap <= config.minGap || gap > config.maxGap) return false;

  const angleQuality = 1 - parallelDifference / config.maxAngleRad;
  const gapQuality = 1 - gap / config.maxGap;
  const quality = clamp(overlapRatio * angleQuality * gapQuality, 0, 1);
  pairsByIndex[a.index].count++;
  pairsByIndex[b.index].count++;
  pairsByIndex[a.index].score = Math.max(pairsByIndex[a.index].score, quality);
  pairsByIndex[b.index].score = Math.max(pairsByIndex[b.index].score, quality);
  return true;
}

/**
 * Find bounded evidence for distinct nearby parallel segments with substantial overlap.
 * Results are deliberately weak evidence and never assign a wall class.
 */
export function analyzeParallelLineStructure(geometry, options = {}) {
  const maxPairChecks = options.maxPairChecks ?? 500_000;
  const maxNeighborsPerLine = options.maxNeighborsPerLine ?? 4;
  const maxPairGapRatio = options.maxPairGapRatio ?? 0.01;
  const maxAngleDegrees = options.maxAngleDegrees ?? 4;
  const minOverlapRatio = options.minOverlapRatio ?? 0.6;
  for (const [name, value] of [['maxPairChecks', maxPairChecks]]) {
    if (!Number.isInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative integer`);
  }
  if (!Number.isInteger(maxNeighborsPerLine) || maxNeighborsPerLine < 1 || maxNeighborsPerLine > 64) throw new RangeError('maxNeighborsPerLine must be an integer from 1 to 64');
  for (const [name, value] of [['maxPairGapRatio', maxPairGapRatio], ['minOverlapRatio', minOverlapRatio]]) {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(`${name} must be between 0 and 1`);
  }
  if (!Number.isFinite(maxAngleDegrees) || maxAngleDegrees <= 0 || maxAngleDegrees >= 45) throw new RangeError('maxAngleDegrees must be between 0 and 45');

  const primitives = geometry?.primitives ?? [];
  const lines = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let primitiveIndex = 0; primitiveIndex < primitives.length; primitiveIndex++) {
    const line = primitives[primitiveIndex];
    if (line?.kind !== 'line' || !line.start || !line.end
        || ![line.start.x, line.start.y, line.end.x, line.end.y].every(Number.isFinite)) continue;
    const d = vector(line), lineLength = length(d);
    if (!(lineLength > 0)) continue;
    minX = Math.min(minX, line.start.x, line.end.x); maxX = Math.max(maxX, line.start.x, line.end.x);
    minY = Math.min(minY, line.start.y, line.end.y); maxY = Math.max(maxY, line.start.y, line.end.y);
    lines.push({ index: lines.length, primitiveIndex, line, d, length: lineLength, angle: angleFor(line), mid: midpoint(line) });
  }
  const pairsByIndex = lines.map(() => ({ count: 0, score: 0 }));
  const diagonal = Number.isFinite(minX) ? Math.hypot(maxX - minX, maxY - minY) : 0;
  const maxGap = diagonal * maxPairGapRatio;
  const config = { maxAngleRad: maxAngleDegrees * PI / 180, minOverlapRatio, maxGap, minGap: Math.max(diagonal * 1e-8, 1e-12) };
  const binCount = Math.max(4, Math.ceil(PI / config.maxAngleRad));
  const binWidth = PI / binCount;
  const bins = Array.from({ length: binCount }, () => []);
  for (const entry of lines) bins[Math.min(binCount - 1, Math.floor(entry.angle / binWidth))].push(entry);
  const maxLengthByBin = bins.map(bin => bin.reduce((max, entry) => Math.max(max, entry.length), 0));

  let pairVisits = 0, validPairCount = 0, aborted = false;
  function visit(a, b) {
    if (pairVisits >= maxPairChecks) { aborted = true; return false; }
    pairVisits++;
    if (comparePair(a, b, config, pairsByIndex)) validPairCount++;
    return true;
  }
  if (maxGap > 0) {
    for (let bin = 0; bin < binCount && !aborted; bin++) {
      const theta = (bin + 0.5) * binWidth;
      const same = bins[bin].map(entry => project(entry, theta)).sort((a, b) => a.rho - b.rho || a.index - b.index);
      for (let i = 0; i < same.length && !aborted; i++) {
        const a = same[i];
        const searchWindow = maxGap + 0.5 * (a.length + maxLengthByBin[bin]) * Math.sin(binWidth * 0.5);
        let considered = 0;
        for (let j = i + 1; j < same.length && same[j].rho - a.rho <= searchWindow && considered < maxNeighborsPerLine; j++) {
          considered++;
          if (!visit(a, same[j])) break;
        }
      }
      if (aborted) break;

      const nextBin = (bin + 1) % binCount;
      const adjacent = bins[nextBin].map(entry => project(entry, theta)).sort((a, b) => a.rho - b.rho || a.index - b.index);
      for (const a of same) {
        const adjacentAngleBound = Math.min(PI * 0.5, binWidth * 1.5);
        const searchWindow = maxGap + 0.5 * (a.length + maxLengthByBin[nextBin]) * Math.sin(adjacentAngleBound);
        let left = lowerBound(adjacent, a.rho) - 1;
        let right = left + 1;
        let considered = 0;
        while (considered < maxNeighborsPerLine && (left >= 0 || right < adjacent.length)) {
          const leftDistance = left >= 0 ? Math.abs(adjacent[left].rho - a.rho) : Infinity;
          const rightDistance = right < adjacent.length ? Math.abs(adjacent[right].rho - a.rho) : Infinity;
          const distance = Math.min(leftDistance, rightDistance);
          if (distance > searchWindow) break;
          const candidate = leftDistance <= rightDistance ? adjacent[left--] : adjacent[right++];
          considered++;
          if (!visit(a, candidate)) break;
        }
        if (aborted) break;
      }
    }
  }
  if (aborted) for (const pair of pairsByIndex) { pair.count = 0; pair.score = 0; }

  const segments = lines.map((entry, i) => ({
    primitive_index: entry.primitiveIndex,
    parallel_pair_count: pairsByIndex[i].count,
    parallel_pair_score: Number(pairsByIndex[i].score.toFixed(3))
  }));
  const pairedLineCount = pairsByIndex.filter(pair => pair.count > 0).length;
  const diagnostics = [
    { code: 'PARALLEL_PAIR_EVIDENCE_UNCALIBRATED', message: 'Nearby parallel pairs are structural clues only; they do not identify walls without independent validation.' },
    { code: 'PARALLEL_SEARCH_NEIGHBOR_LIMITED', message: `Search considers at most ${maxNeighborsPerLine} nearest candidates per line within each orientation bucket; it is not exhaustive over all line pairs.` }
  ];
  if (aborted) diagnostics.push({ code: 'PARALLEL_PAIR_CHECK_LIMIT_EXCEEDED', message: `Parallel-pair search was abandoned atomically at maxPairChecks=${maxPairChecks}; partial pair evidence was discarded.` });
  return {
    segments,
    summary: { input_line_count: lines.length, paired_line_count: pairedLineCount, pair_count: aborted ? 0 : validPairCount, pair_checks: pairVisits, traversal_complete: !aborted, candidate_search_exhaustive: false, max_neighbors_per_line: maxNeighborsPerLine, method: 'bounded_nearest_parallel_neighbor_evidence_not_validated' },
    diagnostics
  };
}
