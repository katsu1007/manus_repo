import type { GeometryPrimitive } from "./geometry.js";
import type { ReconstructedTextCandidate, TextAtom } from "./text.js";
import type { LineClassificationResult } from "./line-classification.js";

export interface RoomSegmentationOptions {
  /** Explicit wall layer names; otherwise the layer with the most medium/long line length is used. */
  wallLayers?: string[];
  maxWallLayers?: number;
  minWallLength?: number;
  maxWallLength?: number;
  componentTolerance?: number;
  unitMergeGap?: number;
  minUnitWidth?: number;
  minUnitHeight?: number;
  /** Absolute floor area floor in CAD square units. */
  minRoomArea?: number;
  /** Additional floor-area floor as a fraction of the unit bounding-box area; default 0. */
  minRoomAreaRatio?: number;
  /** Minimum room bounding-box width/height in CAD units; default 1. */
  minRoomWidth?: number;
  minRoomHeight?: number;
  maxRooms?: number;
  maxGridCells?: number;
  gapCadUnits?: number;
  /** Blank margin around each unit's wall bounds; default 0.5 CAD units. */
  marginCadUnits?: number;
  wallThicknessCadUnits?: number;
  /** Douglas-Peucker simplification tolerance in grid cells; default 1.0. */
  vectorToleranceCells?: number;
  textCandidates?: Array<ReconstructedTextCandidate | Pick<TextAtom, "text" | "position">>;
  /** Optional line-role result; dimension lines are excluded from wall-layer scoring. */
  lineClassification?: Pick<LineClassificationResult, "lines">;
}

export interface RoomSegmentationRoom {
  id: string;
  unit_id: string;
  /** Actual vector polygon bounds, not the unit bounds. */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  area: number;
  raster_area: number;
  polygon_xy: Array<[number, number]>;
  space_type: "stair" | "toilet" | "bath" | "office" | "room" | "unknown";
  label_text: string | null;
  tags: string[];
  confidence: "review";
  reason_codes: string[];
}

export interface RoomSegmentationUnit {
  id: string;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  wall_line_count: number;
  grid: { width: number; height: number; cellSize: number };
  room_count: number;
}

export interface RoomSegmentationResult {
  rooms: RoomSegmentationRoom[];
  units: RoomSegmentationUnit[];
  wallLayers: string[];
  summary: {
    wall_layer_count: number;
    wall_line_count: number;
    unit_count: number;
    room_count: number;
    total_room_area: number;
    method: "raster_gap_closed_review_only";
  };
  diagnostics: Array<{ code: string; message: string }>;
}

export function selectWallLayers(
  geometry: { primitives: GeometryPrimitive[] },
  options?: Pick<RoomSegmentationOptions, "minWallLength" | "maxWallLength" | "maxWallLayers" | "lineClassification">
): { layers: string[]; ranked: Array<{ layer: string; score: number; line_count: number }>; diagnostics: Array<{ code: string; message: string }> };

export function segmentRooms(
  geometry: { primitives: GeometryPrimitive[] },
  options?: RoomSegmentationOptions
): RoomSegmentationResult;
