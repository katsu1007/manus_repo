const JWW_SIGNATURE = new TextEncoder().encode('JwwData.');
const BINARY_DXF_SIGNATURE = new TextEncoder().encode('AutoCAD Binary DXF\r\n\x1a\0');

function asBytes(input) {
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError('CAD input must be an ArrayBuffer or an ArrayBuffer view');
}

function startsWith(bytes, signature) {
  if (bytes.length < signature.length) return false;
  for (let i = 0; i < signature.length; i++) if (bytes[i] !== signature[i]) return false;
  return true;
}

function ascii(bytes, length = bytes.length) {
  let result = '';
  for (let i = 0; i < Math.min(bytes.length, length); i++) result += String.fromCharCode(bytes[i]);
  return result;
}

/** Detect CAD input from bytes only. File names and extensions are deliberately ignored. */
export function detectCadFormat(input) {
  const bytes = asBytes(input);

  if (startsWith(bytes, JWW_SIGNATURE)) {
    const internalVersion = bytes.length >= 12
      ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true)
      : null;
    return { format: 'JWW', signature: 'JwwData.', version: internalVersion };
  }

  const prefix6 = ascii(bytes, 6);
  if (/^AC10\d\d$/.test(prefix6)) {
    return { format: 'DWG', signature: prefix6, version: prefix6 };
  }
  if (/^(?:MC0\.0|AC[12]\.\d{1,2})$/.test(prefix6)) {
    return { format: 'DWG', signature: prefix6, version: prefix6 };
  }
  const prefix5 = ascii(bytes, 5);
  if (/^AC[12]\.\d$/.test(prefix5)) {
    return { format: 'DWG', signature: prefix5, version: prefix5 };
  }

  if (startsWith(bytes, BINARY_DXF_SIGNATURE)) {
    return { format: 'DXF_BINARY', signature: 'AutoCAD Binary DXF', version: null };
  }

  let textPrefix = ascii(bytes, 2048);
  if (textPrefix.startsWith('\u00EF\u00BB\u00BF')) textPrefix = textPrefix.slice(3);
  else textPrefix = textPrefix.replace(/^\uFEFF/, '');
  const dxfSection = /(?:^|\r?\n)\s*0\s*\r?\n\s*SECTION\s*\r?\n\s*2\s*\r?\n\s*(?:HEADER|TABLES|BLOCKS|ENTITIES)\b/i;
  if (dxfSection.test(textPrefix)) {
    return { format: 'DXF_ASCII', signature: 'DXF group-code text', version: null };
  }

  return { format: 'UNKNOWN', signature: null, version: null };
}

export class CadReaderUnavailableError extends Error {
  constructor(format) {
    super(`No reader adapter is configured for detected format ${format}.`);
    this.name = 'CadReaderUnavailableError';
    this.code = 'CAD_READER_NOT_AVAILABLE';
    this.format = format;
  }
}

export class UnknownCadFormatError extends Error {
  constructor() {
    super('Input bytes do not match a supported CAD format signature.');
    this.name = 'UnknownCadFormatError';
    this.code = 'CAD_FORMAT_UNKNOWN';
    this.format = 'UNKNOWN';
  }
}
