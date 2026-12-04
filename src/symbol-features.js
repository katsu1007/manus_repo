const ENDPOINT_TOLERANCE_MM = 45;
const SHORT_SEGMENT_MM = 80;
const INNER_INSET_MM = 45;
const MIN_INNER_SEGMENTS = 6;
const MIN_INNER_DIMENSION_MM = 80;
const DEFAULT_MAX_BLOCK_ENTITIES = 512;
const DEFAULT_MAX_CURVE_SEGMENTS = 50_000;
const DEFAULT_CURVE_CHORD_MM = 40;
const EPS = 1e-9;

function finitePoint(p) { return !!p && Number.isFinite(p.x) && Number.isFinite(p.y); }
function distance(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }
function samePoint(a, b) { return distance(a, b) <= EPS; }
function validPositive(value) { return Number.isFinite(value) && value > 0; }
function point(x, y) { return { x, y }; }

function bulgeArc(a, b, bulge) {
  const chord = distance(a, b);
  if (!(chord > EPS) || !Number.isFinite(bulge) || Math.abs(bulge) < EPS) return null;
  const sweepRad = 4 * Math.atan(bulge);
  const radius = chord * (1 + bulge * bulge) / (4 * Math.abs(bulge));
  const offset = chord * (1 - bulge * bulge) / (4 * bulge);
  const mid = point((a.x + b.x) / 2, (a.y + b.y) / 2);
  const left = point(-(b.y - a.y) / chord, (b.x - a.x) / chord);
  const center = point(mid.x + left.x * offset, mid.y + left.y * offset);
  return { center, radius, startAngleRad: Math.atan2(a.y - center.y, a.x - center.x), sweepRad };
}

function arcSweep(startDeg, endDeg) {
  let sweep = (endDeg - startDeg) % 360;
  if (sweep <= 0) sweep += 360;
  return sweep * Math.PI / 180;
}

function paramSweep(start, end) {
  let sweep = (end - start) % (Math.PI * 2);
  if (sweep <= 0) sweep += Math.PI * 2;
  return sweep;
}

