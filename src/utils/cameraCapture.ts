export type CameraFacingMode = 'user' | 'environment';

export interface CameraConstraintOptions {
  facingMode?: CameraFacingMode;
  deviceId?: string;
}

/**
 * Builds an ordered fallback cascade of getUserMedia video constraints
 * so desktop USB webcams, built-in laptop cameras, and mobile front/rear cameras
 * all open reliably without failing on overconstrained properties.
 */
export function buildCameraConstraintCascade(
  options: CameraConstraintOptions = {}
): MediaStreamConstraints[] {
  const cascade: MediaStreamConstraints[] = [];
  const { facingMode = 'user', deviceId } = options;

  if (deviceId) {
    cascade.push({
      video: {
        deviceId: { exact: deviceId },
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    });
    cascade.push({
      video: { deviceId: { exact: deviceId } },
      audio: false,
    });
  } else {
    cascade.push({
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    });
    cascade.push({
      video: { facingMode: { ideal: facingMode } },
      audio: false,
    });
  }

  // Final universal fallback for legacy/virtual webcams
  cascade.push({ video: true, audio: false });
  return cascade;
}

/**
 * Returns true only when a HTMLVideoElement has decoded at least one real frame
 * with non-zero dimensions so drawImage() never captures a blank/black frame.
 */
export function isVideoFrameReady(
  video: Pick<HTMLVideoElement, 'readyState' | 'videoWidth' | 'videoHeight'> | null | undefined
): boolean {
  if (!video) return false;
  return video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
}

/**
 * Classifies a getUserMedia error into a clear, actionable message and indicates
 * whether retrying with looser constraints makes sense.
 */
export function classifyCameraError(err: unknown): {
  retryable: boolean;
  message: string;
} {
  const name =
    typeof err === 'object' && err !== null && 'name' in err
      ? String((err as { name?: unknown }).name)
      : '';
  const msg =
    typeof err === 'object' && err !== null && 'message' in err
      ? String((err as { message?: unknown }).message)
      : '';

  if (
    name === 'OverconstrainedError' ||
    name === 'ConstraintNotSatisfiedError' ||
    name === 'TypeError'
  ) {
    return {
      retryable: true,
      message: 'Camera constraints not supported; retrying with default video settings.',
    };
  }

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return {
      retryable: false,
      message:
        'Camera permission blocked. Allow camera access in browser/system settings, or use Take Photo.',
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      retryable: false,
      message: 'No camera detected. Connect a webcam or pick an image from Pictures.',
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return {
      retryable: false,
      message: 'Camera is currently in use by another app. Close it and try again.',
    };
  }

  return {
    retryable: false,
    message: msg ? `Camera error: ${msg}` : 'Could not access camera on this device.',
  };
}

/**
 * Opens a camera MediaStream using the constraint cascade and cleanly avoids
 * unnecessary retries on hard permission/device-missing errors.
 */
export async function openCameraStreamWithFallback(
  mediaDevices: Pick<MediaDevices, 'getUserMedia'>,
  options: CameraConstraintOptions = {}
): Promise<MediaStream> {
  const cascade = buildCameraConstraintCascade(options);
  let lastError: unknown = null;

  for (let i = 0; i < cascade.length; i++) {
    try {
      return await mediaDevices.getUserMedia(cascade[i]);
    } catch (err) {
      lastError = err;
      const info = classifyCameraError(err);
      // Stop immediately on hard permission denial or missing hardware
      if (!info.retryable && i < cascade.length - 1) {
        const name =
          typeof err === 'object' && err !== null && 'name' in err
            ? String((err as { name?: unknown }).name)
            : '';
        if (
          name === 'NotAllowedError' ||
          name === 'PermissionDeniedError' ||
          name === 'SecurityError' ||
          name === 'NotFoundError' ||
          name === 'DevicesNotFoundError'
        ) {
          throw err;
        }
      }
    }
  }

  throw lastError ?? new Error('Unable to open camera');
}
