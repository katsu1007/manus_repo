import type { GeometryPrimitive } from "./geometry.js";
import type { TopologyResult } from "./topology.js";
import type { ReconstructedTextCandidate, TextAtom } from "./text.js";
export type RoomCandidateDecision = "likely_room" | "review" | "likely_non_room";
export interface RoomCandidateFeatures {
  area?: number;
  vertex_count: number;
  aspect_ratio?: number;
  rectilinearity?: number;
  bbox_fill_ratio?: number;
  compactness?: number;
  long_edge_ratio?: number;
  curve_approximation_ratio?: number;
  block_boundary_ratio?: number;
  relative_area_percentile?: number;
  /** Strict full-polygon nesting; undefined when membership checks were not completed. */
  enclosed_by_larger_face?: boolean;
  nesting_evidence_status?: "evaluated" | "not_evaluated";
  room_like_text_inside?: boolean;
  specific_room_label_match_count?: number;
  stair_space_label_match_count?: number;
  observed_room_label_match_count?: number;
  observed_stair_label_match_count?: number;
  text_evidence_status?: "evaluated" | "not_evaluated";
}
export interface RoomCandidateHypothesis {
  candidate_id: string;
  decision: RoomCandidateDecision;
  /** Explainable drawing-local heuristic rank, not a probability or validated accuracy. */
  room_likeness_score: number;
  reason_codes: string[];
  features: RoomCandidateFeatures;
}
export interface RoomCandidateRanking {
  candidates: RoomCandidateHypothesis[];
  summary: { input_region_count: number; likely_room: number; review: number; likely_non_room: number; method: "explainable_heuristic_not_validated" };
  diagnostics: Array<{ code: string; message: string }>;
  analysisStats: {
    containmentPolygonChecks: number;
    containmentBroadphaseChecks: number;
    textChecks: number;
    polygonEdgeVisits: number;
    polygonEdgeBudgetExceeded: boolean;
    containmentComplete: boolean;
    textComplete: boolean;
  };
}
export interface RoomCandidateOptions {
    textCandidates?: Array<ReconstructedTextCandidate | Pick<TextAtom, "text" | "position">>;
    likelyRoomThreshold?: number;
    likelyNonRoomThreshold?: number;
    maxContainmentChecks?: number;
    maxContainmentBroadphaseChecks?: number;
    maxTextChecks?: number;
    /** Shared cap for point membership and boundary-crossing edge visits; default 10,000,000. */
    maxPolygonEdgeVisits?: number;
}
export function rankRoomCandidates(
  topology: Pick<TopologyResult, "regions">,
  geometry: { primitives: GeometryPrimitive[] },
  options?: RoomCandidateOptions
): RoomCandidateRanking;
