import type { DxfDocument, DxfEntity } from './dxf-core.js';

export interface BlockExpansionOptions {
  maxDepth?: number;
  maxEntities?: number;
}

/** A transformed annotation, never a wall/fixture primitive or physical-unit quantity.
 * Supported: XY linear/aligned dimensions under orientation-preserving similarities.
 * raw and dimensionValue on the containing entity remain SOURCE block metadata;
 * consumers must not reparse raw as transformed coordinates or scale unit literals.
 * DIMSTYLE rendering and the referenced graphic block are deliberately not expanded.
 */
export interface BlockDimensionGeometry {
  annotationOnly: true;
  coordinateSpace: 'modelspace_xy_block_transformed';
  sourceCoordinateSpace: 'block_definition_xy';
  dimensionTypeCode: 0 | 1;
  /** DXF point groups 10/11/13/14, and optional clone insertion group 12. */
  definitionPoints: {
    10: { x: number; y: number; z: number };
    11: { x: number; y: number; z: number };
    12?: { x: number; y: number; z: number };
    13: { x: number; y: number; z: number };
    14: { x: number; y: number; z: number };
  };
  rotationDeg: number;
  rotationBasis: 'group_50_or_default' | 'aligned_definition_points';
  /** null means absent in the source; no DIMSTYLE text orientation is guessed. */
  textRotationDeg: number | null;
  /** Stored group 42 scaled in CAD coordinates, never mm or recomputed from text. */
  measurementCad: number | null;
  measurementBasis: 'stored_group_42_scaled_not_physical';
  graphicBlockName: string | null;
  graphicBlockAvailable: boolean;
  graphicBlockExpanded: false;
}

export interface BlockExpandedDxfEntity extends DxfEntity {
  dimensionGeometry?: BlockDimensionGeometry;
  transformConformalScale?: number | null;
}

export interface BlockExpansionDiagnostic {
  code: string;
  message: string;
  handle?: string | null;
  blockName?: string | null;
  blockPath?: string[];
  entityType?: string;
}

export interface BlockExpansionResult {
  entities: BlockExpandedDxfEntity[];
  diagnostics: BlockExpansionDiagnostic[];
  expandedInserts: number;
  expandedEntityCount: number;
}

export function expandDxfInserts(document: DxfDocument, options?: BlockExpansionOptions): BlockExpansionResult;
