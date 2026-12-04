import { parseDxfDimensionValue } from './dxf-dimension-values.js';

/* KAKU Vector Intelligence Engine — original DXF ASCII reader scaffold.
 * No third-party parser dependency. This is intentionally conservative and
 * does not claim full DXF conformance. Unsupported records are preserved.
 */
const KNOWN_ENTITY_TYPES = new Set([
  'LINE','ARC','CIRCLE','POINT','LWPOLYLINE','POLYLINE','VERTEX','SEQEND',
  'TEXT','MTEXT','INSERT','ATTRIB','SOLID','TRACE','ELLIPSE','SPLINE',
  'DIMENSION','LEADER','HATCH','RAY','XLINE'
]);
const DECODED_ENTITY_TYPES = new Set([
  'LINE','ARC','CIRCLE','ELLIPSE','POINT','LWPOLYLINE','TEXT','MTEXT','INSERT'
]);

function finiteNumber(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function parseGroupPairs(text) {
  if (typeof text !== 'string') throw new TypeError('DXF input must be decoded text');
  if (text.includes('\0')) throw new Error('Binary DXF is not supported by this reader');
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  while (lines.length && lines.at(-1) === '') lines.pop();
  if (lines.length % 2 !== 0) throw new Error(`Malformed DXF: expected code/value pairs, got ${lines.length} lines`);
  const pairs = [];
  for (let i = 0; i < lines.length; i += 2) {
    const codeText = lines[i].trim();
    if (!/^-?\d+$/.test(codeText)) throw new Error(`Malformed DXF group code at line ${i + 1}`);
    pairs.push({ code: Number(codeText), value: lines[i + 1].trimEnd() });
  }
  return pairs;
}

const CODE_PAGE_ENCODINGS = new Map([
  ['ANSI_932', 'shift_jis'], ['ANSI_936', 'gbk'], ['ANSI_949', 'euc-kr'], ['ANSI_950', 'big5'],
  ['ANSI_874', 'windows-874'], ['ANSI_1250', 'windows-1250'], ['ANSI_1251', 'windows-1251'],
  ['ANSI_1252', 'windows-1252'], ['ANSI_1253', 'windows-1253'], ['ANSI_1254', 'windows-1254'],
  ['ANSI_1255', 'windows-1255'], ['ANSI_1256', 'windows-1256'], ['ANSI_1257', 'windows-1257'],
  ['ANSI_1258', 'windows-1258']
]);

function declaredCodePage(bytes) {
  const ascii = new TextDecoder('windows-1252').decode(bytes);
  return ascii.match(/(?:^|\r?\n)\s*9\s*\r?\n\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n([^\r\n]+)/i)?.[1]?.trim() ?? null;
}

export function decodeDxfBuffer(buffer, encoding = 'auto') {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const codePage = declaredCodePage(bytes);
  let selectedEncoding = encoding;
  if (encoding === 'auto') {
    const hasUtf8Bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    if (hasUtf8Bom) selectedEncoding = 'utf-8';
    else {
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        selectedEncoding = 'utf-8';
      } catch {
        selectedEncoding = CODE_PAGE_ENCODINGS.get(codePage?.toUpperCase()) ?? 'shift_jis';
      }
    }
  }
  const decoder = new TextDecoder(selectedEncoding, { fatal: false });
  const document = parseDxfText(decoder.decode(bytes));
  document.header.detectedTextEncoding = selectedEncoding;
  if (encoding === 'auto' && selectedEncoding === 'utf-8' && codePage
      && !/^ANSI_65001$|^UTF-?8$/i.test(codePage)
      && bytes.some(byte => byte >= 0x80)) {
    document.diagnostics.push({ code: 'DXF_CODEPAGE_DECLARATION_MISMATCH', severity: 'warning' });
  }
  return document;
}

function recordsInSection(pairs, start) {
  const records = [];
  let current = null;
  let i = start;
  for (; i < pairs.length; i++) {
    const p = pairs[i];
    if (p.code === 0 && p.value === 'ENDSEC') {
      if (current) records.push(current);
      return { records, next: i + 1 };
    }
    if (p.code === 0) {
      if (current) records.push(current);
      current = { type: p.value, fields: [] };
    } else if (current) current.fields.push(p);
  }
  throw new Error('Malformed DXF: missing ENDSEC');
}

