import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDxfText } from '../src/core/dxf-core.js';
import { normalizeDxfGeometry } from '../src/core/geometry.js';
import { findClosedRegions } from '../src/core/topology.js';

function line(x1, y1, x2, y2, layer = 'WALL') {
  return ['0', 'LINE', '8', layer, '10', x1, '20', y1, '11', x2, '21', y2].join('\n');
}

test('DXF reader and topology find a square room', () => {
  const dxf = [
    '0', 'SECTION', '2', 'ENTITIES',
    line(0, 0, 1000, 0),
    line(1000, 0, 1000, 1000),
    line(1000, 1000, 0, 1000),
    line(0, 1000, 0, 0),
    '0', 'ENDSEC', '0', 'EOF'
  ].join('\n');

  const document = parseDxfText(dxf);
  assert.equal(document.entities.length, 4);
  assert.equal(document.unsupported.length, 0);

  const geometry = normalizeDxfGeometry(document);
  assert.equal(geometry.primitives.length, 4);
  assert.equal(geometry.primitiveCounts.line, 4);

  const topology = findClosedRegions(geometry, { snapTolerance: 0.001 });
  assert.equal(topology.regions.length, 1);
  assert.equal(topology.regions[0].area, 1000000);
});
