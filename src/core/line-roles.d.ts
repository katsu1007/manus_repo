export type BoundaryLineDecision = "likely_room_boundary" | "likely_non_room_boundary" | "review" | "unresolved";
export interface BoundaryLineHypothesis {
  primitive_index: number;
  decision: BoundaryLineDecision;
  /** Heuristic rank inherited from face evidence; not a probability or validated accuracy. */
  boundary_likeness_score: number;
  reason_codes: string[];
  features: {
    normalized_length: number;
    relative_length_percentile: number;
    block_derived: boolean;
    parallel_pair_count: number;
    parallel_pair_score: number;
    supporting_region_count: number;
    supporting_likely_room_count: number;
    mean_supporting_room_likeness: number | null;
  };
}
export interface BoundaryLineRanking {
  segments: BoundaryLineHypothesis[];
  summary: {
    input_line_count: number;
    likely_room_boundary: number;
    review: number;
    unresolved: number;
    likely_non_room_boundary: number;
    method: "face-evidence-propagation_not_validated";
  };
  diagnostics: Array<{ code: string; message: string }>;
}
export function rankBoundarySegments(
  geometry: { primitives: unknown[] },
  topology: { regions: Array<{ id: string; boundary_entity_refs: Array<{ sourceIndex: number }> }> },
  roomRanking: { candidates: Array<{ candidate_id: string; decision: "likely_room" | "review" | "likely_non_room"; room_likeness_score: number }> },
  lineStructure?: ParallelLineStructureResult | null
): BoundaryLineRanking;
import type { ParallelLineStructureResult } from "./line-structure.js";