function value(fields, code) { return fields.find(p => p.code === code)?.value; }
function values(fields, code) { return fields.filter(p => p.code === code).map(p => p.value); }
function number(fields, code) { return finiteNumber(value(fields, code)); }
function vec(fields, xCode, yCode, zCode = null) {
  const x = number(fields, xCode), y = number(fields, yCode);
  const z = zCode === null ? 0 : number(fields, zCode);
  return x === null || y === null ? null : { x, y, z: z ?? 0 };
}
function decodeRecord(record, section) {
  const f = record.fields;
  const base = {
    type: record.type,
    section,
    layer: value(f, 8) ?? '0',
    handle: value(f, 5) ?? null,
    colorIndex: number(f, 62),
    lineType: value(f, 6) ?? null,
    lineWeight: number(f, 370),
    extrusion: vec(f, 210, 220, 230) ?? { x: 0, y: 0, z: 1 },
    raw: f
  };
  switch (record.type) {
    case 'LINE': return { ...base, start: vec(f, 10, 20, 30), end: vec(f, 11, 21, 31) };
    case 'CIRCLE': return { ...base, center: vec(f, 10, 20, 30), radius: number(f, 40) };
    case 'ARC': return { ...base, center: vec(f, 10, 20, 30), radius: number(f, 40), startAngle: number(f, 50), endAngle: number(f, 51) };
    case 'ELLIPSE': return { ...base, center: vec(f, 10, 20, 30), majorAxis: vec(f, 11, 21, 31), ratio: number(f, 40), startParam: number(f, 41), endParam: number(f, 42) };
    case 'POINT': return { ...base, point: vec(f, 10, 20, 30) };
    case 'TEXT': return { ...base, text: value(f, 1) ?? '', insert: vec(f, 10, 20, 30), align: vec(f, 11, 21, 31), height: number(f, 40), rotation: number(f, 50), widthFactor: number(f, 41), horizontalJustification: number(f, 72) ?? 0, verticalJustification: number(f, 73) ?? 0, style: value(f, 7) ?? 'STANDARD' };
    case 'MTEXT': return { ...base, textChunks: f.filter(p => p.code === 1 || p.code === 3).map(p => ({ code: p.code, value: p.value })), insert: vec(f, 10, 20, 30), height: number(f, 40), width: number(f, 41), rotation: number(f, 50), attachmentPoint: number(f, 71) ?? 1, style: value(f, 7) ?? 'STANDARD' };
    case 'INSERT': return { ...base, blockName: value(f, 2) ?? null, insert: vec(f, 10, 20, 30), scale: { x: number(f, 41) ?? 1, y: number(f, 42) ?? 1, z: number(f, 43) ?? 1 }, rotation: number(f, 50) ?? 0, columns: number(f, 70) ?? 1, rows: number(f, 71) ?? 1, columnSpacing: number(f, 44) ?? 0, rowSpacing: number(f, 45) ?? 0 };
    case 'DIMENSION': return { ...base, dimensionValue: parseDxfDimensionValue({ type: record.type, handle: base.handle, raw: f }) };
    case 'LWPOLYLINE': {
      const points = [];
      let current = null;
      for (const p of f) {
        if (p.code === 10) {
          if (current) points.push(current);
          current = { x: finiteNumber(p.value), y: null, bulge: 0, startWidth: null, endWidth: null };
        } else if (current && p.code === 20) current.y = finiteNumber(p.value);
        else if (current && p.code === 40) current.startWidth = finiteNumber(p.value);
        else if (current && p.code === 41) current.endWidth = finiteNumber(p.value);
        else if (current && p.code === 42) current.bulge = finiteNumber(p.value) ?? 0;
      }
      if (current) points.push(current);
      return { ...base, points, closed: ((number(f, 70) ?? 0) & 1) === 1, elevation: number(f, 38), vertexCount: number(f, 90) };
    }
    default: return base;
  }
}

