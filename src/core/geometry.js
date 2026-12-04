/* Deterministic 2D candidate geometry extraction for DXF model-space entities.
 * INSERT block transforms are applied; entity OCS/WCS conversion is not.
 * These are geometric candidates, never semantic room/fixture labels.
 */
import { expandDxfInserts } from './blocks.js';

const TAU = Math.PI * 2;
const EPS = 1e-10;

function rawNumber(entity, code, fallback) {
  const pair = entity.raw?.find(p => p.code === code);
  if (!pair) return fallback;
  const n = Number(pair.value);
  return Number.isFinite(n) ? n : fallback;
}
function vec(x, y) { return { x, y }; }
function samePoint(a, b) { return a.x === b.x && a.y === b.y; }
function distance(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }
function finitePoint(p) { return !!p && Number.isFinite(p.x) && Number.isFinite(p.y); }
function sourceContext(entity) {
  const blockPath = entity.blockPath ?? [];
  return {
    blockPath,
    insertHandlePath: entity.insertHandlePath ?? [],
    insertArrayPath: entity.insertArrayPath ?? [],
    coordinateSpace: blockPath.length ? 'modelspace_xy_block_transformed' : 'entity_xy_untransformed'
  };
}

function makeLine(entity, start, end, segmentIndex, sourceType) {
  return {
    kind: 'line', sourceType, handle: entity.handle ?? null, layer: entity.layer ?? '0',
    segmentIndex, start: vec(start.x, start.y), end: vec(end.x, end.y),
    ...sourceContext(entity)
  };
}

/** Convert DXF bulge (tan(included_angle/4)) to an exact circular arc candidate. */
export function bulgeToArc(start, end, bulge) {
  if (!finitePoint(start) || !finitePoint(end) || !Number.isFinite(bulge) || Math.abs(bulge) < EPS) return null;
  const chord = distance(start, end);
  if (chord < EPS) return null;
  const sweepRad = 4 * Math.atan(bulge);
  const radius = chord * (1 + bulge * bulge) / (4 * Math.abs(bulge));
  const offset = chord * (1 - bulge * bulge) / (4 * bulge);
  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;
  const leftX = -(end.y - start.y) / chord;
  const leftY = (end.x - start.x) / chord;
  const center = { x: midX + leftX * offset, y: midY + leftY * offset };
  const startAngleRad = Math.atan2(start.y - center.y, start.x - center.x);
  return {
    center, radius, startAngleRad, sweepRad,
    endAngleRad: startAngleRad + sweepRad
  };
}

function polylinePoints(entity) {
  const pts = (entity.points ?? []).filter(finitePoint).map(p => ({
    x: p.x, y: p.y,
    bulge: Number.isFinite(p.bulge) ? p.bulge : 0
  }));
  // Some producers repeat the first vertex at the end as well as setting the closed flag.
  // The closing edge's bulge belongs to the final unique vertex; use it only if non-zero.
  if (entity.closed && pts.length > 1 && samePoint(pts[0], pts.at(-1))) {
    const repeated = pts.pop();
    if (Math.abs(repeated.bulge) >= EPS && Math.abs(pts.at(-1).bulge) < EPS) pts.at(-1).bulge = repeated.bulge;
  }
  return pts;
}

function coordinateWarnings(entity) {
  const warnings = [];
  const nx = rawNumber(entity, 210, 0), ny = rawNumber(entity, 220, 0), nz = rawNumber(entity, 230, 1);
  if (Math.abs(nx) > EPS || Math.abs(ny) > EPS || Math.abs(nz - 1) > EPS) warnings.push('non-default extrusion: entity OCS is not transformed to WCS');
  if (entity.type === 'LWPOLYLINE' && Number.isFinite(entity.elevation) && Math.abs(entity.elevation) > EPS) warnings.push('non-zero LWPOLYLINE elevation: XY projection only');
  for (const p of [entity.start, entity.end, entity.center, entity.insert, entity.point]) {
    if (p && Number.isFinite(p.z) && Math.abs(p.z) > EPS) { warnings.push('non-zero Z coordinate: geometry is projected to XY'); break; }
  }
  if (entity.type === 'INSERT') warnings.push('INSERT transform/block contents are not expanded');
  return warnings;
}

/**
 * Return deterministic 2D primitives for already-decoded DXF ENTITIES.
 * No snapping, joining, room classification, or block expansion is performed.
 */
