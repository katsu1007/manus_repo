/* Propagate room-likeness evidence from closed faces back to source line segments.
 * This is an explainable, uncalibrated diagnostic; it does not relabel geometry.
 */
function upperBound(values, value) {
  let low = 0, high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (values[middle] <= value) low = middle + 1;
    else high = middle;
  }
  return low;
}

function lineLength(line) {
  return Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y);
}

/** Map room-like face evidence to normalized source line segments. */
export function rankBoundarySegments(geometry, topology, roomRanking, lineStructure = null) {
  const primitives = geometry?.primitives ?? [];
  const linePrimitiveIndices = [];
  const lines = [];
  for (let i = 0; i < primitives.length; i++) {
    const primitive = primitives[i];
    if (primitive?.kind !== 'line' || !primitive.start || !primitive.end
        || ![primitive.start.x, primitive.start.y, primitive.end.x, primitive.end.y].every(Number.isFinite)) continue;
    linePrimitiveIndices.push(i);
    lines.push(primitive);
  }
  const lengths = lines.map(lineLength);
  const sortedLengths = lengths.filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const line of lines) {
    minX = Math.min(minX, line.start.x, line.end.x); maxX = Math.max(maxX, line.start.x, line.end.x);
    minY = Math.min(minY, line.start.y, line.end.y); maxY = Math.max(maxY, line.start.y, line.end.y);
  }
  const drawingDiagonal = Number.isFinite(minX) ? Math.hypot(maxX - minX, maxY - minY) : 0;
  const rankByCandidateId = new Map((roomRanking?.candidates ?? []).map(candidate => [candidate.candidate_id, candidate]));
  const scoresByLine = Array.from({ length: lines.length }, () => []);
  const regionSupportCountByLine = new Uint32Array(lines.length);
  const positiveRoomSupportCountByLine = new Uint32Array(lines.length);
  const parallelByPrimitiveIndex = new Map((lineStructure?.segments ?? []).map(segment => [segment.primitive_index, segment]));
  for (const region of topology?.regions ?? []) {
    const rank = rankByCandidateId.get(region.id);
    if (!Number.isFinite(rank?.room_likeness_score)) continue;
    const roomScore = rank.decision === 'likely_room' ? rank.room_likeness_score
      : rank.decision === 'likely_non_room' ? Math.min(rank.room_likeness_score, 35)
        : Math.min(rank.room_likeness_score, 45);
    const seen = new Set();
    for (const ref of region.boundary_entity_refs ?? []) {
      if (!Number.isInteger(ref.sourceIndex) || ref.sourceIndex < 0 || ref.sourceIndex >= lines.length || seen.has(ref.sourceIndex)) continue;
      seen.add(ref.sourceIndex);
      scoresByLine[ref.sourceIndex].push(roomScore);
      regionSupportCountByLine[ref.sourceIndex]++;
      if (rank.decision === 'likely_room') positiveRoomSupportCountByLine[ref.sourceIndex]++;
    }
  }

  const segments = lines.map((line, sourceIndex) => {
    const boundaryScores = scoresByLine[sourceIndex];
    const supportCount = regionSupportCountByLine[sourceIndex];
    const positiveRoomSupportCount = positiveRoomSupportCountByLine[sourceIndex];
    const meanFaceScore = boundaryScores.length ? boundaryScores.reduce((sum, value) => sum + value, 0) / boundaryScores.length : null;
    const blockDerived = (line.blockPath?.length ?? 0) > 0 || (line.insertHandlePath?.length ?? 0) > 0 || (line.insertArrayPath?.length ?? 0) > 0;
    const parallelEvidence = parallelByPrimitiveIndex.get(linePrimitiveIndices[sourceIndex]);
    const parallelPairCount = parallelEvidence?.parallel_pair_count ?? 0;
    const parallelPairScore = parallelEvidence?.parallel_pair_score ?? 0;
    const length = lengths[sourceIndex];
    const relativeLengthPercentile = sortedLengths.length <= 1 ? 0.5 : upperBound(sortedLengths, length) / sortedLengths.length;
    const normalizedLength = drawingDiagonal > 0 ? length / drawingDiagonal : 0;
    const reasonCodes = [];
    let score = 50;
    if (supportCount > 0) {
      score = 35 + meanFaceScore * 0.65;
      reasonCodes.push(positiveRoomSupportCount > 0 ? 'SUPPORTED_BY_ROOM_LIKE_FACE' : 'SUPPORTED_BY_REVIEW_OR_NONROOM_FACE');
    } else if (parallelPairCount > 0) {
      score = 45 + parallelPairScore * 20;
      reasonCodes.push('NEARBY_PARALLEL_OVERLAPPING_LINE');
    } else {
      reasonCodes.push('NO_CLOSED_FACE_SUPPORT');
    }
    if (relativeLengthPercentile >= 0.75) { score += 8; reasonCodes.push('LONG_RELATIVE_SEGMENT'); }
    if (blockDerived) { score -= 25; reasonCodes.push('BLOCK_DERIVED_LINE'); }
    score = Math.max(0, Math.min(100, Math.round(score)));
    const decision = supportCount === 0 ? (parallelPairCount > 0 && !blockDerived ? 'review' : 'unresolved')
      : positiveRoomSupportCount > 0 && score >= 70 ? 'likely_room_boundary'
        : score <= 35 && blockDerived ? 'likely_non_room_boundary' : 'review';
    if (!reasonCodes.length) reasonCodes.push('INSUFFICIENT_LINE_ROLE_EVIDENCE');
    return {
      primitive_index: linePrimitiveIndices[sourceIndex],
      decision,
      boundary_likeness_score: score,
      reason_codes: reasonCodes,
      features: {
        normalized_length: Number(normalizedLength.toFixed(6)),
        relative_length_percentile: Number(relativeLengthPercentile.toFixed(3)),
        block_derived: blockDerived,
        parallel_pair_count: parallelPairCount,
        parallel_pair_score: parallelPairScore,
        supporting_region_count: supportCount,
        supporting_likely_room_count: positiveRoomSupportCount,
        mean_supporting_room_likeness: meanFaceScore === null ? null : Number(meanFaceScore.toFixed(1))
      }
    };
  });

  const summary = { input_line_count: lines.length, likely_room_boundary: 0, review: 0, unresolved: 0, likely_non_room_boundary: 0 };
  for (const segment of segments) summary[segment.decision]++;
  return {
    segments,
    summary: { ...summary, method: 'face-evidence-propagation_not_validated' },
    diagnostics: [{ code: 'LINE_ROLE_RANKING_UNCALIBRATED', message: 'Line-role ranks inherit unvalidated room-face heuristics; lines without closed-face support remain unresolved rather than rejected.' }]
  };
}
