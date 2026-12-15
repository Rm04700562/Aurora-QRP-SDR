export type PwaPlatform =
  | 'windows-edge'
  | 'windows-chrome'
  | 'windows-other'
  | 'ios'
  | 'macos-desktop'
  | 'android'
  | 'other';

export interface InstallEnvironment {
  platform: PwaPlatform;
  isWindows: boolean;
  isIos: boolean;
  isStandalone: boolean;
  isInIframe: boolean;
  supportsNativePrompt: boolean;
}

export interface PwaManifestIconSpec {
  src: string;
  sizes: string;
  type?: string;
  purpose?: string;
}

export interface PwaManifestLike {
  id?: string;
  name?: string;
  short_name?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  orientation?: string;
  icons?: PwaManifestIconSpec[];
}

export interface ManifestValidationResult {
  valid: boolean;
  missing: string[];
}

export interface InstalledLandscapeLayout {
  useLandscapeLayout: boolean;
  forceLandscapeAttr: boolean;
  rotateDeg: 0 | 90;
  stageWidth: number;
  stageHeight: number;
  scale: number;
}

export function isLandscapeManifestOrientation(orientation: string | undefined): boolean {
  if (!orientation) return false;
  const normalized = orientation.trim().toLowerCase();
  return (
    normalized === 'landscape' ||
    normalized === 'landscape-primary' ||
    normalized === 'landscape-secondary'
  );
}

export function isInstalledStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  const standaloneMedia = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const fullscreenMedia = window.matchMedia?.('(display-mode: fullscreen)').matches ?? false;
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standaloneMedia || fullscreenMedia || iosStandalone;
}

export async function lockInstalledLandscapeOrientation(
  orientationObj?: { lock?: (orientation: string) => Promise<void> } | null
): Promise<boolean> {
  const target =
    orientationObj !== undefined
      ? orientationObj
      : typeof screen !== 'undefined'
        ? (screen.orientation as (ScreenOrientation & { lock?: (orientation: string) => Promise<void> }) | undefined)
        : undefined;
  if (!target || typeof target.lock !== 'function') {
    return false;
  }
  try {
    await target.lock('landscape');
    return true;
  } catch {
    return false;
  }
}

export function computeInstalledLandscapeLayout(params: {
  viewportW: number;
  viewportH: number;
  chassisW: number;
  chassisH: number;
  isInstalledStandalone: boolean;
  isTouchDevice: boolean;
}): InstalledLandscapeLayout {
  const { viewportW, viewportH, chassisW, chassisH, isInstalledStandalone, isTouchDevice } = params;
  const safeW = Math.max(1, viewportW);
  const safeH = Math.max(1, viewportH);
  const safeChassisW = Math.max(1, chassisW);
  const safeChassisH = Math.max(1, chassisH);
  const isNativeLandscape = safeW > safeH;

  if (isNativeLandscape) {
    const scale = Math.min(
      1,
      Math.max(0.25, (safeW - 8) / safeChassisW),
      Math.max(0.25, (safeH - 8) / safeChassisH)
    );
    return {
      useLandscapeLayout: true,
      forceLandscapeAttr: false,
      rotateDeg: 0,
      stageWidth: safeW,
      stageHeight: safeH,
      scale,
    };
  }

  // Installed standalone PWA opened in a portrait viewport (e.g. iOS Safari ignoring manifest orientation)
  if (isInstalledStandalone) {
    if (isTouchDevice) {
      // Rotate the full landscape radio stage 90 deg so the handset presents a true wide landscape console
      const stageWidth = safeH;
      const stageHeight = safeW;
      const scale = Math.min(
        1,
        Math.max(0.25, (stageWidth - 8) / safeChassisW),
        Math.max(0.25, (stageHeight - 8) / safeChassisH)
      );
      return {
        useLandscapeLayout: true,
        forceLandscapeAttr: true,
        rotateDeg: 90,
        stageWidth,
        stageHeight,
        scale,
      };
    }

    // Desktop standalone window resized narrow: preserve horizontal landscape transceiver layout without sideways rotation
    const scale = Math.min(
      1,
      Math.max(0.25, (safeW - 8) / safeChassisW),
      Math.max(0.25, (safeH - 8) / safeChassisH)
    );
    return {
      useLandscapeLayout: true,
      forceLandscapeAttr: true,
      rotateDeg: 0,
      stageWidth: safeW,
      stageHeight: safeH,
      scale,
    };
  }

  return {
    useLandscapeLayout: false,
    forceLandscapeAttr: false,
    rotateDeg: 0,
    stageWidth: safeW,
    stageHeight: safeH,
    scale: 1,
  };
}