function collectSegments(block, unitScaleToMm, limits) {
  const entities = block?.entities;
  if (!Array.isArray(entities) || !entities.length) return { status: 'no_geometry', segments: [], ignoredAnnotations: 0 };
  if (entities.length > limits.maxBlockEntities) return { status: 'entity_limit_exceeded', segments: [], ignoredAnnotations: 0 };
  const segments = [];
  let ignoredAnnotations = 0;
  const scalePoint = p => point(p.x * unitScaleToMm, p.y * unitScaleToMm);
  const addLine = (a, b, sourceType, straight = true) => {
    if (!finitePoint(a) || !finitePoint(b)) return false;
    const len = distance(a, b);
    if (!(len > EPS)) return true;
    segments.push({ a, b, len, sourceType, straight });
    return segments.length <= limits.maxCurveSegments;
  };
  const addArc = (center, radius, startAngleRad, sweepRad, sourceType, minSegments = 1) => {
    if (!finitePoint(center) || !validPositive(radius) || !Number.isFinite(startAngleRad) || !Number.isFinite(sweepRad) || Math.abs(sweepRad) < EPS) return false;
    const arcLength = Math.abs(radius * sweepRad);
    const count = Math.max(minSegments, Math.ceil(arcLength / limits.curveChordMm));
    if (!Number.isSafeInteger(count) || count > limits.maxCurveSegments || segments.length + count > limits.maxCurveSegments) return false;
    let prior = point(center.x + radius * Math.cos(startAngleRad), center.y + radius * Math.sin(startAngleRad));
    for (let i = 1; i <= count; i++) {
      const angle = startAngleRad + sweepRad * i / count;
      const next = i === count
        ? point(center.x + radius * Math.cos(startAngleRad + sweepRad), center.y + radius * Math.sin(startAngleRad + sweepRad))
        : point(center.x + radius * Math.cos(angle), center.y + radius * Math.sin(angle));
      if (!addLine(prior, next, sourceType, false)) return false;
      prior = next;
    }
    return true;
  };

  for (const entity of entities) {
    if (entity.type === 'TEXT' || entity.type === 'MTEXT' || entity.type === 'POINT') {
      ignoredAnnotations++;
      continue;
    }
    if (entity.type === 'LINE') {
      if (!finitePoint(entity.start) || !finitePoint(entity.end)) return { status: 'invalid_geometry', segments: [], ignoredAnnotations };
      if (!addLine(scalePoint(entity.start), scalePoint(entity.end), 'LINE')) return { status: 'curve_segment_limit_exceeded', segments: [], ignoredAnnotations };
      continue;
    }
    if (entity.type === 'ARC') {
      if (!finitePoint(entity.center) || !validPositive(entity.radius) || !Number.isFinite(entity.startAngle) || !Number.isFinite(entity.endAngle)) return { status: 'invalid_geometry', segments: [], ignoredAnnotations };
      const start = entity.transformedStartAngleRad ?? entity.startAngle * Math.PI / 180;
      const sweep = entity.transformedSweepRad ?? arcSweep(entity.startAngle, entity.endAngle);
      if (!addArc(scalePoint(entity.center), entity.radius * unitScaleToMm, start, sweep, 'ARC')) return { status: 'curve_segment_limit_exceeded', segments: [], ignoredAnnotations };
      continue;
    }
    if (entity.type === 'CIRCLE') {
      if (!finitePoint(entity.center) || !validPositive(entity.radius)) return { status: 'invalid_geometry', segments: [], ignoredAnnotations };
      if (!addArc(scalePoint(entity.center), entity.radius * unitScaleToMm, 0, Math.PI * 2, 'CIRCLE', 8)) return { status: 'curve_segment_limit_exceeded', segments: [], ignoredAnnotations };
      continue;
    }
    if (entity.type === 'ELLIPSE') {
      const axis = entity.majorAxis, ratio = entity.ratio;
      if (!finitePoint(entity.center) || !finitePoint(axis) || !validPositive(Math.hypot(axis.x, axis.y))
          || !validPositive(ratio) || ratio > 1 || !Number.isFinite(entity.startParam) || !Number.isFinite(entity.endParam)) {
        return { status: 'invalid_geometry', segments: [], ignoredAnnotations };
      }
      const extrusion = entity.extrusion ?? { x: 0, y: 0, z: 1 };
      if (Math.abs(axis.z ?? 0) > 1e-8 || Math.abs(extrusion.x ?? 0) > 1e-8 || Math.abs(extrusion.y ?? 0) > 1e-8 || Math.abs(Math.abs(extrusion.z ?? 1) - 1) > 1e-8) {
        return { status: 'unsupported_entity', segments: [], ignoredAnnotations, unsupportedType: 'ELLIPSE_NON_XY_PLANE' };
      }
      const center = scalePoint(entity.center);
      const major = point(axis.x * unitScaleToMm, axis.y * unitScaleToMm);
      const orientation = Math.sign(extrusion.z || 1);
      const minor = point(-major.y * ratio * orientation, major.x * ratio * orientation);
      const start = entity.startParam;
      const sweep = paramSweep(start, entity.endParam);
      const a = Math.hypot(major.x, major.y), b = a * ratio;
      const perimeter = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
      const count = Math.max(4, Math.ceil(perimeter * sweep / (2 * Math.PI * limits.curveChordMm)));
      if (!Number.isSafeInteger(count) || count > limits.maxCurveSegments || segments.length + count > limits.maxCurveSegments) {
        return { status: 'curve_segment_limit_exceeded', segments: [], ignoredAnnotations };
      }
      const at = t => point(center.x + major.x * Math.cos(t) + minor.x * Math.sin(t), center.y + major.y * Math.cos(t) + minor.y * Math.sin(t));
      let prior = at(start);
      for (let i = 1; i <= count; i++) {
        const next = at(start + sweep * i / count);
        if (!addLine(prior, next, 'ELLIPSE', false)) return { status: 'curve_segment_limit_exceeded', segments: [], ignoredAnnotations };
        prior = next;
      }
      continue;
    }
    if (entity.type === 'LWPOLYLINE') {
      let vertices = entity.points;
      if (!Array.isArray(vertices) || vertices.length < 2 || vertices.some(v => !finitePoint(v))) return { status: 'invalid_geometry', segments: [], ignoredAnnotations };
      vertices = vertices.map(v => ({ ...scalePoint(v), bulge: Number.isFinite(v.bulge) ? v.bulge : 0 }));
      if (entity.closed && vertices.length > 1 && samePoint(vertices[0], vertices.at(-1))) vertices = vertices.slice(0, -1);
      const edgeCount = entity.closed ? vertices.length : vertices.length - 1;
      if (edgeCount < 1) return { status: 'invalid_geometry', segments: [], ignoredAnnotations };
      for (let i = 0; i < edgeCount; i++) {
        const a = vertices[i], b = vertices[(i + 1) % vertices.length];
        const bulge = a.bulge ?? 0;
        if (Math.abs(bulge) < EPS) {
          if (!addLine(a, b, 'LWPOLYLINE')) return { status: 'curve_segment_limit_exceeded', segments: [], ignoredAnnotations };
        } else {
          const arc = bulgeArc(a, b, bulge);
          if (!arc || !addArc(arc.center, arc.radius, arc.startAngleRad, arc.sweepRad, 'LWPOLYLINE')) return { status: 'curve_segment_limit_exceeded', segments: [], ignoredAnnotations };
        }
      }
      continue;
    }
    return { status: 'unsupported_entity', segments: [], ignoredAnnotations, unsupportedType: String(entity.type ?? 'UNKNOWN') };
  }
  if (!segments.length) return { status: 'no_geometry', segments, ignoredAnnotations };
  return { status: 'ready', segments, ignoredAnnotations };
}

