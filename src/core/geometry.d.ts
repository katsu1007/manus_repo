import type { DxfDocument } from "./dxf-core.js";

export interface Point2 { x: number; y: number }
export interface PrimitiveSourceContext {
  blockPath: string[];
  insertHandlePath: Array<string | null>;
  insertArrayPath: Array<{ row: number; column: number }>;
  coordinateSpace: "entity_xy_untransformed" | "modelspace_xy_block_transformed";
}
export interface LinePrimitive extends PrimitiveSourceContext {
  kind: "line";
  sourceType: "LINE" | "LWPOLYLINE";
  handle: string | null;
  layer: string;
  segmentIndex: number;
  start: Point2;
  end: Point2;
}
export interface ArcPrimitive extends PrimitiveSourceContext {
  kind: "arc";
  sourceType: "ARC" | "LWPOLYLINE";
  handle: string | null;
  layer: string;
  segmentIndex: number;
  center: Point2;
  radius: number;
  startAngleRad: number;
  sweepRad: number;
  endAngleRad: number;
}
export interface CirclePrimitive extends PrimitiveSourceContext {
  kind: "circle";
  sourceType: "CIRCLE";
  handle: string | null;
  layer: string;
  center: Point2;
  radius: number;
}
export interface PointPrimitive extends PrimitiveSourceContext {
  kind: "point";
  sourceType: "POINT";
  handle: string | null;
  layer: string;
  point: Point2;
}
export type GeometryPrimitive = LinePrimitive | ArcPrimitive | CirclePrimitive | PointPrimitive;
export interface GeometryDiagnostic {
  code: string;
  message: string;
  handle: string | null;
  entityType: string;
  layer: string;
}
export function bulgeToArc(start: Point2, end: Point2, bulge: number): {
  center: Point2; radius: number; startAngleRad: number; sweepRad: number; endAngleRad: number;
} | null;
export function normalizeDxfGeometry(document: DxfDocument, options?: {
  expandBlocks?: boolean;
  blockOptions?: { maxDepth?: number; maxEntities?: number };
}): {
  primitives: GeometryPrimitive[];
  diagnostics: GeometryDiagnostic[];
  primitiveCounts: Record<string, number>;
};