function parseLayers(records) {
  return records.filter(r => r.type === 'LAYER').map(r => ({
    name: value(r.fields, 2) ?? '0', flags: number(r.fields, 70) ?? 0,
    colorIndex: number(r.fields, 62), lineType: value(r.fields, 6) ?? 'CONTINUOUS',
    lineWeight: number(r.fields, 370), plot: number(r.fields, 290), raw: r.fields
  }));
}

export function parseDxfText(text) {
  const pairs = parseGroupPairs(text);
  const sections = new Map();
  let i = 0;
  while (i < pairs.length) {
    if (pairs[i].code === 0 && pairs[i].value === 'SECTION') {
      const namePair = pairs[i + 1];
      if (!namePair || namePair.code !== 2) throw new Error('Malformed DXF: SECTION without name');
      const parsed = recordsInSection(pairs, i + 2);
      sections.set(namePair.value, parsed.records);
      i = parsed.next;
    } else i++;
  }
  if (!sections.size) throw new Error('Malformed DXF: no sections found');

  const headerSectionStart = pairs.findIndex((p, idx) => p.code === 2 && p.value === 'HEADER' && pairs[idx - 1]?.value === 'SECTION');
  const header = {};
  if (headerSectionStart >= 0) {
    for (let j = headerSectionStart + 1; j < pairs.length && !(pairs[j].code === 0 && pairs[j].value === 'ENDSEC'); j++) {
      if (pairs[j].code === 9 && pairs[j + 1]) header[pairs[j].value] = pairs[j + 1].value;
    }
  }
  const decodedHeader = {
    acadVersion: header.$ACADVER ?? null, codePage: header.$DWGCODEPAGE ?? null,
    unitsCode: finiteNumber(header.$INSUNITS), measurement: finiteNumber(header.$MEASUREMENT), raw: header
  };

  const layers = parseLayers(sections.get('TABLES') ?? []);
  const entities = (sections.get('ENTITIES') ?? []).map(r => decodeRecord(r, 'ENTITIES'));
  const blockRecords = sections.get('BLOCKS') ?? [];
  const blocks = [];
  let active = null;
  for (const r of blockRecords) {
    if (r.type === 'BLOCK') {
      if (active) blocks.push(active);
      active = { name: value(r.fields, 2) ?? value(r.fields, 3) ?? '', layer: value(r.fields, 8) ?? '0', base: vec(r.fields, 10, 20, 30), entities: [] };
    } else if (r.type === 'ENDBLK') {
      if (active) blocks.push(active);
      active = null;
    } else if (active) active.entities.push(decodeRecord(r, 'BLOCKS'));
  }
  if (active) blocks.push(active);

  const counts = {}, byLayer = {}, unsupported = [], rawOnly = [];
  for (const e of entities) {
    counts[e.type] = (counts[e.type] ?? 0) + 1;
    byLayer[e.layer] = (byLayer[e.layer] ?? 0) + 1;
    if (!KNOWN_ENTITY_TYPES.has(e.type)) unsupported.push({ type: e.type, handle: e.handle, layer: e.layer });
    else if (!DECODED_ENTITY_TYPES.has(e.type)) rawOnly.push({ type: e.type, handle: e.handle, layer: e.layer });
  }
  const diagnostics = [];
  if (!decodedHeader.acadVersion) diagnostics.push({ code: 'HEADER_ACADVER_MISSING', severity: 'warning' });
  if (decodedHeader.unitsCode === null || decodedHeader.unitsCode === 0) diagnostics.push({ code: 'UNITS_UNSPECIFIED', severity: 'warning' });
  if (unsupported.length) diagnostics.push({ code: 'UNSUPPORTED_ENTITIES', severity: 'warning', count: unsupported.length });
  if (rawOnly.length) diagnostics.push({ code: 'RAW_ONLY_ENTITIES', severity: 'warning', count: rawOnly.length });
  if (!entities.length) diagnostics.push({ code: 'MODELSPACE_EMPTY', severity: 'warning' });

  return {
    format: 'DXF_ASCII', header: decodedHeader, layers, entities, blocks,
    counts, byLayer, rawOnly, unsupported, diagnostics,
    sourcePairCount: pairs.length, readerVersion: '0.1.0'
  };
}
