import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { DomainError } from './src/domain/errors.ts';
import {
  hashPassword,
  verifyPassword,
  signSessionToken,
  requireAuth,
  requireRole,
  extractBearerUser,
  type AuthenticatedRequest,
  type UserRole,
} from './server/auth.ts';
import {
  listEvents,
  createBookingHold,
  completeMockPayment,
  cancelAndRefundBooking,
  joinWaitlist,
  listUserBookings,
  listUserWaitlist,
  claimWaitlistOffer,
  verifyAndCheckInTicket,
  createOrganizerEvent,
  updateOrganizerEvent,
  addOrganizerTier,
  publishOrganizerEvent,
  listOrganizerBookings,
  runOversellRaceTest,
  runLookupBenchmark,
  listRecentDomainEvents,
  listSavedPhrases,
  savePhrase,
  deletePhrase,
  createUser,
  findUserByEmail,
  sweepExpirations,
} from './server/db.ts';
import { attachLiveTranslateBridge } from './server/liveTranslate.ts';
import { filterAndSortEvents, type EventSortKey } from './src/domain/sort.ts';
import { STATE_MACHINE_EDGES } from './src/domain/stateMachine.ts';
import { REFUND_POLICY_TIERS } from './src/domain/refundPolicy.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createRateLimiter(options: { windowMs: number; max: number; message: string }) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= now) buckets.delete(key);
    }
  }, options.windowMs);
  cleanup.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const forwarded = req.headers['x-forwarded-for'];
    const clientIp =
      (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : undefined) ||
      req.ip ||
      req.socket.remoteAddress ||
      'unknown';
    const key = `${clientIp}:${req.baseUrl}`;
    const now = Date.now();
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;

    const remaining = Math.max(0, options.max - entry.count);
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (entry.count > options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: options.message,
        code: 'RATE_LIMITED',
        retryAfterSec,
      });
      return;
    }
    next();
  };
}

