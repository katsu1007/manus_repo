import type { DxfEntity } from './dxf-core.js';

export interface TextEntityRef {
  handle: string | null;
  sourceType: 'TEXT' | 'MTEXT';
  layer: string;
  blockPath: string[];
  insertHandlePath: Array<string | null>;
  insertArrayPath: Array<{ row: number; column: number }>;
}
export interface TextAtom {
  id: string;
  sourceIndex: number;
  sourceType: 'TEXT' | 'MTEXT';
  handle: string | null;
  text: string;
  position: { x: number; y: number };
  rotationDeg: number;
  height: number | null;
  widthFactor: number;
  layer: string;
  style: string;
  blockPath: string[];
  insertHandlePath: Array<string | null>;
  insertArrayPath: Array<{ row: number; column: number }>;
  coordinateSpace: 'entity_xy_untransformed' | 'modelspace_xy_block_transformed';
  horizontalJustification: number;
  verticalJustification: number;
  attachmentPoint: number;
  multiline: boolean;
  hasMtextFormatting: boolean;
}
export interface ReconstructedTextCandidate {
  id: string;
  text: string;
  sourceIndices: number[];
  entityRefs: TextEntityRef[];
  joinEvidence: Array<{
    fromSourceIndex: number;
    toSourceIndex: number;
    estimatedPreviousAdvance: number;
    observedGap: number;
    /** Fullwidth-space width used only to veto overlap, never to enable a join. */
    overlapCheckAdvance?: number;
    overlapCheckGap?: number;
    normalizedGapByHeight: number;
    acceptedMaximumGapByHeight: number;
    baselineDifference: number;
    heightRatio: number;
  }>;
  position: { x: number; y: number };
  rotationDeg: number;
  height: number;
  layer: string;
  blockPath: string[];
  insertHandlePath: Array<string | null>;
  insertArrayPath: Array<{ row: number; column: number }>;
  status: 'reconstruction_candidate_not_truth';
  method: string;
}
export interface TextJoinOpportunity {
  id: string;
  left: Pick<TextAtom, 'id' | 'sourceIndex' | 'sourceType' | 'handle' | 'text' | 'position' | 'height' | 'layer' | 'style' | 'blockPath' | 'insertHandlePath' | 'insertArrayPath'>;
  right: Pick<TextAtom, 'id' | 'sourceIndex' | 'sourceType' | 'handle' | 'text' | 'position' | 'height' | 'layer' | 'style' | 'blockPath' | 'insertHandlePath' | 'insertArrayPath'>;
  modelDecision: 'join' | 'separate';
  rejectionReason: 'height_ratio_exceeded' | 'overlap_exceeded' | 'gap_exceeded' | null;
  evidence: {
    estimatedPreviousAdvance: number;
    observedGap: number;
    /** Present when U+3000 increases the conservative overlap-check advance. */
    overlapCheckAdvance?: number;
    overlapCheckGap?: number;
    normalizedGapByHeight: number;
    acceptedMaximumGapByHeight: number;
    baselineDifference: number;
    heightRatio: number;
  };
}
export function reconstructDxfText(entities: DxfEntity[], options?: {
  maxGapFactor?: number;
  baselineToleranceFactor?: number;
  includeJoinOpportunities?: boolean;
}): {
  items: TextAtom[];
  reconstructedCandidates: ReconstructedTextCandidate[];
  joinOpportunities: TextJoinOpportunity[];
  joinOpportunitiesEnabled: boolean;
  diagnostics: Array<{ code: string; sourceIndex: number; handle: string | null; entityType?: string }>;
  settings: { maxGapFactor: number; baselineToleranceFactor: number };
  stats: {
    sourceTextEntityCount: number;
    extractedTextAtomCount: number;
    groupedCandidateCount: number;
    groupedSourceAtomCount: number;
    ungroupedExtractedAtomCount: number;
    candidateAtomCoverage: number;
  };
  note: string;
};
