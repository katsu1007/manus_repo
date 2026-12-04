import type { DxfDimensionValueParseResult } from './dxf-dimension-values.js';

export interface RawPair { code: number; value: string }
export interface DxfEntity {
  type: string;
  section: string;
  layer: string;
  handle: string | null;
  colorIndex: number | null;
  lineType: string | null;
  lineWeight: number | null;
  extrusion: { x: number; y: number; z: number };
  raw: RawPair[];
  start?: { x: number; y: number; z: number } | null;
  end?: { x: number; y: number; z: number } | null;
  center?: { x: number; y: number; z: number } | null;
  majorAxis?: { x: number; y: number; z: number } | null;
  radius?: number | null;
  ratio?: number | null;
  startParam?: number | null;
  endParam?: number | null;
  startAngle?: number | null;
  endAngle?: number | null;
  point?: { x: number; y: number; z: number } | null;
  text?: string;
  textChunks?: Array<{ code: number; value: string }>;
  insert?: { x: number; y: number; z: number } | null;
  align?: { x: number; y: number; z: number } | null;
  height?: number | null;
  rotation?: number | null;
  widthFactor?: number | null;
  width?: number | null;
  horizontalJustification?: number;
  verticalJustification?: number;
  attachmentPoint?: number;
  style?: string;
  blockName?: string | null;
  scale?: { x: number; y: number; z: number };
  columns?: number;
  rows?: number;
  columnSpacing?: number;
  rowSpacing?: number;
  transformedStartAngleRad?: number;
  transformedSweepRad?: number;
  blockPath?: string[];
  insertHandlePath?: Array<string | null>;
  insertArrayPath?: Array<{ row: number; column: number }>;
  points?: Array<{ x: number | null; y: number | null; bulge: number; startWidth: number | null; endWidth: number | null }>;
  closed?: boolean;
  elevation?: number | null;
  vertexCount?: number | null;
  dimensionValue?: DxfDimensionValueParseResult;
}
export interface DxfDocument {
  format: "DXF_ASCII";
  header: {
    acadVersion: string | null;
    codePage: string | null;
    detectedTextEncoding?: string;
    unitsCode: number | null;
    measurement: number | null;
    raw: Record<string, string>;
  };
  layers: Array<{ name: string; flags: number; colorIndex: number | null; lineType: string; lineWeight: number | null; plot: number | null; raw: RawPair[] }>;
  entities: DxfEntity[];
  blocks: Array<{ name: string; layer: string; base: { x: number; y: number; z: number } | null; entities: DxfEntity[] }>;
  counts: Record<string, number>;
  byLayer: Record<string, number>;
  rawOnly: Array<{ type: string; handle: string | null; layer: string }>;
  unsupported: Array<{ type: string; handle: string | null; layer: string }>;
  diagnostics: Array<{ code: string; severity: string; count?: number }>;
  sourcePairCount: number;
  readerVersion: string;
}
export function parseGroupPairs(text: string): RawPair[];
export function decodeDxfBuffer(buffer: ArrayBuffer | Uint8Array, encoding?: string): DxfDocument;
export function parseDxfText(text: string): DxfDocument;