async function bootstrap() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Iframe-safe HTTP security headers (intentionally omits X-Frame-Options: DENY for preview embedding).
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    next();
  });

  // Explicit allow-list CORS for split frontend/backend hosting (e.g., Vercel -> Render/Railway).
  const allowedOrigins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (allowedOrigins.length > 0) {
    app.use((req, res, next) => {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
      if (origin && allowedOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
        res.setHeader('Access-Control-Max-Age', '600');
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
    });
  }

  const apiLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 180,
    message: 'Too many requests. Please wait a moment and try again.',
  });
  const sensitiveLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 25,
    message: 'Too many authentication or check-in attempts. Please wait a minute.',
  });

  app.use('/api', apiLimiter);
  app.use('/api/auth/login', sensitiveLimiter);
  app.use('/api/auth/register', sensitiveLimiter);
  app.use('/api/staff/check-in', sensitiveLimiter);
  app.use(express.json({ limit: '256kb' }));

  // Periodic background sweep for expired payment holds and FIFO waitlist offers.
  const sweepTimer = setInterval(() => {
    try {
      sweepExpirations(Date.now());
    } catch {
      // keep interval alive
    }
  }, 15_000);
  sweepTimer.unref();

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'passlingo-api',
      timestamp: new Date().toISOString(),
      liveTranslateConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // ---- Auth ----
  app.post('/api/auth/register', (req, res, next) => {
    try {
      const { name, email, password, role } = req.body as {
        name?: string;
        email?: string;
        password?: string;
        role?: UserRole;
      };
      if (
        !name?.trim() ||
        !email?.trim() ||
        !EMAIL_PATTERN.test(email.trim()) ||
        !password ||
        password.length < 6
      ) {
        throw new DomainError(
          'INVALID_INPUT',
          'Provide your name, a valid email, and a password of at least 6 characters.',
          400,
        );
      }
      const allowedRoles: UserRole[] = ['attendee', 'organizer', 'staff'];
      const chosenRole: UserRole = role && allowedRoles.includes(role) ? role : 'attendee';
      const user = createUser({
        name,
        email,
        passwordHash: hashPassword(password),
        role: chosenRole,
      });
      const token = signSessionToken(user);
      res.status(201).json({ user, token });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', (req, res, next) => {
    try {
      const { email, password } = req.body as { email?: string; password?: string };
      if (!email?.trim() || !password) {
        throw new DomainError('INVALID_INPUT', 'Email and password are required.', 400);
      }
      const record = findUserByEmail(email);
      if (!record || !verifyPassword(password, record.password_hash)) {
        throw new DomainError('UNAUTHORIZED', 'Invalid email or password.', 401);
      }
      const user = { id: record.id, name: record.name, email: record.email, role: record.role };
      const token = signSessionToken(user);
      res.json({ user, token });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/me', (req, res) => {
    const user = extractBearerUser(req);
    if (!user) {
      res.status(401).json({ error: 'Not signed in', code: 'UNAUTHORIZED' });
      return;
    }
    res.json({ user });
  });

  // ---- Events (Public read, custom merge sort) ----
  app.get('/api/events', (req, res) => {
    sweepExpirations(Date.now());
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const category = typeof req.query.category === 'string' ? req.query.category : 'All';
    const sortKey = (typeof req.query.sort === 'string' ? req.query.sort : 'date_asc') as EventSortKey;
    const allPublished = listEvents();
    const sorted = filterAndSortEvents(allPublished, { query, category, sortKey });
    res.json({ events: sorted, total: sorted.length });
  });

  // ---- Attendee Bookings & Waitlist ----
  app.post('/api/bookings', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const { eventId, tierId, quantity, attendeeName } = req.body as {
        eventId?: string;
        tierId?: string;
        quantity?: number;
        attendeeName?: string;
      };
      if (!eventId || !tierId) {
        throw new DomainError('INVALID_INPUT', 'eventId and tierId are required.', 400);
      }
      const booking = createBookingHold(req.user!, {
        eventId,
        tierId,
        quantity: Number(quantity),
        attendeeName,
      });
      res.status(201).json({ booking });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bookings/:id/pay', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const booking = completeMockPayment(req.user!, req.params.id);
      res.json({ booking });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/bookings/:id/cancel', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const booking = cancelAndRefundBooking(req.user!, req.params.id, Date.now());
      res.json({ booking });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/my/bookings', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ bookings: listUserBookings(req.user!.id) });
  });

  app.get('/api/my/waitlist', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ waitlist: listUserWaitlist(req.user!.id) });
  });

  app.post('/api/waitlist', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const { eventId, tierId, quantity } = req.body as {
        eventId?: string;
        tierId?: string;
        quantity?: number;
      };
      if (!eventId || !tierId) {
        throw new DomainError('INVALID_INPUT', 'eventId and tierId are required.', 400);
      }
      const entry = joinWaitlist(req.user!, { eventId, tierId, quantity: Number(quantity ?? 1) });
      res.status(201).json({ entry });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/waitlist/:id/claim', requireAuth, (req: AuthenticatedRequest, res, next) => {
    try {
      const booking = claimWaitlistOffer(req.user!, req.params.id);
      res.status(201).json({ booking });
    } catch (err) {
      next(err);
    }
  });

  // ---- Organizer Routes ----
  app.get('/api/organizer/overview', requireRole('organizer'), (req: AuthenticatedRequest, res) => {
    const events = listEvents({ includeDraftsForOrganizerId: req.user!.id });
    const bookings = listOrganizerBookings(req.user!.id);
    res.json({ events, bookings });
  });

  app.post('/api/organizer/events', requireRole('organizer'), (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as {
        title?: string;
        city?: string;
        venue?: string;
        category?: string;
        languages?: string;
        description?: string;
        startAt?: string;
        status?: 'DRAFT' | 'PUBLISHED';
        tierName?: string;
        priceCents?: number;
        capacity?: number;
      };
      if (!body.title?.trim() || !body.city?.trim() || !body.venue?.trim() || !body.startAt) {
        throw new DomainError('INVALID_INPUT', 'Title, city, venue, and start date are required.', 400);
      }
      if (Number.isNaN(Date.parse(body.startAt))) {
        throw new DomainError('INVALID_INPUT', 'Provide a valid event start date and time.', 400);
      }
      const created = createOrganizerEvent(req.user!, {
        title: body.title,
        city: body.city,
        venue: body.venue,
        category: body.category || 'Engineering',
        languages: body.languages || 'English · Spanish',
        description: body.description || 'International event with live two-way interpretation.',
        startAt: body.startAt,
        status: body.status === 'DRAFT' ? 'DRAFT' : 'PUBLISHED',
        tierName: body.tierName || 'General Admission',
        priceCents: Number(body.priceCents ?? 0),
        capacity: Number(body.capacity ?? 40),
      });
      res.status(201).json({ event: created });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/organizer/events/:id', requireRole('organizer'), (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as {
        title?: string;
        city?: string;
        venue?: string;
        category?: string;
        languages?: string;
        description?: string;
        startAt?: string;
        status?: 'DRAFT' | 'PUBLISHED';
      };
      if (body.startAt && Number.isNaN(Date.parse(body.startAt))) {
        throw new DomainError('INVALID_INPUT', 'Provide a valid event start date and time.', 400);
      }
      const updated = updateOrganizerEvent(req.user!, req.params.id, body);
      res.json({ event: updated });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/organizer/events/:id/tiers', requireRole('organizer'), (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as {
        name?: string;
        priceCents?: number;
        capacity?: number;
        currency?: string;
      };
      if (!body.name?.trim()) {
        throw new DomainError('INVALID_INPUT', 'Tier name is required.', 400);
      }
      const updated = addOrganizerTier(req.user!, req.params.id, {
        name: body.name,
        priceCents: Number(body.priceCents ?? 0),
        capacity: Number(body.capacity ?? 0),
        currency: body.currency,
      });
      res.status(201).json({ event: updated });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/organizer/events/:id/publish', requireRole('organizer'), (req: AuthenticatedRequest, res, next) => {
    try {
      res.json(publishOrganizerEvent(req.user!, req.params.id));
    } catch (err) {
      next(err);
    }
  });

  // ---- Staff Door Check-in ----
  app.post('/api/staff/check-in', requireRole('staff'), (req: AuthenticatedRequest, res, next) => {
    try {
      const { token } = req.body as { token?: string };
      if (!token?.trim()) {
        throw new DomainError('INVALID_SIGNATURE', 'Paste or scan a QR ticket token.', 400);
      }
      const result = verifyAndCheckInTicket(req.user!, token);
      res.json({ admitted: true, ticket: result });
    } catch (err) {
      next(err);
    }
  });

  // ---- Saved Interpreter Phrases ----
  app.get('/api/phrases', (_req, res) => {
    res.json({ phrases: listSavedPhrases() });
  });

  app.post('/api/phrases', (req, res, next) => {
    try {
      const { sourceLang, targetLang, sourceText, translatedText } = req.body as {
        sourceLang?: string;
        targetLang?: string;
        sourceText?: string;
        translatedText?: string;
      };
      if (!sourceText?.trim() || !translatedText?.trim()) {
        throw new DomainError('INVALID_INPUT', 'Source and translated text are required.', 400);
      }
      const phrase = savePhrase({
        sourceLang: sourceLang || 'en',
        targetLang: targetLang || 'es',
        sourceText,
        translatedText,
      });
      res.status(201).json({ phrase });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/phrases/:id', (req, res) => {
    deletePhrase(req.params.id);
    res.json({ deleted: true });
  });

  // ---- Engineering Lab & Event-Driven Diagnostics ----
  app.get('/api/lab/overview', (_req, res) => {
    res.json({
      stateMachineEdges: STATE_MACHINE_EDGES,
      refundPolicyTiers: REFUND_POLICY_TIERS,
      domainEvents: listRecentDomainEvents(30),
    });
  });

  app.post('/api/lab/race-test', (req, res) => {
    const requested = Number((req.body as { buyers?: number })?.buyers ?? 50);
    const buyers = Math.min(200, Math.max(5, Number.isFinite(requested) ? Math.floor(requested) : 50));
    const report = runOversellRaceTest(buyers);
    res.json({ report });
  });

  app.post('/api/lab/benchmark', (req, res) => {
    const total = Math.min(100000, Math.max(1000, Number((req.body as { total?: number })?.total ?? 25000)));
    const report = runLookupBenchmark(total, 500);
    res.json({ report });
  });

  // Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainError) {
      res.status(err.httpStatus).json({
        error: err.message,
        code: err.code,
        details: err.details,
      });
      return;
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    res.status(500).json({ error: message, code: 'INTERNAL_ERROR' });
  });

  // Static / Vite middleware
  const httpServer = http.createServer(app);
  attachLiveTranslateBridge(httpServer);

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Passlingo server listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start Passlingo server:', err);
  process.exit(1);
});
