import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { db } from '../db/store';
import type { AuditLogDoc, AuthContextPayload, Role, UserDoc } from '../types';
import { hasPermission, type PermissionAction, type PermissionResource } from '../utils/permissions';

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContextPayload;
      currentUser?: UserDoc;
    }
  }
}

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
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Provide Bearer token.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const payload = verifyAuthToken(token);
    const user = await db.findById('users', payload.userId);
    if (!user || user.companyId !== payload.companyId) {
      res.status(401).json({ error: 'Session is no longer valid.' });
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
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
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
