const MAPPING_VERSION = 'autodesk-insunits-building-v1';

// Construction-relevant DXF INSUNITS codes only (Autodesk code 1–10).
// Version-dependent code 21 and less relevant codes 11–20 remain unsupported.
// Source: https://help.autodesk.com/view/ACDLTM/2026/ENU/?caas=caas/documentation/ACDLT/2014/ENU/files/GUID-A58A87BB-482B-4042-A00A-EEF55A2B4FD8-htm.html
// Autodesk documents INSUNITS as insertion scaling metadata, not proof that
// existing model-space coordinates were authored in the declared unit.
const DXF_UNITS = new Map([
  [1,  { unitName: 'in', mmPerUnit: 25.4 }],
  [2,  { unitName: 'ft', mmPerUnit: 304.8 }],
  [3,  { unitName: 'mi', mmPerUnit: 1_609_344 }],
  [4,  { unitName: 'mm', mmPerUnit: 1 }],
  [5,  { unitName: 'cm', mmPerUnit: 10 }],
  [6,  { unitName: 'm', mmPerUnit: 1_000 }],
  [7,  { unitName: 'km', mmPerUnit: 1_000_000 }],
  [8,  { unitName: 'microin', mmPerUnit: 0.0000254 }],
  [9,  { unitName: 'mil', mmPerUnit: 0.0254 }],
  [10, { unitName: 'yd', mmPerUnit: 914.4 }]
]);

const PHYSICAL_LENGTH_MM = Object.freeze({
  mm: 1,
  cm: 10,
  m: 1_000,
  in: 25.4,
  ft: 304.8
});

/**
 * Resolve a supported DXF $INSUNITS value to a declared millimeter factor.
 * This describes the file's declaration; it does not verify actual geometry.
 */
export function resolveDxfInsUnits(code) {
  if (code === null || code === 0) {
    return { status: 'unspecified', rawCode: code, mappingVersion: MAPPING_VERSION };
  }
  if (!Number.isSafeInteger(code) || code < 0) {
    return { status: 'unsupported', rawCode: code, mappingVersion: MAPPING_VERSION };
  }
  const unit = DXF_UNITS.get(code);
  if (!unit) return { status: 'unsupported', rawCode: code, mappingVersion: MAPPING_VERSION };
  return { status: 'mapped', rawCode: code, ...unit, mappingVersion: MAPPING_VERSION };
}

/** Convert a finite positive explicitly-declared length to millimeters. */
export function convertDeclaredLengthToMm(value, unit) {
  if (!Number.isFinite(value) || value <= 0 || typeof unit !== 'string' || !Object.hasOwn(PHYSICAL_LENGTH_MM, unit)) return null;
  const factor = PHYSICAL_LENGTH_MM[unit];
  const result = value * factor;
  return Number.isFinite(result) && result > 0 ? result : null;
}
