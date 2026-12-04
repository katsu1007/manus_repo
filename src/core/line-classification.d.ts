import type { GeometryPrimitive } from "./geometry.js";
import type { TopologyResult } from "./topology.js";
import type { TextAtom, ReconstructedTextCandidate } from "./text.js";
import type { ParallelLineStructureResult } from "./line-structure.js";

export type LineRoleDecision = "wall" | "dimension_line" | "unresolved";

export interface LineClassificationOptions {
  /** Drawing units per reference text height. Default: inferred from median text height / 160. */
  unitScale?: number;
  textHeightReference?: number;
  maxTextDistance?: number;
  maxTextValueDeviation?: number;
  wallThicknessRange?: [number, number];
  minWallLength?: number;
  structuralLineMinLength?: number;
  connectionTolerance?: number;
  openingGapRange?: [number, number];
  maxAnnotationLineLength?: number;
  maxTickLength?: number;
  endpointRadius?: number;
  minRegionArea?: number;
  wallMinScore?: number;
  dimensionMinScore?: number;
  decisionMargin?: number;
  maxCandidatesPerLine?: number;
  wallLayers?: string[];
  partitionLayers?: string[];
  dimensionLayers?: string[];
  wallLayerPattern?: RegExp;
  dimensionLayerPattern?: RegExp;
  openingTextPattern?: RegExp;
}

export interface LineClassificationFeatures {
  length: number;
  layer: string;
  layer_wall: boolean;
  layer_dimension: boolean;
  nearby_numeric_text_count: number;
  matching_dimension_text_count: number;
  dimension_text_score: number;
  length_label_on_line_score: number;
  dimension_text_value: number | null;
  extension_line_ends: number;
  extension_score: number;
  tick_count: number;
  tick_score: number;
  parallel_pair_count: number;
  parallel_pair_score: number;
  parallel_pair_gap: number | null;
  closed_region_count: number;
  max_closed_region_area: number;
  structural_endpoint_count: number;
  structural_score: number;
  wall_end_cap_score: number;
  opening_contact: boolean;
}

export interface ClassifiedLine {
  primitive_index: number;
  decision: LineRoleDecision;
  wall_score: number;
  dimension_score: number;
  excluded_by: string[];
  reason_codes: string[];
  features: LineClassificationFeatures;
}

export interface LineClassificationResult {
  lines: ClassifiedLine[];
  summary: {
    input_line_count: number;
    wall: number;
    dimension_line: number;
    unresolved: number;
    method: "annotation_supported_dimension_vs_wall_heuristic_not_validated";
  };
  diagnostics: Array<{ code: string; message: string }>;
}

export function classifyLineRoles(
  geometry: { primitives: GeometryPrimitive[] },
  text: { items?: TextAtom[]; reconstructedCandidates?: ReconstructedTextCandidate[] },
  topology: Pick<TopologyResult, "regions">,
  lineStructure: Pick<ParallelLineStructureResult, "segments"> | null | undefined,
  options?: LineClassificationOptions
): LineClassificationResult;
