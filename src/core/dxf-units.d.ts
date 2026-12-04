export type PhysicalLengthUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft';
export type DxfUnitName = 'in' | 'ft' | 'mi' | 'mm' | 'cm' | 'm' | 'km' | 'microin' | 'mil' | 'yd';

export type DxfUnitResolution =
  | { status: 'mapped'; rawCode: number; unitName: DxfUnitName; mmPerUnit: number; mappingVersion: string }
  | { status: 'unspecified'; rawCode: null | 0; mappingVersion: string }
  | { status: 'unsupported'; rawCode: number; mappingVersion: string };

/** Resolve a supported DXF $INSUNITS declaration; it is not scale verification. */
export function resolveDxfInsUnits(code: number | null): DxfUnitResolution;
/** Convert a positive explicitly-unit-labeled length to millimeters, or return null. */
export function convertDeclaredLengthToMm(value: number, unit: PhysicalLengthUnit): number | null;
