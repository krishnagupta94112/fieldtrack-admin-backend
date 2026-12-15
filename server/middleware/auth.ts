import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { db } from '../db/store';
import type { AuditLogDoc, AuthContextPayload, Role, UserDoc } from '../types';
import { hasPermission, type PermissionAction, type PermissionResource } from '../utils/permissions';
import { parseJwtExpirySeconds } from '../utils/realtimeScope';

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContextPayload;
      currentUser?: UserDoc;
    }
  }
}

export const SESSION_COOKIE_NAME = 'ft_session';

// Ephemeral fallback only for dev/preview when JWT_SECRET is unset (never hardcoded)
const FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : FALLBACK_SECRET;
}

export function signAuthToken(payload: AuthContextPayload): string {
  const expiresIn = (process.env.JWT_EXPIRES_IN || '24h') as jwt.SignOptions['expiresIn'];
  return jwt.sign(payload, getJwtSecret(), { expiresIn });
}

export function verifyAuthToken(token: string): AuthContextPayload {
  const decoded = jwt.verify(token, getJwtSecret()) as Partial<AuthContextPayload>;
  if (!decoded.userId || !decoded.companyId || !decoded.role) {
    throw new Error('Malformed token payload');
  }
  return {
    userId: String(decoded.userId),
    companyId: String(decoded.companyId),
    role: decoded.role as Role,
  };
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || proto === 'https';
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAge = parseJwtExpirySeconds(process.env.JWT_EXPIRES_IN || '24h');
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAge}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function extractAuthTokenFromRequest(
  req: Request
): { token: string; source: 'bearer' | 'cookie' } | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return { token, source: 'bearer' };
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim();
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return null;
}

function hasValidCookieCsrfGuard(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  if (req.headers['x-requested-with'] === 'FieldTrack') {
    return true;
  }
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Strips potentially dangerous NoSQL operator keys (starting with $ or containing .) recursively.
 */
function stripUnsafeKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripUnsafeKeys);
  }
  if (value && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (key.startsWith('$') || key.includes('.')) continue;
      clean[key] = stripUnsafeKeys(val);
    }
    return clean;
  }
  return value;
}

export function sanitizeRequestInputs(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === 'object') {
    req.body = stripUnsafeKeys(req.body);
  }
  next();
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const extracted = extractAuthTokenFromRequest(req);
    if (!extracted) {
      res.status(401).json({
        error: 'Authentication required. Provide Bearer token or valid session cookie.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }
    if (extracted.source === 'cookie' && !hasValidCookieCsrfGuard(req)) {
      res.status(403).json({
        error: 'Cross-site request blocked. Missing FieldTrack CSRF header or same-origin header.',
        code: 'CSRF_BLOCKED',
      });
      return;
    }

    const payload = verifyAuthToken(extracted.token);
    const user = await db.findById('users', payload.userId);
    if (!user || user.companyId !== payload.companyId) {
      res.status(401).json({ error: 'Session is no longer valid.', code: 'SESSION_EXPIRED' });
      return;
    }
    if (user.status !== 'active') {
      res.status(403).json({ error: `Account is ${user.status}. Contact your administrator.` });
      return;
    }

    // Never trust client-supplied companyId; always bind from verified JWT & DB record
    req.auth = {
      userId: user._id,
      companyId: user.companyId,
      role: user.role,
    };
    req.currentUser = user;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token.', code: 'SESSION_EXPIRED' });
  }
}

export function requireAdminPanelAccess(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.auth) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.auth.role === 'employee') {
    res.status(403).json({
      error: 'Employee accounts cannot access admin endpoints. Use the mobile API.',
    });
    return;
  }
  next();
}

export function requirePermission(resource: PermissionResource, action: PermissionAction) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!hasPermission(req.auth.role, resource, action)) {
      res.status(403).json({
        error: `Insufficient permissions: role "${req.auth.role}" cannot ${action} ${resource}.`,
      });
      return;
    }
    next();
  };
}

export function sanitizeUserForClient(user: UserDoc) {
  const { passwordHash: _pw, devicePinHash: _pin, ...safe } = user;
  return {
    ...safe,
    hasDevicePin: Boolean(_pin),
  };
}

export async function recordAuditLog(params: {
  companyId: string;
  actorId: string;
  actorName: string;
  action: AuditLogDoc['action'];
  entity: string;
  entityId: string;
  beforeSummary?: Record<string, unknown> | null;
  afterSummary?: Record<string, unknown> | null;
}): Promise<void> {
  await db.insert('auditLogs', {
    companyId: params.companyId,
    actorId: params.actorId,
    actorName: params.actorName,
    action: params.action,
    entity: params.entity,
    entityId: params.entityId,
    beforeSummary: params.beforeSummary ?? null,
    afterSummary: params.afterSummary ?? null,
  });
}
