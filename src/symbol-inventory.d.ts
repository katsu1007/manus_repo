export interface SymbolInventoryPoint {
  x: number;
  y: number;
}

export interface SymbolInventoryBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface SymbolInventoryRegion {
  id: string;
  name: string;
  polygon_xy: number[][];
}

export interface SymbolInventoryRegionInput {
  id?: string;
  name?: string;
  polygon_xy?: number[][];
  bounds?: SymbolInventoryBounds;
}

export interface SymbolInventoryPrimitive {
  kind: 'line' | 'arc' | 'circle' | string;
  layer?: string;
  start?: SymbolInventoryPoint;
  end?: SymbolInventoryPoint;
  center?: SymbolInventoryPoint;
  radius?: number;
  [key: string]: unknown;
}

export interface SymbolInventoryTextCandidate {
  text: string;
  position?: SymbolInventoryPoint;
  layer?: string;
  [key: string]: unknown;
}

export interface SymbolInventoryFeatures {
  width: number;
  height: number;
  minDimension: number;
  maxDimension: number;
  aspectRatio: number | null;
  lineCount: number;
  arcCount: number;
  circleCount: number;
  diagonalCount: number;
  horizontalCount: number;
  verticalCount: number;
  innerCircleCount: number;
  closed: boolean;
  bounds: SymbolInventoryBounds;
}

export interface SymbolInventoryNearbyText {
  text: string;
  position: SymbolInventoryPoint;
  layer: string | null;
}

export interface SymbolInventorySymbol {
  id: string;
  family_id: string | null;
  region_id: string;
  region_name: string;
  bounds: SymbolInventoryBounds;
  center: SymbolInventoryPoint;
  width_mm: number;
  height_mm: number;
  layer: string;
  layers: string[];
  primitive_count: number;
  primitive_indices: number[];
  primitive_kinds: { line: number; arc: number; circle: number };
  features: SymbolInventoryFeatures;
  proposed_name: string;
  category: string;
  confidence: 'high' | 'medium' | 'low' | 'ambiguous' | 'unknown';
  rule_id: string | null;
  family_key?: string | null;
  reason: string;
  status: string;
  nearby_text: SymbolInventoryNearbyText[];
  confirmed_name?: string | null;
  confirmed_source?: string | null;
  confirmed_note?: string | null;
}

export interface SymbolInventoryFamily {
  id: string;
  signature: string;
  proposed_name: string;
  category: string;
  confidence: 'high' | 'medium' | 'low' | 'ambiguous' | 'unknown';
  reason: string;
  family_key?: string | null;
  width_mm: number;
  height_mm: number;
  count: number;
  region_ids: string[];
  instance_ids: string[];
  representative_symbol_id: string;
  variants: Array<{ primitive_count: number; count: number }>;
  confirmed_name?: string | null;
  confirmed_source?: string | null;
  confirmed_note?: string | null;
  status?: string;
}

export interface SymbolInventoryOptions {
  regions: SymbolInventoryRegionInput[];
  symbolLayers?: string[];
  textCandidates?: SymbolInventoryTextCandidate[];
  maxPrimitives?: number;
  maxSymbols?: number;
  maxSymbolWidth?: number;
  maxSymbolHeight?: number;
  clusterGap?: number;
  endpointTolerance?: number;
  minPrimitives?: number;
  separateByLayer?: boolean;
}

export interface SymbolInventoryStats {
  inputPrimitiveCount: number;
  candidatePrimitiveCount: number;
  accountedPrimitiveCount: number;
  unassignedPrimitiveCount: number;
  symbolCount: number;
  familyCount: number;
  regionCount: number;
  regionsWithSymbols: number;
  unknownFamilyCount: number;
  unknownSymbolCount: number;
  skippedOutsidePrimitiveCount: number;
  skippedLayerPrimitiveCount: number;
  skippedSizePrimitiveCount: number;
  skippedInvalidPrimitiveCount: number;
  skippedDegenerateSymbolCount: number;
  skippedDegeneratePrimitiveCount: number;
}

export interface SymbolInventoryResult {
  status: 'review_only_symbol_inventory_not_ground_truth';
  regions: SymbolInventoryRegion[];
  symbols: SymbolInventorySymbol[];
  families: SymbolInventoryFamily[];
  stats: SymbolInventoryStats;
  diagnostics: Array<{ code: string; message?: string; count?: number; maxSymbols?: number }>;
  settings: {
    maxPrimitives: number;
    maxSymbols: number;
    maxSymbolWidth: number;
    maxSymbolHeight: number;
    clusterGap: number;
    endpointTolerance: number;
    minPrimitives: number;
    separateByLayer: boolean;
    symbolLayers: string[] | null;
  };
  note: string;
}

export function buildSymbolInventory(
  geometry: { primitives?: SymbolInventoryPrimitive[] },
  options: SymbolInventoryOptions
): SymbolInventoryResult;
