export interface LineClusterCandidate {
  id: string;
  status: 'candidate_not_ground_truth';
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  lineCount: number;
  endpointMatchRatio: number;
  geometryFeatures: {
    /** Drawing-coordinate extents; units are not inferred or converted. */
    bboxWidth: number;
    bboxHeight: number;
    bboxAspectRatio: number | null;
    bboxDiagonal: number;
    totalLineLength: number;
    /** Dimensionless totalLineLength / bboxDiagonal; descriptive, not a confidence score. */
    normalizedTotalLineLength: number | null;
    minLineLength: number;
    maxLineLength: number;
    uniqueLayerCount: number;
    featureStatus: 'descriptive_only_unvalidated_not_semantic';
  };
  sourceRefs: Array<{ primitiveIndex: number; sourceType: string; handle: string | null; layer: string; segmentIndex: number;
    blockPath: string[]; insertHandlePath: Array<string | null>; insertArrayPath: Array<{row:number;column:number}>;
  }>;
}
export interface LineClusterOptions {
  /** Endpoint proximity in drawing-coordinate units; zero means exact coordinate matches only. */
  endpointTolerance?: number;
  minEdgesPerCandidate?: number;
  maxEdgesPerCandidate?: number;
  maxInputEdges?: number;
  maxCandidates?: number;
  maxEndpointComparisons?: number;
}
export interface LineClusterResult {
  status: 'complete' | 'incomplete';
  candidates: LineClusterCandidate[];
  stats: { inputLineCount: number; validLineCount: number; invalidLineCount: number; endpointComparisonCount: number; componentCount: number; smallComponentCount: number; oversizedComponentCount: number; candidateCount: number };
  diagnostics: Array<{ code: string; omittedLineCount?: number; omittedCandidateCount?: number }>;
  options: Required<LineClusterOptions>;
  semanticStatus: 'geometry_clusters_review_only_not_ground_truth';
}
export function findLineClusterCandidates(geometry: { primitives?: Array<Record<string, any>> }, options?: LineClusterOptions): LineClusterResult;
