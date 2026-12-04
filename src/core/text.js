/* Conservative DXF text atom extraction and baseline-adjacent reconstruction.
 * Reconstructed strings are review candidates, never silently substituted for source text.
 */
function normalizeAngle(deg) {
  let v = deg % 360;
  if (v < 0) v += 360;
  return v;
}
function textOf(entity) {
  if (entity.type === 'TEXT') return entity.text ?? '';
  if (entity.type === 'MTEXT') return (entity.textChunks ?? []).map(c => c.value).join('');
  return '';
}
function vectorOf(entity) {
  const p = entity.align && ((entity.horizontalJustification ?? 0) !== 0 || (entity.verticalJustification ?? 0) !== 0)
    ? entity.align : entity.insert;
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null;
}
function structuralKey(item) {
  // Exact normalized angles share the same projection basis. Quantized angles
  // could mix different reading directions or compare incompatible _u/_v values.
  return JSON.stringify([
    item.layer, item.style, item.rotationDeg,
    item.horizontalJustification, item.verticalJustification,
    item.blockPath, item.insertHandlePath, item.insertArrayPath
  ]);
}
function glyphWeight(char) {
  if (/\s/u.test(char)) return 0.33;
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(char) || /[\u3000-\u303f\uff01-\uff60]/u.test(char)) return 1;
  if (/[MW@#%&]/u.test(char)) return 0.9;
  if (/[ilI.,'`:;!|]/u.test(char)) return 0.32;
  return 0.6;
}
function estimateAdvance(text, height, widthFactor = 1, fullwidthSpaceForOverlap = false) {
  let weight = 0;
  for (const char of text) weight += fullwidthSpaceForOverlap && char === '\u3000' ? 1 : glyphWeight(char);
  return weight * height * (Number.isFinite(widthFactor) && widthFactor > 0 ? widthFactor : 1);
}
function isPaperSpace(entity) { return entity.raw?.some(p => p.code === 67 && p.value === '1'); }

/** Extract source-preserving TEXT/MTEXT atoms and conservative horizontal run candidates. */
export function reconstructDxfText(entities, options = {}) {
  const maxGapFactor = options.maxGapFactor ?? 0.45;
  const baselineToleranceFactor = options.baselineToleranceFactor ?? 0.3;
  const includeJoinOpportunities = options.includeJoinOpportunities ?? false;
  if (!Number.isFinite(maxGapFactor) || maxGapFactor < 0 || maxGapFactor > 2) throw new RangeError('maxGapFactor must be in [0, 2]');
  if (!Number.isFinite(baselineToleranceFactor) || baselineToleranceFactor < 0 || baselineToleranceFactor > 1) throw new RangeError('baselineToleranceFactor must be in [0, 1]');

  const items = [], diagnostics = [];
  for (const [sourceIndex, entity] of (entities ?? []).entries()) {
    if (!['TEXT', 'MTEXT'].includes(entity.type) || isPaperSpace(entity)) continue;
    const text = textOf(entity);
    const position = vectorOf(entity);
    if (!text || !position) {
      diagnostics.push({ code: 'TEXT_MISSING_CONTENT_OR_POSITION', sourceIndex, handle: entity.handle ?? null, entityType: entity.type });
      continue;
    }
    const rotation = Number.isFinite(entity.rotation) ? entity.rotation : 0;
    const height = Number.isFinite(entity.height) && entity.height > 0 ? entity.height : null;
    const hasMtextFormatting = entity.type === 'MTEXT' && /\\[A-Za-z~{}]/.test(text);
    const angle = normalizeAngle(rotation) * Math.PI / 180;
    const u = { x: Math.cos(angle), y: Math.sin(angle) };
    const v = { x: -u.y, y: u.x };
    const item = {
      id: `T-${String(items.length + 1).padStart(5, '0')}`,
      sourceIndex, sourceType: entity.type, handle: entity.handle ?? null,
      text, position, rotationDeg: normalizeAngle(rotation), height,
      widthFactor: entity.widthFactor ?? 1, layer: entity.layer ?? '0', style: entity.style ?? 'STANDARD',
      blockPath: entity.blockPath ?? [], insertHandlePath: entity.insertHandlePath ?? [], insertArrayPath: entity.insertArrayPath ?? [],
      coordinateSpace: entity.blockPath?.length ? 'modelspace_xy_block_transformed' : 'entity_xy_untransformed',
      groupable: entity.transformConformalScale !== null && !hasMtextFormatting,
      horizontalJustification: entity.horizontalJustification ?? 0,
      verticalJustification: entity.verticalJustification ?? 0,
      attachmentPoint: entity.attachmentPoint ?? 1,
      multiline: /\\P/i.test(text),
      hasMtextFormatting,
      _u: position.x * u.x + position.y * u.y - (entity.type === 'TEXT' && (entity.horizontalJustification === 1 || entity.horizontalJustification === 2) && height
        ? estimateAdvance(text, height, entity.widthFactor ?? 1) * (entity.horizontalJustification === 1 ? 0.5 : 1) : 0),
      _v: position.x * v.x + position.y * v.y,
      _angle: angle
    };
    if (!item.groupable) diagnostics.push({ code: 'TEXT_NON_CONFORMAL_TRANSFORM_NOT_GROUPED', sourceIndex, handle: entity.handle ?? null, entityType: entity.type });
    if (hasMtextFormatting) diagnostics.push({ code: 'MTEXT_FORMATTING_NOT_GROUPED', sourceIndex, handle: entity.handle ?? null, entityType: entity.type });
    items.push(item);
  }

  const partitions = new Map();
  for (const item of items) {
    if (!item.groupable || !item.height || item.multiline || ![0, 1, 2].includes(item.horizontalJustification) || ![0, 1, 2, 3].includes(item.verticalJustification) || (item.sourceType === 'MTEXT' && item.attachmentPoint !== 1)) continue;
    const key = structuralKey(item);
    if (!partitions.has(key)) partitions.set(key, []);
    partitions.get(key).push(item);
  }

  const groups = [];
  const joinOpportunities = [];
  for (const partition of partitions.values()) {
    partition.sort((a, b) => a._v - b._v || a._u - b._u || a.sourceIndex - b.sourceIndex);
    const rows = [];
    for (const item of partition) {
      let row = rows.at(-1);
      // Bound the entire row span; adjacent offsets must not chain across rows.
      if (!row || Math.abs(item._v - row.baselineV) > baselineToleranceFactor * Math.min(item.height, row.minHeight)) {
        row = { values: [], baselineV: item._v, minHeight: item.height };
        rows.push(row);
      }
      row.values.push(item);
      row.minHeight = Math.min(row.minHeight, item.height);
    }
    for (const row of rows) {
      row.values.sort((a, b) => a._u - b._u || a.sourceIndex - b.sourceIndex);
      let run = [], runJoins = [];
      const flush = () => {
        if (run.length > 1) {
          const first = run[0];
          groups.push({
            id: `TG-${String(groups.length + 1).padStart(5, '0')}`,
            text: run.map(v => v.text).join(''),
            sourceIndices: run.map(v => v.sourceIndex),
            entityRefs: run.map(v => ({ handle: v.handle, sourceType: v.sourceType, layer: v.layer, blockPath: v.blockPath, insertHandlePath: v.insertHandlePath, insertArrayPath: v.insertArrayPath })),
            joinEvidence: runJoins,
            position: { x: first._u * Math.cos(first._angle) - first._v * Math.sin(first._angle), y: first._u * Math.sin(first._angle) + first._v * Math.cos(first._angle) },
            rotationDeg: first.rotationDeg,
            height: first.height,
            layer: first.layer,
            blockPath: first.blockPath,
            insertHandlePath: first.insertHandlePath,
            insertArrayPath: first.insertArrayPath,
            status: 'reconstruction_candidate_not_truth',
            method: 'same_layer_style_block_instance_baseline_and_approximate_glyph_advance'
          });
        }
        run = []; runJoins = [];
      };
      for (const item of row.values) {
        if (!run.length) { run.push(item); continue; }
        const previous = run.at(-1);
        const h = Math.min(previous.height, item.height);
        const expected = estimateAdvance(previous.text, previous.height, previous.widthFactor);
        const gap = item._u - previous._u - expected;
        // U+3000 occupies a full glyph, not the narrow ASCII-space estimate.
        // Apply that width only as an additional overlap veto: increasing the
        // advance must not turn previously separated table columns into joins.
        const overlapCheckAdvance = estimateAdvance(previous.text, previous.height, previous.widthFactor, true);
        const overlapCheckGap = item._u - previous._u - overlapCheckAdvance;
        const compatibleHeight = Math.max(previous.height, item.height) / h <= 1.2;
        const accepted = compatibleHeight && overlapCheckGap >= -0.25 * h && gap <= maxGapFactor * h;
        const evidence = accepted || includeJoinOpportunities ? {
          estimatedPreviousAdvance: expected,
          observedGap: gap,
          ...(overlapCheckAdvance !== expected ? { overlapCheckAdvance, overlapCheckGap } : {}),
          normalizedGapByHeight: gap / h,
          acceptedMaximumGapByHeight: maxGapFactor,
          baselineDifference: Math.abs(item._v - previous._v),
          heightRatio: Math.max(previous.height, item.height) / h
        } : null;
        if (includeJoinOpportunities) joinOpportunities.push({
          left: { id: previous.id, sourceIndex: previous.sourceIndex, sourceType: previous.sourceType, handle: previous.handle, text: previous.text, position: previous.position, height: previous.height, layer: previous.layer, style: previous.style, blockPath: previous.blockPath, insertHandlePath: previous.insertHandlePath, insertArrayPath: previous.insertArrayPath },
          right: { id: item.id, sourceIndex: item.sourceIndex, sourceType: item.sourceType, handle: item.handle, text: item.text, position: item.position, height: item.height, layer: item.layer, style: item.style, blockPath: item.blockPath, insertHandlePath: item.insertHandlePath, insertArrayPath: item.insertArrayPath },
          modelDecision: accepted ? 'join' : 'separate',
          rejectionReason: accepted ? null : !compatibleHeight ? 'height_ratio_exceeded' : overlapCheckGap < -0.25 * h ? 'overlap_exceeded' : 'gap_exceeded',
          evidence
        });
        if (accepted) {
          runJoins.push({
            fromSourceIndex: previous.sourceIndex,
            toSourceIndex: item.sourceIndex,
            ...evidence
          });
          run.push(item);
        }
        else { flush(); run.push(item); }
      }
      flush();
    }
  }

  // Remove internal projection coordinates from public source atoms.
  const cleanItems = items.map(({ _u, _v, _angle, groupable, ...item }) => item);
  groups.sort((a, b) => a.sourceIndices[0] - b.sourceIndices[0]);
  joinOpportunities.sort((a, b) => a.left.sourceIndex - b.left.sourceIndex || a.right.sourceIndex - b.right.sourceIndex);
  joinOpportunities.forEach((opportunity, index) => { opportunity.id = `JO-${String(index + 1).padStart(6, '0')}`; });
  const groupedSourceIndices = new Set(groups.flatMap(group => group.sourceIndices));
  const sourceTextEntityCount = (entities ?? []).filter(entity => ['TEXT', 'MTEXT'].includes(entity.type) && !isPaperSpace(entity)).length;
  return {
    items: cleanItems,
    reconstructedCandidates: groups,
    joinOpportunities,
    joinOpportunitiesEnabled: includeJoinOpportunities,
    diagnostics,
    settings: { maxGapFactor, baselineToleranceFactor },
    stats: {
      sourceTextEntityCount,
      extractedTextAtomCount: cleanItems.length,
      groupedCandidateCount: groups.length,
      groupedSourceAtomCount: groupedSourceIndices.size,
      ungroupedExtractedAtomCount: cleanItems.length - groupedSourceIndices.size,
      candidateAtomCoverage: cleanItems.length ? groupedSourceIndices.size / cleanItems.length : 0
    },
    note: 'Grouping is a geometric heuristic. Source strings remain unchanged and every reconstruction requires review. candidateAtomCoverage measures grouped candidate coverage only; it is not precision or accuracy.'
  };
}
