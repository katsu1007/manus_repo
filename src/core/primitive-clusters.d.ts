import type { GeometryDiagnostic, GeometryPrimitive } from './geometry.js';

export interface PrimitiveClusterSourceRef {
  primitiveIndex: number;
  handle: string | null;
  sourceType: string;
  segmentIndex: number;
  layer: string;
  blockPath: string[];
  insertHandlePath: Array<string | null>;
  insertArrayPath: Array<{ row: number; column: number }>;
}
export interface PrimitiveClusterCandidate {
  id: string;
  status: 'candidate_not_ground_truth';
  /** Native geometric bounds in drawing units, including exact arc cardinal extrema. */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  lineCount: number;
  arcCount: number;
  circleCount: number;
  /** Native primitive count; independent of any curve tessellation density. */
  primitiveCount: number;
  /** Fraction of endpoints matching a different primitive, not a confidence score.
   * Null for independent circles/full-turn arcs, which have no endpoints. */
  endpointMatchRatio: number | null;
  sourceRefs: PrimitiveClusterSourceRef[];
}
export interface PrimitiveClusterOptions {
  /** Explicit drawing-coordinate proximity; default 0. No physical units are inferred.
   * Set precisionUlps to 0 as well for strictly exact coordinate matches. */
  endpointTolerance?: number;
  /** Nonnegative safe integer; default 16. Zero disables numerical roundoff repair. */
  precisionUlps?: number;
  /** Default 3, except independent circles/full-turn arcs always remain candidates. */
  minPrimitivesPerCandidate?: number;
  /** Default 512. An oversized component fails the whole result, never truncates it. */
  maxPrimitivesPerCandidate?: number;
  /** Default 100000; caps raw input, including malformed/unsupported records. */
  maxPrimitives?: number;
  /** Default 10000. */
  maxCandidates?: number;
  /** Default 2000000; zero is allowed. Counts inter-primitive endpoint comparisons. */
  maxEndpointComparisons?: number;
}
export interface PrimitiveClusterStats {
  inputPrimitiveCount: number;
  processedPrimitiveCount: number;
  supportedPrimitiveCount: number;
  validPrimitiveCount: number;
  invalidPrimitiveCount: number;
  ignoredPrimitiveCount: number;
  inheritedGeometryDiagnosticCount: number;
  endpointComparisonCount: number;
  componentCount: number;
  smallComponentCount: number;
  oversizedComponentCount: number;
  /** Known primitives in the oversized component at the abort point; a lower bound
   * because extraction stops immediately. All output is withheld on this limit. */
  oversizedPrimitiveCount: number;
  candidateCount: number;
}
export interface PrimitiveClusterDiagnostic {
  code: string;
  message: string;
  count?: number;
  /** Primitives for which no candidate output is delivered (not only cap excess). */
  omittedPrimitiveCount?: number;
}
export interface PrimitiveClusterResult {
  /** Complete means the supported-geometry scan completed, not semantic completeness.
   * Any resource/safety failure returns incomplete with an empty candidates array. */
  status: 'complete' | 'incomplete';
  candidates: PrimitiveClusterCandidate[];
  stats: PrimitiveClusterStats;
  diagnostics: PrimitiveClusterDiagnostic[];
  notes: string[];
  options: Required<PrimitiveClusterOptions>;
  /** min(precisionUlps * EPSILON * max(abs coordinates, finite extent, 1),
   * minimum positive native primitive chord * 1e-8).
   * Zero when disabled, no open primitive chord exists, or the cap underflows. */
  numericTolerance: number;
  /** max(endpointTolerance, numericTolerance), in drawing units. */
  effectiveTolerance: number;
  /** Index cell size only. May exceed distance tolerance for safe integer cells; never broadens connections. Zero for exact hashing. */
  gridCellSize: number;
  /** An explicit tolerance takes precedence in provenance even if numerical repair dominates. */
  toleranceSource: 'exact' | 'numeric_roundoff_only' | 'explicit_drawing_units';
  semanticStatus: 'geometry_clusters_review_only_not_ground_truth';
}
export interface PrimitiveClusterGeometry {
  /** Unsupported kinds are ignored with counts/diagnostics; malformed records are skipped. */
  primitives?: Array<GeometryPrimitive | Record<string, unknown> | null>;
  /** Upstream diagnostics are flagged and counted, not resolved by clustering. */
  diagnostics?: Array<GeometryDiagnostic | Record<string, unknown>>;
}
export function findPrimitiveClusterCandidates(
  geometry?: PrimitiveClusterGeometry | null,
  options?: PrimitiveClusterOptions
): PrimitiveClusterResult;
