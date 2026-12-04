export interface ParallelLineEvidence {
  primitive_index: number;
  parallel_pair_count: number;
  parallel_pair_score: number;
}
export interface ParallelLineStructureResult {
  segments: ParallelLineEvidence[];
  summary: {
    input_line_count: number;
    paired_line_count: number;
    pair_count: number;
    pair_checks: number;
    traversal_complete: boolean;
    candidate_search_exhaustive: false;
    max_neighbors_per_line: number;
    method: "bounded_nearest_parallel_neighbor_evidence_not_validated";
  };
  diagnostics: Array<{ code: string; message: string }>;
}
export function analyzeParallelLineStructure(
  geometry: { primitives: unknown[] },
  options?: { maxPairChecks?: number; maxNeighborsPerLine?: number; maxPairGapRatio?: number; maxAngleDegrees?: number; minOverlapRatio?: number }
): ParallelLineStructureResult;
