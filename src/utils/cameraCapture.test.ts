import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCameraConstraintCascade,
  classifyCameraError,
  isVideoFrameReady,
  openCameraStreamWithFallback,
} from './cameraCapture';

test('buildCameraConstraintCascade generates ideal facingMode cascade and final video:true fallback', () => {
  const defaultCascade = buildCameraConstraintCascade();
  assert.equal(defaultCascade.length, 3);
  assert.deepEqual(defaultCascade[2], { video: true, audio: false });

  const specificCam = buildCameraConstraintCascade({ deviceId: 'cam-usb-1' });
  assert.equal(specificCam.length, 3);
  assert.deepEqual(specificCam[0], {
    video: {
      deviceId: { exact: 'cam-usb-1' },
      width: { ideal: 640 },
      height: { ideal: 480 },
    },
    audio: false,
  });
  assert.deepEqual(specificCam[2], { video: true, audio: false });
});

test('isVideoFrameReady prevents black captures before video frames decode', () => {
  assert.equal(isVideoFrameReady(null), false);
  assert.equal(isVideoFrameReady({ readyState: 1, videoWidth: 640, videoHeight: 480 }), false);
  assert.equal(isVideoFrameReady({ readyState: 2, videoWidth: 0, videoHeight: 0 }), false);
  assert.equal(isVideoFrameReady({ readyState: 2, videoWidth: 640, videoHeight: 480 }), true);
  assert.equal(isVideoFrameReady({ readyState: 4, videoWidth: 320, videoHeight: 240 }), true);
});

test('classifyCameraError distinguishes permission, missing device, busy device, and retryable constraints', () => {
  const denied = classifyCameraError({ name: 'NotAllowedError' });
  assert.equal(denied.retryable, false);
  assert.match(denied.message, /permission/i);

  const missing = classifyCameraError({ name: 'NotFoundError' });
  assert.equal(missing.retryable, false);
  assert.match(missing.message, /No camera/i);

  const busy = classifyCameraError({ name: 'NotReadableError' });
  assert.equal(busy.retryable, false);
  assert.match(busy.message, /in use/i);

  const over = classifyCameraError({ name: 'OverconstrainedError' });
  assert.equal(over.retryable, true);
});

test('openCameraStreamWithFallback retries after OverconstrainedError and aborts immediately on NotAllowedError', async () => {
  const fakeStream = { id: 'ok-stream' } as unknown as MediaStream;
  let calls = 0;
  const ok = await openCameraStreamWithFallback({
    getUserMedia: async () => {
      calls += 1;
      if (calls < 3) {
        const err = new Error('overconstrained');
        err.name = 'OverconstrainedError';
        throw err;
      }
      return fakeStream;
    },
  });
  assert.equal(ok, fakeStream);
  assert.equal(calls, 3);

  let deniedCalls = 0;
  await assert.rejects(async () => {
    await openCameraStreamWithFallback({
      getUserMedia: async () => {
        deniedCalls += 1;
        const err = new Error('denied');
        err.name = 'NotAllowedError';
        throw err;
      },
    });
  });
  assert.equal(deniedCalls, 1);
});
