export type DetectedCadFormat = 'DXF_ASCII' | 'DXF_BINARY' | 'JWW' | 'DWG' | 'UNKNOWN';
export interface CadFormatDetection {
  format: DetectedCadFormat;
  signature: string | null;
  version: string | number | null;
}
export class CadReaderUnavailableError extends Error {
  code: 'CAD_READER_NOT_AVAILABLE';
  format: DetectedCadFormat;
}
export class UnknownCadFormatError extends Error {
  code: 'CAD_FORMAT_UNKNOWN';
  format: 'UNKNOWN';
}
export function detectCadFormat(input: ArrayBuffer | ArrayBufferView): CadFormatDetection;