function connectedComponents(segments) {
  const parent = new Int32Array(segments.length);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = i => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    while (parent[i] !== i) { const next = parent[i]; parent[i] = root; i = next; }
    return root;
  };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };
  const grid = new Map(), pairedEndpoints = new Set(), tolerance = ENDPOINT_TOLERANCE_MM;
  const endpointAt = (segment, end) => end === 0 ? segment.a : segment.b;
  for (let i = 0; i < segments.length; i++) for (let end = 0; end < 2; end++) {
    const p = endpointAt(segments[i], end);
    const gx = Math.floor(p.x / tolerance), gy = Math.floor(p.y / tolerance);
    for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) {
      const cell = grid.get(`${x}:${y}`);
      if (!cell) continue;
      for (const other of cell) {
        if (other.segment === i || distance(p, other.point) > tolerance) continue;
        union(i, other.segment);
        pairedEndpoints.add(i * 2 + end);
        pairedEndpoints.add(other.segment * 2 + other.end);
      }
    }
    const key = `${gx}:${gy}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push({ segment: i, end, point: p });
  }
  const groups = new Map();
  for (let i = 0; i < segments.length; i++) {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(i);
  }
  const components = [...groups.values()].map(indices => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, length = 0, shortLength = 0, paired = 0;
    for (const i of indices) {
      const s = segments[i];
      minX = Math.min(minX, s.a.x, s.b.x); minY = Math.min(minY, s.a.y, s.b.y);
      maxX = Math.max(maxX, s.a.x, s.b.x); maxY = Math.max(maxY, s.a.y, s.b.y);
      length += s.len;
      if (s.len < SHORT_SEGMENT_MM) shortLength += s.len;
      if (pairedEndpoints.has(i * 2)) paired++;
      if (pairedEndpoints.has(i * 2 + 1)) paired++;
    }
    return { indices, minX, minY, maxX, maxY, length, shortLength, pairRatio: paired / (indices.length * 2) };
  });
  components.sort((a, b) => b.length - a.length || (b.maxX - b.minX) * (b.maxY - b.minY) - (a.maxX - a.minX) * (a.maxY - a.minY));
  return components;
}

function isStrictlyInside(inner, outer, inset) {
  return inner.minX >= outer.minX + inset && inner.maxX <= outer.maxX - inset
    && inner.minY >= outer.minY + inset && inner.maxY <= outer.maxY - inset;
}

/**
 * Extract the same core measurements used by KAKU's furniture/fixture rules.
 * The unit conversion must be independently verified; DXF $INSUNITS is not
 * accepted implicitly because it can disagree with drawn dimensions.
 */
export function extractSymbolFeatures(block, verifiedScaleToMm, options = {}) {
  if (!validPositive(verifiedScaleToMm)) return { status: 'unit_scale_unverified', features: null };
  const maxBlockEntities = options.maxBlockEntities ?? DEFAULT_MAX_BLOCK_ENTITIES;
  const maxCurveSegments = options.maxCurveSegments ?? DEFAULT_MAX_CURVE_SEGMENTS;
  const curveChordMm = options.curveChordMm ?? DEFAULT_CURVE_CHORD_MM;
  for (const [name, value, min] of [
    ['maxBlockEntities', maxBlockEntities, 1],
    ['maxCurveSegments', maxCurveSegments, 1],
    ['curveChordMm', curveChordMm, 1]
  ]) {
    if (!Number.isSafeInteger(value) || value < min) throw new RangeError(`${name} must be a safe integer >= ${min}`);
  }
  const collected = collectSegments(block, verifiedScaleToMm, { maxBlockEntities, maxCurveSegments, curveChordMm });
  if (collected.status !== 'ready') return { ...collected, features: null };
  const components = connectedComponents(collected.segments);
  const main = components[0];
  const width = main.maxX - main.minX, height = main.maxY - main.minY;
  if (!(width > 0) || !(height > 0) || !(main.length > 0)) return { status: 'degenerate_geometry', features: null };
  const innerComponents = components.slice(1).filter(component =>
    isStrictlyInside(component, main, INNER_INSET_MM)
    && component.maxX - component.minX >= MIN_INNER_DIMENSION_MM
    && component.maxY - component.minY >= MIN_INNER_DIMENSION_MM);
  const closedInnerComponents = innerComponents.filter(component =>
    component.indices.length >= MIN_INNER_SEGMENTS && component.pairRatio >= 0.9);
  const innerClosed = closedInnerComponents.length
    ? true
    : innerComponents.length ? null : false;
  const mainSegments = new Set(main.indices);
  const closedInnerSegments = new Set(closedInnerComponents.flatMap(component => component.indices));
  let dividers = 0;
  for (let i = 0; i < collected.segments.length; i++) {
    if (mainSegments.has(i) || closedInnerSegments.has(i)) continue;
    const s = collected.segments[i];
    if (s.straight
      && s.a.x > main.minX + 20 && s.a.x < main.maxX - 20
      && s.b.x > main.minX + 20 && s.b.x < main.maxX - 20
      && s.a.y > main.minY + 20 && s.a.y < main.maxY - 20
      && s.b.y > main.minY + 20 && s.b.y < main.maxY - 20) dividers++;
  }
  const features = {
    short: Math.round(Math.min(width, height)),
    long: Math.round(Math.max(width, height)),
    arcShare: Math.round(Math.min(1, main.shortLength / main.length) * 100) / 100,
    closed: main.pairRatio >= 0.75,
    innerClosed,
    dividers: Math.min(99, dividers),
    n: main.indices.length
  };
  return {
    status: 'ready',
    features,
    stats: {
      sourceEntityCount: block.entities.length,
      segmentCount: collected.segments.length,
      mainSegmentCount: main.indices.length,
      componentCount: components.length,
      ignoredAnnotationCount: collected.ignoredAnnotations
    }
  };
}
