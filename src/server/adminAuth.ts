import crypto from 'crypto';

export const ADMIN_OPERATOR_CALLSIGN = 'ZS1AR';
export const MIN_ADMIN_PASSCODE_LENGTH = 6;
export const MAX_ADMIN_PASSCODE_LENGTH = 64;
export const ADMIN_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 8;
const LOCKOUT_WINDOW_MS = 5 * 60 * 1000;

export interface SaltedPasscodeHash {
  salt: string;
  hash: string;
}

export interface AdminSessionRecord {
  operator: string;
  expiresAt: number;
}

export interface AdminStatusPayload {
  requiredOperator: string;
  configured: boolean;
  requiresSetup: boolean;
  authSource: 'env' | 'claimed' | 'unconfigured';
}

export function sanitizeAdminOperator(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 12);
}

export function isValidSaltedHash(value: unknown): value is SaltedPasscodeHash {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.salt === 'string' &&
    /^[a-f0-9]{16,128}$/i.test(v.salt) &&
    typeof v.hash === 'string' &&
    /^[a-f0-9]{64}$/i.test(v.hash)
  );
}

export function hashPasscode(passcode: string, saltHex?: string): SaltedPasscodeHash {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 32).toString('hex');
  return { salt, hash: derived };
}

export function verifyPasscodeAgainst(
  candidate: string,
  expectedPlainOrCred: string | SaltedPasscodeHash
): boolean {
  if (!candidate) return false;
  if (typeof expectedPlainOrCred === 'string') {
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(expectedPlainOrCred).digest();
    return crypto.timingSafeEqual(a, b);
  }
  if (!isValidSaltedHash(expectedPlainOrCred)) return false;
  const derived = crypto.scryptSync(candidate, expectedPlainOrCred.salt, 32);
  const expectedBuf = Buffer.from(expectedPlainOrCred.hash, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export interface AdminAuthManagerOptions {
  sessionSecret: string;
  getEnvPasscode: () => string;
  initialClaimedCred?: SaltedPasscodeHash | null;
  onClaimedCredChange?: (cred: SaltedPasscodeHash | null) => void;
  now?: () => number;
}

export class AdminAuthManager {
  private readonly sessionSecret: string;
  private readonly getEnvPasscode: () => string;
  private readonly onClaimedCredChange?: (cred: SaltedPasscodeHash | null) => void;
  private readonly now: () => number;
  private claimedCred: SaltedPasscodeHash | null;
  private readonly sessions = new Map<string, AdminSessionRecord>();
  private readonly failedAttempts = new Map<string, { count: number; resetAt: number }>();

  constructor(options: AdminAuthManagerOptions) {
    this.sessionSecret = options.sessionSecret;
    this.getEnvPasscode = options.getEnvPasscode;
    this.onClaimedCredChange = options.onClaimedCredChange;
    this.now = options.now ?? (() => Date.now());
    this.claimedCred =
      options.initialClaimedCred && isValidSaltedHash(options.initialClaimedCred)
        ? options.initialClaimedCred
        : null;
  }

  loadClaimedCred(cred: unknown): void {
    if (isValidSaltedHash(cred)) {
      this.claimedCred = cred;
    }
  }

  getClaimedCred(): SaltedPasscodeHash | null {
    return this.claimedCred;
  }

  getStatus(): AdminStatusPayload {
    const envPass = this.getEnvPasscode().trim();
    if (envPass) {
      return {
        requiredOperator: ADMIN_OPERATOR_CALLSIGN,
        configured: true,
        requiresSetup: false,
        authSource: 'env',
      };
    }
    if (this.claimedCred) {
      return {
        requiredOperator: ADMIN_OPERATOR_CALLSIGN,
        configured: true,
        requiresSetup: false,
        authSource: 'claimed',
      };
    }
    return {
      requiredOperator: ADMIN_OPERATOR_CALLSIGN,
      configured: false,
      requiresSetup: true,
      authSource: 'unconfigured',
    };
  }

  private checkRateLimit(clientKey: string): boolean {
    const current = this.now();
    const record = this.failedAttempts.get(clientKey);
    if (!record) return true;
    if (current > record.resetAt) {
      this.failedAttempts.delete(clientKey);
      return true;
    }
    return record.count < MAX_FAILED_ATTEMPTS;
  }

  private recordFailure(clientKey: string): void {
    const current = this.now();
    const record = this.failedAttempts.get(clientKey);
    if (!record || current > record.resetAt) {
      this.failedAttempts.set(clientKey, { count: 1, resetAt: current + LOCKOUT_WINDOW_MS });
      return;
    }
    record.count += 1;
  }

  private clearFailures(clientKey: string): void {
    this.failedAttempts.delete(clientKey);
  }

  issueToken(): { token: string; expiresAt: number } {
    const nonce = crypto.randomBytes(24).toString('hex');
    const sig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(`${ADMIN_OPERATOR_CALLSIGN}:${nonce}`)
      .digest('hex');
    const token = `${nonce}.${sig}`;
    const expiresAt = this.now() + ADMIN_SESSION_TTL_MS;
    this.sessions.set(token, { operator: ADMIN_OPERATOR_CALLSIGN, expiresAt });
    return { token, expiresAt };
  }

  verifyBearer(authHeader: string | undefined): boolean {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) return false;
    const session = this.sessions.get(token);
    if (!session) return false;
    if (this.now() > session.expiresAt) {
      this.sessions.delete(token);
      return false;
    }
    return session.operator === ADMIN_OPERATOR_CALLSIGN;
  }

  revokeBearer(authHeader: string | undefined): boolean {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
    const token = authHeader.slice('Bearer '.length).trim();
    return this.sessions.delete(token);
  }

  setup(
    operatorRaw: unknown,
    passcodeRaw: unknown
  ): { ok: true; operator: string; token: string; expiresAt: number } | { ok: false; status: number; error: string } {
    const envPass = this.getEnvPasscode().trim();
    if (envPass || this.claimedCred) {
      return { ok: false, status: 409, error: 'Admin passcode is already configured. Please sign in.' };
    }

    const operator = sanitizeAdminOperator(operatorRaw);
    const passcode = typeof passcodeRaw === 'string' ? passcodeRaw.trim() : '';

    if (operator !== ADMIN_OPERATOR_CALLSIGN) {
      return {
        ok: false,
        status: 403,
        error: `Admin panel access is restricted solely to ${ADMIN_OPERATOR_CALLSIGN}.`,
      };
    }

    if (passcode.length < MIN_ADMIN_PASSCODE_LENGTH || passcode.length > MAX_ADMIN_PASSCODE_LENGTH) {
      return {
        ok: false,
        status: 400,
        error: `Passcode must be between ${MIN_ADMIN_PASSCODE_LENGTH} and ${MAX_ADMIN_PASSCODE_LENGTH} characters.`,
      };
    }

    this.claimedCred = hashPasscode(passcode);
    this.onClaimedCredChange?.(this.claimedCred);
    const session = this.issueToken();
    return { ok: true, operator: ADMIN_OPERATOR_CALLSIGN, ...session };
  }

  login(
    operatorRaw: unknown,
    passcodeRaw: unknown,
    clientKey = 'default'
  ): { ok: true; operator: string; token: string; expiresAt: number } | { ok: false; status: number; error: string } {
    if (!this.checkRateLimit(clientKey)) {
      return {
        ok: false,
        status: 429,
        error: 'Too many failed sign-in attempts. Please wait a few minutes and try again.',
      };
    }

    const operator = sanitizeAdminOperator(operatorRaw);
    const passcode = typeof passcodeRaw === 'string' ? passcodeRaw.trim() : '';

    if (operator !== ADMIN_OPERATOR_CALLSIGN) {
      this.recordFailure(clientKey);
      return {
        ok: false,
        status: 403,
        error: `Only ${ADMIN_OPERATOR_CALLSIGN} is authorized to access the admin console.`,
      };
    }

    const envPass = this.getEnvPasscode().trim();
    const expectedCred = envPass || this.claimedCred;
    if (!expectedCred) {
      return {
        ok: false,
        status: 412,
        error: 'Admin passcode not yet initialized. Complete first-run setup.',
      };
    }

    if (!passcode || !verifyPasscodeAgainst(passcode, expectedCred)) {
      this.recordFailure(clientKey);
      return { ok: false, status: 401, error: `Invalid admin password for ${ADMIN_OPERATOR_CALLSIGN}.` };
    }

    this.clearFailures(clientKey);
    const session = this.issueToken();
    return { ok: true, operator: ADMIN_OPERATOR_CALLSIGN, ...session };
  }

  changePassword(
    authHeader: string | undefined,
    currentPasscodeRaw: unknown,
    newPasscodeRaw: unknown
  ): { ok: true } | { ok: false; status: number; error: string } {
    if (!this.verifyBearer(authHeader)) {
      return { ok: false, status: 401, error: `${ADMIN_OPERATOR_CALLSIGN} admin authentication required.` };
    }

    const envPass = this.getEnvPasscode().trim();
    if (envPass) {
      return {
        ok: false,
        status: 409,
        error: 'Admin password is managed by the ADMIN_PASSCODE environment secret. Update it in Secrets.',
      };
    }

    const currentPasscode = typeof currentPasscodeRaw === 'string' ? currentPasscodeRaw.trim() : '';
    const newPasscode = typeof newPasscodeRaw === 'string' ? newPasscodeRaw.trim() : '';

    if (!this.claimedCred || !verifyPasscodeAgainst(currentPasscode, this.claimedCred)) {
      return { ok: false, status: 401, error: 'Current password is incorrect.' };
    }

    if (newPasscode.length < MIN_ADMIN_PASSCODE_LENGTH || newPasscode.length > MAX_ADMIN_PASSCODE_LENGTH) {
      return {
        ok: false,
        status: 400,
        error: `New password must be between ${MIN_ADMIN_PASSCODE_LENGTH} and ${MAX_ADMIN_PASSCODE_LENGTH} characters.`,
      };
    }

    this.claimedCred = hashPasscode(newPasscode);
    this.onClaimedCredChange?.(this.claimedCred);
    return { ok: true };
  }
}
