const MAX_OVERRIDE_LENGTH = 256;
const LENGTH_DIMENSION_TYPES = new Map([[0, 'linear'], [1, 'aligned'], [3, 'diameter'], [4, 'radius']]);
const UNIT_ALIASES = new Map([
  ['mm', 'mm'], ['millimeter', 'mm'], ['millimeters', 'mm'], ['millimetre', 'mm'], ['millimetres', 'mm'],
  ['cm', 'cm'], ['centimeter', 'cm'], ['centimeters', 'cm'], ['centimetre', 'cm'], ['centimetres', 'cm'],
  ['m', 'm'], ['meter', 'm'], ['meters', 'm'], ['metre', 'm'], ['metres', 'm'],
  ['in', 'in'], ['inch', 'in'], ['inches', 'in'], ['"', 'in'],
  ['ft', 'ft'], ['foot', 'ft'], ['feet', 'ft'], ["'", 'ft']
]);
const UNIT_PATTERN = [...UNIT_ALIASES.keys()]
  .filter(unit => unit.length > 1)
  .sort((a, b) => b.length - a.length)
  .map(unit => unit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');
const VALUE_WITH_UNIT = new RegExp(`^([+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+))\\s*(${UNIT_PATTERN}|m|["'])$`, 'i');

function finiteNumber(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
function unavailable(reasonCode, dimensionTypeCode, measurementCad) {
  return { candidate: null, reasonCode, dimensionTypeCode, measurementCad };
}

/**
 * Decode only a literal positive length followed by an explicit physical-unit suffix.
 * Does not interpret DIMENSION measurement group 42 as a physical-unit value.
 * Raw text and CAD handles are never copied into diagnostics or candidate values.
 */
export function parseDxfDimensionValue(entity) {
  if (!entity || typeof entity !== 'object' || !Array.isArray(entity.raw)) {
    throw new TypeError('A DXF entity with raw group-code fields is required');
  }
  for (let index = 0; index < entity.raw.length; index++) {
    const field = entity.raw[index];
    if (!field || !Number.isSafeInteger(field.code) || typeof field.value !== 'string') {
      throw new TypeError('DXF raw fields must contain integer codes and string values');
    }
  }
  if (entity.type !== 'DIMENSION') return unavailable('NOT_DIMENSION', null, null);

  const typeFlagsValues = [];
  const rawMeasurement = [];
  const textValues = [];
  for (const field of entity.raw) {
    if (field.code === 70) typeFlagsValues.push(field.value);
    else if (field.code === 42) rawMeasurement.push(field.value);
    else if (field.code === 1) textValues.push(field.value);
  }
  const typeFlags = typeFlagsValues.length === 1 ? finiteNumber(typeFlagsValues[0]) : null;
  const dimensionTypeCode = Number.isSafeInteger(typeFlags) && typeFlags >= 0 ? typeFlags & 7 : null;
  const parsedMeasurement = rawMeasurement.length === 1 ? finiteNumber(rawMeasurement[0]) : null;
  const measurementCad = parsedMeasurement !== null && parsedMeasurement > 0 ? parsedMeasurement : null;

  if (dimensionTypeCode === null) return unavailable('DIMENSION_TYPE_INVALID_OR_AMBIGUOUS', null, measurementCad);
  const dimensionType = LENGTH_DIMENSION_TYPES.get(dimensionTypeCode);
  if (!dimensionType) return unavailable('NON_LENGTH_DIMENSION_TYPE', dimensionTypeCode, measurementCad);

  if (textValues.length === 0) return unavailable('TEXT_OVERRIDE_MISSING', dimensionTypeCode, measurementCad);
  if (textValues.length !== 1) return unavailable('TEXT_OVERRIDE_AMBIGUOUS', dimensionTypeCode, measurementCad);
  if (textValues[0].length > MAX_OVERRIDE_LENGTH) return unavailable('TEXT_OVERRIDE_TOO_LONG', dimensionTypeCode, measurementCad);
  const text = textValues[0].normalize('NFKC').trim();
  if (text.length > MAX_OVERRIDE_LENGTH) return unavailable('TEXT_OVERRIDE_TOO_LONG', dimensionTypeCode, measurementCad);
  if (text.includes('<>')) return unavailable('MEASUREMENT_PLACEHOLDER_REQUIRES_DIMSTYLE', dimensionTypeCode, measurementCad);
  if (text.includes('\\') || /[{}]/.test(text)) return unavailable('FORMATTED_OVERRIDE_UNSUPPORTED', dimensionTypeCode, measurementCad);

  const match = VALUE_WITH_UNIT.exec(text);
  if (!match) return unavailable('NOT_A_LITERAL_UNIT_LABELED_LENGTH', dimensionTypeCode, measurementCad);
  const declaredValue = Number(match[1]);
  const rawUnit = match[2].toLowerCase();
  const declaredUnit = UNIT_ALIASES.get(rawUnit);
  if (!Number.isFinite(declaredValue) || declaredValue <= 0 || !declaredUnit) {
    return unavailable('INVALID_VALUE_OR_UNIT', dimensionTypeCode, measurementCad);
  }

  return {
    candidate: {
      declaredValue,
      declaredUnit,
      unitBasis: 'explicit_text_suffix',
      dimensionType,
      dimensionTypeCode,
      sourceRef: { handle: typeof entity.handle === 'string' && entity.handle.length <= 64 ? entity.handle : null },
      status: 'candidate_not_scale_evidence'
    },
    reasonCode: null,
    dimensionTypeCode,
    measurementCad
  };
}
