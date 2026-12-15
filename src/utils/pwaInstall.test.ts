import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeInstalledLandscapeLayout,
  detectInstallEnvironment,
  getInstallButtonLabel,
  isLandscapeManifestOrientation,
  lockInstalledLandscapeOrientation,
  shouldShowInstallControl,
  validatePwaManifest,
} from './pwaInstall.ts';

test('detectInstallEnvironment identifies Windows Microsoft Edge cleanly', () => {
  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
  const env = detectInstallEnvironment(ua, false, false);
  assert.equal(env.platform, 'windows-edge');
  assert.equal(env.isWindows, true);
  assert.equal(env.isIos, false);
  assert.equal(env.supportsNativePrompt, true);
  assert.equal(shouldShowInstallControl(env), true);
  assert.equal(getInstallButtonLabel(env, true), 'Install');
});

test('detectInstallEnvironment identifies Windows Google Chrome cleanly', () => {
  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const env = detectInstallEnvironment(ua, false, false);
  assert.equal(env.platform, 'windows-chrome');
  assert.equal(env.isWindows, true);
  assert.equal(env.supportsNativePrompt, true);
});

test('detectInstallEnvironment identifies Windows Firefox as non-native prompt', () => {
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0';
  const env = detectInstallEnvironment(ua, false, false);
  assert.equal(env.platform, 'windows-other');
  assert.equal(env.isWindows, true);
  assert.equal(env.supportsNativePrompt, false);
});

test('detectInstallEnvironment disables native prompt when running inside an iframe', () => {
  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const env = detectInstallEnvironment(ua, false, true);
  assert.equal(env.platform, 'windows-chrome');
  assert.equal(env.isInIframe, true);
  assert.equal(env.supportsNativePrompt, false);
});

test('detectInstallEnvironment identifies iOS Safari and suppresses control when standalone', () => {
  const ua =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1';
  const browserEnv = detectInstallEnvironment(ua, false, false);
  assert.equal(browserEnv.platform, 'ios');
  assert.equal(browserEnv.isIos, true);
  assert.equal(browserEnv.supportsNativePrompt, false);
  assert.equal(getInstallButtonLabel(browserEnv, false), 'Install');

  const standaloneEnv = detectInstallEnvironment(ua, true, false);
  assert.equal(shouldShowInstallControl(standaloneEnv), false);
});

test('validatePwaManifest passes for complete landscape installable manifest', () => {
  const result = validatePwaManifest({
    id: '/',
    name: 'Aurora 100W SDR',
    short_name: 'Aurora SDR',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'landscape',
    icons: [
      { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  });
  assert.equal(result.valid, true);
  assert.deepEqual(result.missing, []);
});

test('validatePwaManifest flags missing icons, overlong short_name, or non-landscape orientation', () => {
  const result = validatePwaManifest({
    name: 'Aurora 100W SDR',
    short_name: 'Aurora 100W SDR Desktop',
    start_url: '/',
    display: 'browser',
    orientation: 'any',
    icons: [{ src: '/pwa-192x192.png', sizes: '192x192', purpose: 'any' }],
  });
  assert.equal(result.valid, false);
  assert.ok(result.missing.includes('short_name<=12'));
  assert.ok(result.missing.includes('display'));
  assert.ok(result.missing.includes('orientation-landscape'));
  assert.ok(result.missing.includes('icon-512-any'));
  assert.ok(result.missing.includes('icon-512-maskable'));

  assert.equal(isLandscapeManifestOrientation('landscape'), true);
  assert.equal(isLandscapeManifestOrientation('landscape-primary'), true);
  assert.equal(isLandscapeManifestOrientation('landscape-secondary'), true);
  assert.equal(isLandscapeManifestOrientation('any'), false);
  assert.equal(isLandscapeManifestOrientation('portrait'), false);
});

test('computeInstalledLandscapeLayout enforces landscape view for installed apps across mobile and desktop', () => {
  // Native landscape viewport (e.g. Android after manifest orientation:landscape or desktop)
  const nativeLandscape = computeInstalledLandscapeLayout({
    viewportW: 844,
    viewportH: 390,
    chassisW: 1160,
    chassisH: 660,
    isInstalledStandalone: true,
    isTouchDevice: true,
  });
  assert.equal(nativeLandscape.useLandscapeLayout, true);
  assert.equal(nativeLandscape.rotateDeg, 0);
  assert.equal(nativeLandscape.forceLandscapeAttr, false);
  assert.ok(nativeLandscape.scale > 0.5 && nativeLandscape.scale < 0.75);

  // Installed touch PWA opened in portrait (e.g. iOS Home Screen ignoring manifest orientation)
  const iosInstalledPortrait = computeInstalledLandscapeLayout({
    viewportW: 390,
    viewportH: 844,
    chassisW: 1160,
    chassisH: 660,
    isInstalledStandalone: true,
    isTouchDevice: true,
  });
  assert.equal(iosInstalledPortrait.useLandscapeLayout, true);
  assert.equal(iosInstalledPortrait.forceLandscapeAttr, true);
  assert.equal(iosInstalledPortrait.rotateDeg, 90);
  assert.equal(iosInstalledPortrait.stageWidth, 844);
  assert.equal(iosInstalledPortrait.stageHeight, 390);
  assert.ok(iosInstalledPortrait.scale > 0.5 && iosInstalledPortrait.scale < 0.75);

  // Installed desktop standalone window narrowed vertically keeps landscape layout upright (0 deg)
  const desktopInstalledNarrow = computeInstalledLandscapeLayout({
    viewportW: 700,
    viewportH: 900,
    chassisW: 1160,
    chassisH: 660,
    isInstalledStandalone: true,
    isTouchDevice: false,
  });
  assert.equal(desktopInstalledNarrow.useLandscapeLayout, true);
  assert.equal(desktopInstalledNarrow.forceLandscapeAttr, true);
  assert.equal(desktopInstalledNarrow.rotateDeg, 0);

  // Regular uninstalled portrait mobile browser tab does not force rotation
  const browserPortrait = computeInstalledLandscapeLayout({
    viewportW: 390,
    viewportH: 844,
    chassisW: 1160,
    chassisH: 660,
    isInstalledStandalone: false,
    isTouchDevice: true,
  });
  assert.equal(browserPortrait.useLandscapeLayout, false);
  assert.equal(browserPortrait.rotateDeg, 0);
});

test('lockInstalledLandscapeOrientation calls screen.orientation.lock(landscape) and handles rejections safely', async () => {
  let lockedArg = '';
  const ok = await lockInstalledLandscapeOrientation({
    lock: async (arg: string) => {
      lockedArg = arg;
    },
  });
  assert.equal(ok, true);
  assert.equal(lockedArg, 'landscape');

  const unsupported = await lockInstalledLandscapeOrientation({
    lock: async () => {
      throw new Error('NotSupportedError');
    },
  });
  assert.equal(unsupported, false);

  const missing = await lockInstalledLandscapeOrientation(null);
  assert.equal(missing, false);
});

