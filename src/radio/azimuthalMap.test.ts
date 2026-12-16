import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bearingFromWorldMapSvgPoint,
  buildWorldMapBeamPaths,
  getWorldMapBeamEndpoint,
} from './azimuthalMap';

const EQUATOR_QTH = { lat: 0, lon: 0, grid: 'JJ00' };
const LONDON_QTH = { lat: 51.5, lon: -0.1, grid: 'IO91' };

test('bearingFromWorldMapSvgPoint maps cardinal clicks around QTH to N/E/S/W bearings', () => {
  // SVG space: x = lon + 180, y = 90 - lat -> (180, 90) is (0, 0)
  assert.equal(bearingFromWorldMapSvgPoint(EQUATOR_QTH, 180, 45), 0);
  assert.equal(bearingFromWorldMapSvgPoint(EQUATOR_QTH, 225, 90), 90);
  assert.equal(bearingFromWorldMapSvgPoint(EQUATOR_QTH, 180, 135), 180);
  assert.equal(bearingFromWorldMapSvgPoint(EQUATOR_QTH, 135, 90), 270);
});

test('bearingFromWorldMapSvgPoint ignores dead-center clicks directly on QTH', () => {
  assert.equal(bearingFromWorldMapSvgPoint(EQUATOR_QTH, 180, 90), null);
});

test('buildWorldMapBeamPaths and getWorldMapBeamEndpoint move across headings', () => {
  const pathNorth = buildWorldMapBeamPaths(LONDON_QTH, 0, 105).join('|');
  const pathEast = buildWorldMapBeamPaths(LONDON_QTH, 90, 105).join('|');
  const pathWest = buildWorldMapBeamPaths(LONDON_QTH, 270, 105).join('|');

  assert.notEqual(pathNorth, pathEast);
  assert.notEqual(pathEast, pathWest);
  assert.notEqual(pathNorth, pathWest);

  const tipEast = getWorldMapBeamEndpoint(LONDON_QTH, 90, 105);
  const tipWest = getWorldMapBeamEndpoint(LONDON_QTH, 270, 105);
  assert.ok(tipEast.x > 180, 'East beam tip should lie east of prime meridian');
  assert.ok(tipWest.x < 180, 'West beam tip should lie west of prime meridian');
});
