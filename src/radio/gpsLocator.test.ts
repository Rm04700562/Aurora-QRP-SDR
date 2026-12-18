import test from 'node:test';
import assert from 'node:assert/strict';
import { locateOperatorQth } from './gpsLocator';

test('locateOperatorQth resolves high-accuracy GPS fix directly', async () => {
  const result = await locateOperatorQth({
    geolocation: {
      getCurrentPosition: (success, _error, options) => {
        assert.equal(options?.enableHighAccuracy, true);
        success({ coords: { latitude: -33.9249, longitude: 18.4241, accuracy: 18 } });
      },
    },
    timeZone: 'UTC',
  });

  assert.equal(result.ok, true);
  assert.equal(result.source, 'gps');
  assert.equal(result.qth?.grid, 'JF96');
  assert.equal(result.accuracyMeters, 18);
  assert.match(result.statusText, /GPS locked: -33\.92, 18\.42 \(JF96\) \(±18 m\)/);
});

test('locateOperatorQth retries with standard accuracy after high-accuracy timeout', async () => {
  const calls: Array<boolean | undefined> = [];
  const result = await locateOperatorQth({
    geolocation: {
      getCurrentPosition: (success, error, options) => {
        calls.push(options?.enableHighAccuracy);
        if (options?.enableHighAccuracy) {
          error?.({ code: 3, message: 'Timeout expired' });
          return;
        }
        success({ coords: { latitude: 50.1109, longitude: 8.6821, accuracy: 1200 } });
      },
    },
    timeZone: 'UTC',
  });

  assert.deepEqual(calls, [true, false]);
  assert.equal(result.ok, true);
  assert.equal(result.source, 'gps');
  assert.equal(result.qth?.grid, 'JO40');
});

test('locateOperatorQth falls back to server IP geolocation when GPS is blocked by permissions policy', async () => {
  let geoAttempts = 0;
  let fetchedUrl = '';
  const result = await locateOperatorQth({
    geolocation: {
      getCurrentPosition: (_success, error) => {
        geoAttempts += 1;
        error?.({ code: 1, message: 'Geolocation has been disabled in this document by permissions policy.' });
      },
    },
    timeZone: 'America/New_York',
    fetchFn: (async (input: RequestInfo | URL) => {
      fetchedUrl = String(input);
      return new Response(
        JSON.stringify({
          source: 'ip',
          qth: { lat: 40.7128, lon: -73.95, grid: 'FN30' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch,
  });

  assert.equal(geoAttempts, 1);
  assert.equal(fetchedUrl, '/api/geolocate?tz=America%2FNew_York');
  assert.equal(result.ok, true);
  assert.equal(result.source, 'ip');
  assert.equal(result.qth?.grid, 'FN30');
  assert.match(result.statusText, /Network QTH locked/);
});

test('locateOperatorQth returns manual-review timezone estimate when only timezone fallback is available', async () => {
  const result = await locateOperatorQth({
    geolocation: null,
    timeZone: 'Africa/Johannesburg',
    fetchFn: (async () =>
      new Response(
        JSON.stringify({
          source: 'timezone',
          qth: { lat: -26.2041, lon: 28.0473, grid: 'KG43' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch,
  });

  assert.equal(result.ok, false);
  assert.equal(result.source, 'timezone');
  assert.equal(result.requiresManualReview, true);
  assert.equal(result.qth?.grid, 'KG43');
  assert.match(result.statusText, /confirm or adjust/i);
});

test('locateOperatorQth uses client timezone fallback if server /api/geolocate fails', async () => {
  const result = await locateOperatorQth({
    geolocation: null,
    timeZone: 'Asia/Tokyo',
    fetchFn: (async () => {
      throw new Error('Network error');
    }) as typeof fetch,
  });

  assert.equal(result.ok, false);
  assert.equal(result.source, 'timezone');
  assert.equal(result.requiresManualReview, true);
  assert.equal(result.qth?.grid, 'PM95');
});
