import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { DomainError } from '../src/domain/errors.ts';

export type UserRole = 'organizer' | 'attendee' | 'staff';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function signSessionToken(user: AuthUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      exp: Date.now() + SESSION_TTL_MS,
    }),
    'utf8',
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): AuthUser | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sub: string;
      name: string;
      email: string;
      role: UserRole;
      exp: number;
    };
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    if (!['organizer', 'attendee', 'staff'].includes(parsed.role)) return null;
    return { id: parsed.sub, name: parsed.name, email: parsed.email, role: parsed.role };
  } catch {
    return null;
  }
}

export function extractBearerUser(req: Request): AuthUser | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  if (!token) return null;
  return verifySessionToken(token);
}

export function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const user = extractBearerUser(req);
  if (!user) {
    next(new DomainError('UNAUTHORIZED', 'Please sign in to perform this action.', 401));
    return;
  }
  req.user = user;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    const user = extractBearerUser(req);
    if (!user) {
      next(new DomainError('UNAUTHORIZED', 'Please sign in to continue.', 401));
      return;
    }
    if (!roles.includes(user.role)) {
      next(
        new DomainError(
          'FORBIDDEN',
          `This action requires the ${roles.join(' or ')} role.`,
          403,
        ),
      );
      return;
    }
    req.user = user;
    next();
  };
}
