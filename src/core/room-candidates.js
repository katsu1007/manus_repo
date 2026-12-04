/* Explainable room-likeness ranking for geometric face candidates.
 * This is a drawing-local heuristic, not a calibrated probability or ground truth.
 * It never deletes or rewrites topology candidates.
 */

function polygonPoints(region) {
  const ring = (region?.polygon_xy ?? []).filter(p => Array.isArray(p) && p.length >= 2
    && Number.isFinite(p[0]) && Number.isFinite(p[1])).map(([x, y]) => ({ x, y }));
  if (ring.length > 1 && ring[0].x === ring.at(-1).x && ring[0].y === ring.at(-1).y) ring.pop();
  return ring;
}

function pointInPolygon(point, polygon, work) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    if (work.polygonEdgeVisits >= work.maxPolygonEdgeVisits) { work.polygonEdgeAborted = true; return undefined; }
    work.polygonEdgeVisits++;
    const a = polygon[i], b = polygon[j];
    if (onSegment(point, a, b)) return false; // Strict containment, symmetric on every boundary.
    const crosses = (a.y > point.y) !== (b.y > point.y)
      && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function orientation(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(p, a, b) {
  return orientation(a, b, p) === 0 && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x)
    && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);
}

function segmentsIntersect(a, b, c, d) {
  const o1 = orientation(a, b, c), o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a), o4 = orientation(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0))
      && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
  return (o1 === 0 && onSegment(c, a, b)) || (o2 === 0 && onSegment(d, a, b))
    || (o3 === 0 && onSegment(a, c, d)) || (o4 === 0 && onSegment(b, c, d));
}

function boundariesIntersect(child, parent, work) {
  for (let i = 0; i < child.length; i++) {
    const a = child[i], b = child[(i + 1) % child.length];
    for (let j = 0; j < parent.length; j++) {
      const c = parent[j], d = parent[(j + 1) % parent.length];
      if (work.polygonEdgeVisits >= work.maxPolygonEdgeVisits) { work.polygonEdgeAborted = true; return undefined; }
      work.polygonEdgeVisits++;
      if (Math.max(a.x,b.x) < Math.min(c.x,d.x) || Math.max(c.x,d.x) < Math.min(a.x,b.x)
          || Math.max(a.y,b.y) < Math.min(c.y,d.y) || Math.max(c.y,d.y) < Math.min(a.y,b.y)) continue;
      if (segmentsIntersect(a,b,c,d)) return true;
    }
  }
  return false;
}

function edgeLengths(points) {
  return points.map((p, i) => {
    const q = points[(i + 1) % points.length];
    return Math.hypot(q.x - p.x, q.y - p.y);
  });
}

function rectilinearity(points) {
  if (points.length < 3) return 0;
  let aligned = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[(i - 1 + points.length) % points.length], b = points[i], c = points[(i + 1) % points.length];
    const ux = a.x - b.x, uy = a.y - b.y, vx = c.x - b.x, vy = c.y - b.y;
    const denominator = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    if (denominator > 0 && Math.abs((ux * vx + uy * vy) / denominator) <= 0.12) aligned++;
  }
  return aligned / points.length;
}

function boundsOf(points) {
  return points.reduce((b, p) => ({ minX: Math.min(b.minX, p.x), maxX: Math.max(b.maxX, p.x), minY: Math.min(b.minY, p.y), maxY: Math.max(b.maxY, p.y) }),
    { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
}

function upperBound(sortedValues, value) {
  let low = 0, high = sortedValues.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sortedValues[middle] <= value) low = middle + 1;
    else high = middle;
  }
  return low;
}

const ROOM_LABEL = /会議室|事務室|応接室|休憩室|更衣室|機械室|電気室|給湯室|コピー室|風除室|洗面所|浴室|便所|トイレ|倉庫|廊下|食堂|厨房|台所|玄関|エントランス|ホール|受付|更衣|洗面|\bWC\b|\bOFFICE\b|\bTOILET\b|\bSTORAGE\b|\bCORRIDOR\b|\bHALL\b|\bROOM\b/i;
const STAIR_LABEL = /階段/;

