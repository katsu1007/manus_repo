export type DxfLengthDimensionType = 'linear' | 'aligned' | 'diameter' | 'radius';
export type DxfPhysicalLengthUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft';
export type DxfDimensionValueUnavailableReason =
  | 'NOT_DIMENSION'
  | 'DIMENSION_TYPE_INVALID_OR_AMBIGUOUS'
  | 'NON_LENGTH_DIMENSION_TYPE'
  | 'TEXT_OVERRIDE_MISSING'
  | 'TEXT_OVERRIDE_AMBIGUOUS'
  | 'TEXT_OVERRIDE_TOO_LONG'
  | 'MEASUREMENT_PLACEHOLDER_REQUIRES_DIMSTYLE'
  | 'FORMATTED_OVERRIDE_UNSUPPORTED'
  | 'NOT_A_LITERAL_UNIT_LABELED_LENGTH'
  | 'INVALID_VALUE_OR_UNIT';

export interface DxfDimensionValueCandidate {
  declaredValue: number;
  declaredUnit: DxfPhysicalLengthUnit;
  unitBasis: 'explicit_text_suffix';
  dimensionType: DxfLengthDimensionType;
  dimensionTypeCode: 0 | 1 | 3 | 4;
  sourceRef: { handle: string | null };
  status: 'candidate_not_scale_evidence';
}

export type DxfDimensionValueParseResult =
  | {
      candidate: DxfDimensionValueCandidate;
      reasonCode: null;
      dimensionTypeCode: number;
      measurementCad: number | null;
    }
  | {
      candidate: null;
      reasonCode: DxfDimensionValueUnavailableReason;
      dimensionTypeCode: number | null;
      measurementCad: number | null;
    };

export interface RawDxfDimensionEntity {
  type: string;
  handle?: string | null;
  raw: readonly { code: number; value: string }[];
}

/** Extracts explicit literal length values from a DXF DIMENSION text override; not scale evidence by itself. */
export function parseDxfDimensionValue(entity: RawDxfDimensionEntity): DxfDimensionValueParseResult;
