import { Router } from 'express';
import { db } from '../db/store';
import {
  extractAuthTokenFromRequest,
  requireAuth,
  verifyAuthToken,
} from '../middleware/auth';
import { realtimeHub } from '../services/realtimeEvents';
import type { AuthContextPayload } from '../types';

export const eventsRouter = Router();

/**
 * POST /api/events/ticket
 * Issues a short-lived (30s) single-use ticket for SSE clients that cannot set
 * Authorization headers or cookies (never put long-lived JWTs in URLs).
 */
eventsRouter.post('/events/ticket', requireAuth, (req, res) => {
  const issued = realtimeHub.issueTicket(req.auth!);
  res.json(issued);
});

/**
 * GET /api/events/stream
 * Server-Sent Events stream scoped strictly by verified JWT companyId and role/subtree.
 * Accepts:
 *   1. Authorization: Bearer <JWT> header
 *   2. HttpOnly ft_session cookie
 *   3. Short-lived one-time ?ticket=<ticket> from POST /api/events/ticket
 * Never accepts long-lived JWTs in query parameters.
 */
eventsRouter.get('/events/stream', async (req, res) => {
  if (typeof req.query.token === 'string' && req.query.token.trim().length > 0) {
    res.status(400).json({
      error:
        'Passing long-lived JWTs in query parameters is not allowed. Use Authorization header, session cookie, or POST /api/events/ticket.',
      code: 'TOKEN_IN_URL_FORBIDDEN',
    });
    return;
  }

  let authPayload: AuthContextPayload | null = null;

  // 1. Short-lived one-time ticket
  if (typeof req.query.ticket === 'string' && req.query.ticket.trim().length > 0) {
    authPayload = realtimeHub.consumeTicket(req.query.ticket);
    if (!authPayload) {
      res.status(401).json({ error: 'Invalid or expired stream ticket.', code: 'INVALID_TICKET' });
      return;
    }
  } else {
    // 2. Authorization Bearer header or HttpOnly session cookie
    const extracted = extractAuthTokenFromRequest(req);
    if (!extracted) {
      res.status(401).json({ error: 'Authentication required for event stream.' });
      return;
    }
    try {
      authPayload = verifyAuthToken(extracted.token);
    } catch {
      res.status(401).json({ error: 'Invalid or expired authentication token.', code: 'SESSION_EXPIRED' });
      return;
    }
  }

  // Re-verify active user & company binding against DB
  const user = await db.findById('users', authPayload.userId);
  if (!user || user.companyId !== authPayload.companyId) {
    res.status(401).json({ error: 'Session is no longer valid.', code: 'SESSION_EXPIRED' });
    return;
  }
  if (user.status !== 'active') {
    res.status(403).json({ error: `Account is ${user.status}. Contact your administrator.` });
    return;
  }

  const verifiedAuth: AuthContextPayload = {
    userId: user._id,
    companyId: user.companyId,
    role: user.role,
  };

  // Configure SSE headers (disable proxy/nginx buffering & compression issues)
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  // Suggest 3s native EventSource retry interval
  res.write('retry: 3000\n');
  res.write(
    `event: connected\ndata: ${JSON.stringify({
      connected: true,
      companyId: verifiedAuth.companyId,
      userId: verifiedAuth.userId,
      role: verifiedAuth.role,
      heartbeatSeconds: 25,
      at: new Date().toISOString(),
    })}\n\n`
  );

  const unsubscribe = realtimeHub.subscribe(verifiedAuth, res);

  req.on('close', () => {
    unsubscribe();
  });
  res.on('close', () => {
    unsubscribe();
  });
});