export function detectInstallEnvironment(
  userAgent: string,
  isStandalone: boolean,
  isInIframe: boolean
): InstallEnvironment {
  const ua = userAgent || '';
  const isIos = /iphone|ipad|ipod/i.test(ua);
  const isAndroid = /android/i.test(ua);
  const isWindows = /windows/i.test(ua);
  const isMac = /macintosh|mac os x/i.test(ua) && !isIos;

  const isEdge = /edg\//i.test(ua);
  const isChromium =
    (/chrome\//i.test(ua) || /crios\//i.test(ua) || isEdge || /opr\//i.test(ua) || /brave/i.test(ua)) &&
    !/firefox/i.test(ua);

  let platform: PwaPlatform = 'other';
  if (isIos) {
    platform = 'ios';
  } else if (isWindows) {
    if (isEdge) {
      platform = 'windows-edge';
    } else if (isChromium) {
      platform = 'windows-chrome';
    } else {
      platform = 'windows-other';
    }
  } else if (isAndroid) {
    platform = 'android';
  } else if (isMac) {
    platform = 'macos-desktop';
  }

  return {
    platform,
    isWindows,
    isIos,
    isStandalone,
    isInIframe,
    supportsNativePrompt: !isIos && isChromium && !isInIframe,
  };
}

export function shouldShowInstallControl(env: Pick<InstallEnvironment, 'isStandalone'>): boolean {
  return !env.isStandalone;
}

export function getInstallButtonLabel(
  env: Pick<InstallEnvironment, 'platform' | 'isWindows'>,
  _isInstallable: boolean
): string {
  if (env.platform === 'ios' || env.platform === 'android') {
    return 'Install';
  }
  return 'Install';
}

export function validatePwaManifest(manifest: PwaManifestLike | null | undefined): ManifestValidationResult {
  const missing: string[] = [];
  if (!manifest) {
    return { valid: false, missing: ['manifest'] };
  }

  if (!manifest.name || manifest.name.trim().length === 0) {
    missing.push('name');
  }
  if (!manifest.short_name || manifest.short_name.trim().length === 0) {
    missing.push('short_name');
  } else if (manifest.short_name.trim().length > 12) {
    missing.push('short_name<=12');
  }
  if (!manifest.start_url) {
    missing.push('start_url');
  }
  if (manifest.display !== 'standalone' && manifest.display !== 'minimal-ui' && manifest.display !== 'fullscreen') {
    missing.push('display');
  }
  if (!isLandscapeManifestOrientation(manifest.orientation)) {
    missing.push('orientation-landscape');
  }

  const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
  const has192 = icons.some(
    (icon) => icon.sizes.includes('192x192') && (!icon.purpose || icon.purpose.includes('any'))
  );
  const has512Any = icons.some(
    (icon) => icon.sizes.includes('512x512') && (!icon.purpose || icon.purpose.includes('any'))
  );
  const has512Maskable = icons.some(
    (icon) => icon.sizes.includes('512x512') && Boolean(icon.purpose?.includes('maskable'))
  );

  if (!has192) missing.push('icon-192-any');
  if (!has512Any) missing.push('icon-512-any');
  if (!has512Maskable) missing.push('icon-512-maskable');

  return {
    valid: missing.length === 0,
    missing,
  };
}