function textEvidence(regionPoints, bounds, textCandidates, work) {
  const roomMatches = new Set();
  const stairMatches = new Set();
  const observed = () => ({ observedRoomLabelMatchCount: roomMatches.size, observedStairLabelMatchCount: stairMatches.size });
  let low = 0, high = textCandidates.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (textCandidates[middle].position.x < bounds.minX) low = middle + 1;
    else high = middle;
  }
  if (low >= textCandidates.length || textCandidates[low].position.x > bounds.maxX) {
    return { roomLabelMatchCount: 0, stairLabelMatchCount: 0, ...observed() };
  }
  if (work.textAborted) return observed();
  for (let index = low; index < textCandidates.length && textCandidates[index].position.x <= bounds.maxX; index++) {
    const t = textCandidates[index];
    if (work.textChecks >= work.maxTextChecks) { work.textAborted = true; return observed(); }
    work.textChecks++;
    if (t.position.y < bounds.minY || t.position.y > bounds.maxY) continue;
    const inside = pointInPolygon(t.position, regionPoints, work);
    if (inside === undefined) { work.textAborted = true; return observed(); }
    if (inside) {
      const key = `${t.text.normalize('NFKC').trim()}|${t.position.x}|${t.position.y}`;
      if (ROOM_LABEL.test(t.text)) roomMatches.add(key);
      if (STAIR_LABEL.test(t.text)) stairMatches.add(key);
    }
  }
  return { roomLabelMatchCount: roomMatches.size, stairLabelMatchCount: stairMatches.size, ...observed() };
}

// Area order prunes irrelevant smaller parents. Bbox checks and actual polygon
// checks have independent limits. undefined means not evaluated, never false.
function nestedInLarger(index, points, region, allRegions, allPoints, allBounds, parentOrder, work) {
  if (!parentOrder.length || allRegions[parentOrder[0]].area < region.area * 5) return false;
  if (work.containmentAborted) return undefined;
  const bounds = allBounds[index];
  for (const parentIndex of parentOrder) {
    const parent = allRegions[parentIndex];
    if (parent.area < region.area * 5) break;
    if (parentIndex === index) continue;
    if (work.broadphaseChecks >= work.maxBroadphaseChecks) {
      work.containmentAborted = true;
      work.broadphaseAborted = true;
      return undefined;
    }
    work.broadphaseChecks++;
    const pb = allBounds[parentIndex];
    if (pb.minX > bounds.minX || pb.maxX < bounds.maxX || pb.minY > bounds.minY || pb.maxY < bounds.maxY) continue;
    const parentPoints = allPoints[parentIndex];
    if (parentPoints.length < 3) continue;
    if (work.containmentChecks >= work.maxContainmentChecks) { work.containmentAborted = true; return undefined; }
    work.containmentChecks++;
    let allInside = true;
    for (const point of points) {
      const inside = pointInPolygon(point, parentPoints, work);
      if (inside === undefined) { work.containmentAborted = true; return undefined; }
      if (!inside) { allInside = false; break; }
    }
    if (allInside) {
      // Vertex containment alone is insufficient for concave parent faces.
      const crossing = boundariesIntersect(points, parentPoints, work);
      if (crossing === undefined) { work.containmentAborted = true; return undefined; }
      if (!crossing) return true;
    }
  }
  return false;
}

/**
 * Rank closed faces as automatic room hypotheses, preserving all source faces.
 * Scores are heuristic ranks (0..100), not probabilities or measured accuracy.
 */
