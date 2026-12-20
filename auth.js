const session = require('express-session');
const PgStore = require('connect-pg-simple')(session);
const { rateLimit } = require('express-rate-limit');
const helmet = require('helmet');
const argon2 = require('argon2');
const path = require('node:path');

const production = process.env.NODE_ENV === 'production';

async function prepareOwner(db) {

  const owner = await db.oneOrNone("SELECT username FROM users WHERE username = 'owner'");
  if (owner) return;

  const password = process.env.INITIAL_OWNER_PASSWORD;
  if (!password || password.length < 8) throw new Error('Missing initial owner password');
  const hash = await argon2.hash(password, { type: argon2.argon2id });
  await db.none("INSERT INTO users (username, password) VALUES ('owner', $1) ON CONFLICT DO NOTHING", [hash]);
}

function protect(app, db) {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('Set a random SESSION_SECRET');
  if (production) app.set('trust proxy', 1);
  app.use(helmet({
    strictTransportSecurity: production,
    contentSecurityPolicy: { directives: {
      'upgrade-insecure-requests': production ? [] : null,
      'script-src': ["'self'"],
      'frame-ancestors': ["'none'"]
    }}
  }));
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (production && !req.secure && req.path !== '/healthz') return res.sendStatus(403);
    // Cross-origin scripts cannot set this header without CORS permission.
    if (!['GET', 'HEAD'].includes(req.method) &&
        (req.get('X-Calendar-Request') !== '1' || req.get('Sec-Fetch-Site') === 'cross-site')) {
      return res.sendStatus(403);
    }
    next();
  });
  app.get('/login', (_, res) => res.sendFile(path.join(__dirname, 'login.html')));
  app.get('/login.js', (_, res) => res.sendFile(path.join(__dirname, 'login.js')));
  app.get('/healthz', async (_, res) => {
    try {
      await db.one('SELECT 1');
      res.sendStatus(200);
    } catch {
      res.sendStatus(503);
    }
  });

  const name = production ? '__Host-calendar' : 'calendar';
  app.use(session({
    name, secret,
    store: new PgStore({ pool: db.$pool, createTableIfMissing: true }),
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, secure: production, sameSite: 'lax', maxAge: 3600000 }
  }));

  const limiter = rateLimit({ windowMs: 15 * 60000, limit: 8, skipSuccessfulRequests: true });
  app.post('/api/login', limiter, async (req, res, next) => {
    try {
      const { username, password } = req.body || {};
      if (typeof password !== 'string' || password.length > 256) return res.sendStatus(400);
      const owner = await db.one("SELECT password FROM users WHERE username = 'owner'");
      if (!await argon2.verify(owner.password, password) || username !== 'owner') {
        return res.sendStatus(401);
      }
      req.session.regenerate(err => {
        if (err) return next(err);
        req.session.owner = true;
        req.session.username = username;
        req.session.save(error => error ? next(error) : res.sendStatus(204));
      });
    } catch (err) {
      next(err);
    }
  });

  app.use((req, res, next) => {
    if (req.session.owner === true) return next();
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Sign in required' });
    res.redirect('/login');
  });

  app.get('/api/me', (req, res) => {
    res.json({ username: req.session.username || 'owner' });
  });

  app.get('/password', (_, res) => res.sendFile(path.join(__dirname, 'password.html')));
  app.get('/password.js', (_, res) => res.sendFile(path.join(__dirname, 'password.js')));

  app.post('/api/password', limiter, async (req, res, next) => {
    try {
      const { current, password, confirm } = req.body || {};
      if (typeof current !== 'string' || current.length > 256 ||
          typeof password !== 'string' || password.length < 8 || password.length > 256 ||
          password !== confirm || current === password) {
        return res.sendStatus(400);
      }

      const owner = await db.one("SELECT password FROM users WHERE username = 'owner'");
      if (!await argon2.verify(owner.password, current)) return res.sendStatus(403);

      const hash = await argon2.hash(password, { type: argon2.argon2id });
      await db.tx(async tx => {
        await tx.one("UPDATE users SET password = $1 WHERE username = 'owner' AND password = $2 RETURNING username",
          [hash, owner.password]);
        await tx.none("DELETE FROM session WHERE sess->>'owner' = 'true'");
      });
      req.session = null;
      res.clearCookie(name, { secure: production, path: '/' });
      res.sendStatus(204);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/logout', (req, res, next) => {
    req.session.destroy(err => {
      if (err) return next(err);
      res.clearCookie(name, { secure: production, path: '/' });
      res.sendStatus(204);
    });
  });
}

module.exports = { protect, prepareOwner };
