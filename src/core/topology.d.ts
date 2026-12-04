export interface TopologyRegion {
  id: string;
  polygon_xy: number[][];
  area: number;
  perimeter: number;
  boundary_entity_refs: Array<{
    sourceIndex: number;
    handle: string | null;
    layer: string;
    sourceType: string;
    segmentIndex: number;
    blockPath: string[];
    insertHandlePath: Array<string | null>;
    insertArrayPath: Array<{ row: number; column: number }>;
    curveApproximation: boolean;
  }>;
  status: "candidate_not_ground_truth";
}
export interface TopologyNodingCategory {
  sourceType: "LINE" | "LWPOLYLINE" | "OTHER";
  origin: "direct" | "block";
}
export interface TopologyNodingStatistics {
  traversalComplete: boolean;
  totals: {
    inputLines: number;
    pairVisits: number;
    overlappingBoxChecks: number;
    splitParameterInsertions: number;
    gridCellReferences: number;
    wideSegments: number;
    finalSplitPoints: number;
    outputSegments: number;
  };
  sourceGroups: Array<TopologyNodingCategory & {
    inputLines: number;
    wideSegments: number;
    gridCellReferences: number;
    finalSplitPoints: number;
    outputSegments: number;
  }>;
  pairGroups: Array<{
    first: TopologyNodingCategory;
    second: TopologyNodingCategory;
    pairVisits: number;
    overlappingBoxChecks: number;
    pairsWithSplitParameters: number;
    splitParameterInsertions: number;
  }>;
}
export interface TopologyResult {
  regions: TopologyRegion[];
  diagnostics: Array<{ code: string; message?: string; count?: number; handle?: string | null; statistics?: TopologyNodingStatistics }>;
  graph: { inputLines: number; nodes: number; edges: number; directedEdges?: number };
}
export function findClosedRegions(
  geometry: { primitives: unknown[] },
  options?: {
    snapTolerance?: number;
    minArea?: number;
    maxEdges?: number;
    maxFaces?: number;
    /** Maximum positive-tolerance endpoint comparisons; default 2,000,000.
     * Exhaustion returns an empty topology with SNAP_ENDPOINT_CHECK_LIMIT_EXCEEDED.
     * Exact (zero-tolerance) hashing does not consume this budget. */
    maxSnapEndpointChecks?: number;
    nodeIntersections?: boolean;
    maxIntersectionChecks?: number;
    maxNodedSegments?: number;
    maxGridCellReferences?: number;
    maxBroadphasePairVisits?: number;
    curveTolerance?: number;
    maxCurveSegments?: number;
    maxCurveEndpointChecks?: number;
  }
): TopologyResult;