export function rankRoomCandidates(topology, geometry, options = {}) {
  const regions = topology?.regions ?? [];
  const allPoints = regions.map(polygonPoints);
  const allBounds = allPoints.map(boundsOf);
  const parentOrder = regions.map((r, i) => i)
    .filter(i => Number.isFinite(regions[i].area) && regions[i].area > 0 && allPoints[i].length >= 3)
    .sort((a, b) => regions[b].area - regions[a].area);
  const textCandidates = (options.textCandidates ?? [])
    .filter(t => typeof t?.text === 'string' && Number.isFinite(t.position?.x) && Number.isFinite(t.position?.y))
    .sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y);
  const maxContainmentChecks = options.maxContainmentChecks ?? 100_000;
  const maxTextChecks = options.maxTextChecks ?? 100_000;
  const maxBroadphaseChecks = options.maxContainmentBroadphaseChecks ?? 1_000_000;
  const maxPolygonEdgeVisits = options.maxPolygonEdgeVisits ?? 10_000_000;
  for (const [name, value] of [['maxContainmentChecks', maxContainmentChecks], ['maxTextChecks', maxTextChecks], ['maxContainmentBroadphaseChecks', maxBroadphaseChecks], ['maxPolygonEdgeVisits', maxPolygonEdgeVisits]]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative safe integer`);
  }
  const work = { containmentChecks: 0, textChecks: 0, maxContainmentChecks, maxTextChecks,
    containmentAborted: false, textAborted: false, broadphaseChecks: 0, maxBroadphaseChecks, broadphaseAborted: false,
    polygonEdgeVisits: 0, maxPolygonEdgeVisits, polygonEdgeAborted: false };
  const sourceLines = (geometry?.primitives ?? []).filter(p => p.kind === 'line');
  const logAreas = regions.map(r => Number.isFinite(r.area) && r.area > 0 ? Math.log(r.area) : null).filter(Number.isFinite).sort((a, b) => a - b);
  const candidates = regions.map((region, index) => {
    const points = allPoints[index];
    const reasons = [];
    let score = 50;
    if (points.length < 3 || !Number.isFinite(region.area) || region.area <= 0) {
      return { candidate_id: region.id, decision: 'review', room_likeness_score: 0, reason_codes: ['INVALID_OR_DEGENERATE_FACE'], features: { vertex_count: points.length } };
    }

    const lengths = edgeLengths(points);
    const bounds = allBounds[index];
    const width = bounds.maxX - bounds.minX, height = bounds.maxY - bounds.minY;
    const boxArea = width * height;
    const scale = Math.sqrt(region.area);
    const aspect = Math.max(width / Math.max(height, 1e-12), height / Math.max(width, 1e-12));
    const compactness = region.perimeter > 0 ? 4 * Math.PI * region.area / (region.perimeter ** 2) : 0;
    const fillRatio = boxArea > 0 ? region.area / boxArea : 0;
    const ortho = rectilinearity(points);
    const longEdgeRatio = lengths.filter(length => length >= scale * 0.35).length / lengths.length;
    const uniqueRefs = new Map();
    const boundaryRefs = region.boundary_entity_refs ?? [];
    let curveApproximationRefCount = 0;
    for (const ref of boundaryRefs) {
      if (ref.curveApproximation === true) curveApproximationRefCount++;
      const sourceIndex = ref.sourceIndex;
      const source = Number.isInteger(sourceIndex) ? sourceLines[sourceIndex] : null;
      const key = Number.isInteger(sourceIndex) ? `i:${sourceIndex}` : `${ref.sourceType ?? ''}|${ref.handle ?? ''}|${ref.segmentIndex ?? ''}`;
      const isBlock = (ref.blockPath?.length ?? 0) > 0 || (ref.insertHandlePath?.length ?? 0) > 0
        || (source?.blockPath?.length ?? 0) > 0 || (source?.insertHandlePath?.length ?? 0) > 0;
      uniqueRefs.set(key, isBlock);
    }
    const blockBoundaryRatio = uniqueRefs.size ? [...uniqueRefs.values()].filter(Boolean).length / uniqueRefs.size : 0;
    const curveApproximationRatio = boundaryRefs.length ? curveApproximationRefCount / boundaryRefs.length : 0;
    const hasApproximatedCurveBoundary = curveApproximationRefCount > 0;
    const relativeAreaPercentile = logAreas.length <= 1 ? 0.5 : upperBound(logAreas, Math.log(region.area)) / logAreas.length;
    const nested = nestedInLarger(index, points, region, regions, allPoints, allBounds, parentOrder, work);
    const { roomLabelMatchCount: roomTextMatchCount, stairLabelMatchCount,
      observedRoomLabelMatchCount, observedStairLabelMatchCount } = textEvidence(points, bounds, textCandidates, work);
    const textEvaluated = roomTextMatchCount !== undefined;
    const nestingEvaluated = nested !== undefined;
    const hasRoomText = textEvaluated ? roomTextMatchCount > 0 : undefined;

    if (points.length <= 6) { score += 10; reasons.push('LOW_VERTEX_COMPLEXITY'); }
    else if (points.length >= 12 && !hasApproximatedCurveBoundary) { score -= 14; reasons.push('HIGH_VERTEX_COMPLEXITY'); }
    if (hasApproximatedCurveBoundary) reasons.push('CURVE_APPROXIMATED_BOUNDARY');
    else if (ortho >= 0.8) { score += 9; reasons.push('MOSTLY_RECTILINEAR'); }
    else if (ortho < 0.35) { score -= 4; reasons.push('NON_RECTILINEAR_BOUNDARY'); }
    if (fillRatio >= 0.75) { score += 7; reasons.push('HIGH_BBOX_FILL'); }
    if (region.perimeter / scale >= 3.4 && region.perimeter / scale <= 6.5) { score += 7; reasons.push('COMPACT_BOUNDARY'); }
    else if (region.perimeter / scale > 10) { score -= 8; reasons.push('HIGH_PERIMETER_COMPLEXITY'); }
    if (longEdgeRatio >= 0.5) { score += 7; reasons.push('LONG_BOUNDARY_EDGES'); }
    if (relativeAreaPercentile >= 0.75) { score += 8; reasons.push('LARGE_RELATIVE_FACE'); }
    else if (relativeAreaPercentile <= 0.15) { score -= 4; reasons.push('SMALL_RELATIVE_FACE'); }
    if (blockBoundaryRatio >= 0.75) { score -= 30; reasons.push('BLOCK_DERIVED_BOUNDARY'); }
    else if (blockBoundaryRatio >= 0.25) { score -= 12; reasons.push('PARTLY_BLOCK_DERIVED_BOUNDARY'); }
    if (nested) { score -= 22; reasons.push('ENCLOSED_BY_LARGER_FACE'); }
    if (!nestingEvaluated) reasons.push('NESTING_NOT_EVALUATED');
    if (aspect > 8) { score -= 12; reasons.push('EXTREME_ASPECT_RATIO'); }
    if (!textEvaluated) reasons.push('ROOM_TEXT_NOT_EVALUATED');
    else if (roomTextMatchCount === 1) { score += 18; reasons.push('ROOM_LIKE_TEXT_INSIDE'); }
    else if (roomTextMatchCount > 1) reasons.push('MULTIPLE_ROOM_LABELS_INSIDE');
    else reasons.push('NO_SPECIFIC_ROOM_LABEL_INSIDE');
    if (stairLabelMatchCount > 0) reasons.push('STAIR_SPACE_LABEL_INSIDE');
    if (roomTextMatchCount > 0 && stairLabelMatchCount > 0) reasons.push('MIXED_ROOM_AND_STAIR_LABELS_INSIDE');

    score = Math.max(0, Math.min(100, Math.round(score)));
    const decision = !textEvaluated || !nestingEvaluated ? 'review'
      : roomTextMatchCount === 1 && stairLabelMatchCount === 0 && score >= (options.likelyRoomThreshold ?? 70) ? 'likely_room'
      : score <= (options.likelyNonRoomThreshold ?? 40) ? 'likely_non_room' : 'review';
    return {
      candidate_id: region.id,
      decision,
      room_likeness_score: score,
      reason_codes: reasons.length ? reasons : ['INSUFFICIENT_SEMANTIC_EVIDENCE'],
      features: {
        area: region.area,
        vertex_count: points.length,
        aspect_ratio: Number(aspect.toFixed(3)),
        rectilinearity: Number(ortho.toFixed(3)),
        bbox_fill_ratio: Number(fillRatio.toFixed(3)),
        compactness: Number(compactness.toFixed(3)),
        long_edge_ratio: Number(longEdgeRatio.toFixed(3)),
        curve_approximation_ratio: Number(curveApproximationRatio.toFixed(3)),
        block_boundary_ratio: Number(blockBoundaryRatio.toFixed(3)),
        relative_area_percentile: Number(relativeAreaPercentile.toFixed(3)),
        enclosed_by_larger_face: nested,
        nesting_evidence_status: nestingEvaluated ? 'evaluated' : 'not_evaluated',
        room_like_text_inside: hasRoomText,
        specific_room_label_match_count: roomTextMatchCount,
        stair_space_label_match_count: stairLabelMatchCount,
        observed_room_label_match_count: observedRoomLabelMatchCount,
        observed_stair_label_match_count: observedStairLabelMatchCount,
        text_evidence_status: textEvaluated ? 'evaluated' : 'not_evaluated'
      }
    };
  });

  const counts = { likely_room: 0, review: 0, likely_non_room: 0 };
  for (const candidate of candidates) counts[candidate.decision]++;
  const diagnostics = [{ code: 'ROOM_RANKING_UNCALIBRATED', message: 'Room-likeness scores are drawing-local heuristics, not probabilities or validated accuracy; all closed-region candidates are preserved.' }];
  if (work.containmentAborted) diagnostics.push({ code: 'ROOM_NESTING_BUDGET_EXCEEDED', message: `Nested-face analysis stopped at ${work.containmentChecks} polygon checks; unchecked nesting evidence is unknown.` });
  if (work.broadphaseAborted) diagnostics.push({ code: 'ROOM_NESTING_BROADPHASE_BUDGET_EXCEEDED', message: `Nested-face spatial prefilter stopped at ${work.broadphaseChecks} checks.` });
  if (work.textAborted) diagnostics.push({ code: 'ROOM_TEXT_BUDGET_EXCEEDED', message: `Room-text analysis stopped at ${work.textChecks} checks; unchecked text evidence is unknown.` });
  if (work.polygonEdgeAborted) diagnostics.push({ code: 'ROOM_POLYGON_EDGE_BUDGET_EXCEEDED', message: `Polygon membership analysis stopped at ${work.polygonEdgeVisits} edge visits; unchecked evidence is unknown.` });
  return {
    candidates,
    summary: { input_region_count: regions.length, ...counts, method: 'explainable_heuristic_not_validated' },
    diagnostics,
    analysisStats: { containmentPolygonChecks: work.containmentChecks, containmentBroadphaseChecks: work.broadphaseChecks,
      textChecks: work.textChecks, polygonEdgeVisits: work.polygonEdgeVisits, polygonEdgeBudgetExceeded: work.polygonEdgeAborted,
      containmentComplete: !work.containmentAborted, textComplete: !work.textAborted }
  };
}