export function normalizeDxfGeometry(document, options = {}) {
  const primitives = [];
  const diagnostics = [];
  const pushDiagnostic = (entity, code, message) => diagnostics.push({
    code, message, handle: entity.handle ?? null, entityType: entity.type, layer: entity.layer ?? '0'
  });

  const expansion = Object.prototype.hasOwnProperty.call(options, 'expandedEntities')
    ? { entities: options.expandedEntities ?? [], diagnostics: options.expansionDiagnostics ?? [] }
    : options.expandBlocks === false
      ? { entities: document.entities ?? [], diagnostics: [] }
      : expandDxfInserts(document, options.blockOptions);
  diagnostics.push(...expansion.diagnostics.map(d => ({ ...d, entityType: d.entityType ?? 'INSERT', layer: d.layer ?? '0' })));

  for (const entity of expansion.entities) {
    if (entity.raw?.some(p => p.code === 67 && p.value === '1')) {
      pushDiagnostic(entity, 'PAPERSPACE_ENTITY_SKIPPED', 'Paper Space entity is not included in Model Space geometry candidates.');
      continue;
    }
    for (const warning of coordinateWarnings(entity)) pushDiagnostic(entity, 'COORDINATE_TRANSFORM_REQUIRED', warning);
    if (entity.section && entity.section !== 'ENTITIES' && !entity.blockPath?.length) continue;

    if (entity.type === 'LINE') {
      if (!finitePoint(entity.start) || !finitePoint(entity.end)) {
        pushDiagnostic(entity, 'INVALID_LINE_COORDINATES', 'LINE is missing finite XY endpoints.');
        continue;
      }
      primitives.push(makeLine(entity, entity.start, entity.end, 0, 'LINE'));
      continue;
    }

    if (entity.type === 'ARC') {
      const { center, radius, startAngle, endAngle } = entity;
      if (!finitePoint(center) || !Number.isFinite(radius) || radius <= 0 || !Number.isFinite(startAngle) || !Number.isFinite(endAngle)) {
        pushDiagnostic(entity, 'INVALID_ARC_PARAMETERS', 'ARC requires a finite center, positive radius, and finite angles.');
        continue;
      }
      let startAngleRad = Number.isFinite(entity.transformedStartAngleRad) ? entity.transformedStartAngleRad : startAngle * Math.PI / 180;
      let sweepRad = Number.isFinite(entity.transformedSweepRad) ? entity.transformedSweepRad : null;
      if (sweepRad === null) {
        let sweepDeg = (endAngle - startAngle) % 360;
        if (sweepDeg <= 0) sweepDeg += 360;
        sweepRad = sweepDeg * Math.PI / 180;
      }
      primitives.push({
        kind: 'arc', sourceType: 'ARC', handle: entity.handle ?? null, layer: entity.layer ?? '0', segmentIndex: 0,
        center: vec(center.x, center.y), radius, startAngleRad,
        sweepRad, endAngleRad: startAngleRad + sweepRad,
        ...sourceContext(entity)
      });
      continue;
    }

    if (entity.type === 'CIRCLE') {
      if (!finitePoint(entity.center) || !Number.isFinite(entity.radius) || entity.radius <= 0) {
        pushDiagnostic(entity, 'INVALID_CIRCLE_PARAMETERS', 'CIRCLE requires a finite center and positive radius.');
        continue;
      }
      primitives.push({ kind: 'circle', sourceType: 'CIRCLE', handle: entity.handle ?? null, layer: entity.layer ?? '0', center: vec(entity.center.x, entity.center.y), radius: entity.radius, ...sourceContext(entity) });
      continue;
    }

    if (entity.type === 'POINT') {
      if (!finitePoint(entity.point)) {
        pushDiagnostic(entity, 'INVALID_POINT_COORDINATES', 'POINT requires finite XY coordinates.');
        continue;
      }
      primitives.push({ kind: 'point', sourceType: 'POINT', handle: entity.handle ?? null, layer: entity.layer ?? '0', point: vec(entity.point.x, entity.point.y), ...sourceContext(entity) });
      continue;
    }

    if (entity.type === 'LWPOLYLINE') {
      if ((entity.points ?? []).some(p => !finitePoint(p))) {
        pushDiagnostic(entity, 'INVALID_POLYLINE_VERTEX', 'One or more LWPOLYLINE vertices lack finite XY; entity was skipped to avoid bridging over missing geometry.');
        continue;
      }
      const points = polylinePoints(entity);
      const minPoints = entity.closed ? 3 : 2;
      if (points.length < minPoints) {
        pushDiagnostic(entity, 'INVALID_POLYLINE', `LWPOLYLINE requires at least ${minPoints} valid XY vertices.`);
        continue;
      }
      const edgeCount = entity.closed ? points.length : points.length - 1;
      for (let i = 0; i < edgeCount; i++) {
        const a = points[i], b = points[(i + 1) % points.length];
        const bulge = Number.isFinite(a.bulge) ? a.bulge : 0;
        if (distance(a, b) < EPS) {
          pushDiagnostic(entity, 'ZERO_LENGTH_POLYLINE_EDGE', `Zero-length edge at vertex ${i} was skipped.`);
          continue;
        }
        if (Math.abs(bulge) < EPS) {
          primitives.push(makeLine(entity, a, b, i, 'LWPOLYLINE'));
        } else {
          const arc = bulgeToArc(a, b, bulge);
          if (!arc || !Number.isFinite(arc.radius)) {
            pushDiagnostic(entity, 'INVALID_BULGE_ARC', `Could not convert bulge at vertex ${i} to an arc.`);
            continue;
          }
          primitives.push({
            kind: 'arc', sourceType: 'LWPOLYLINE', handle: entity.handle ?? null, layer: entity.layer ?? '0', segmentIndex: i,
            center: arc.center, radius: arc.radius, startAngleRad: arc.startAngleRad,
            sweepRad: arc.sweepRad, endAngleRad: arc.endAngleRad,
            ...sourceContext(entity)
          });
        }
      }
    }
  }

  return { primitives, diagnostics, primitiveCounts: primitives.reduce((counts, p) => {
    counts[p.kind] = (counts[p.kind] ?? 0) + 1;
    return counts;
  }, {}) };
}
