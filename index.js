const express = require('express');
const pgp = require('pg-promise')();
const path = require('path');
require('dotenv').config();
const twilio = require('twilio');

const app = express();

const { protect, prepareOwner } = require('./auth');

let dbConfig;

if (process.env.DATABASE_URL) {
  // Render's private database host uses a self-signed TLS certificate.
  const host = new URL(process.env.DATABASE_URL).hostname;
  const internal = process.env.RENDER === 'true' && /^dpg-[a-z0-9-]+$/.test(host);
  dbConfig = {
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: !internal }
  };
  console.log('Using Render database configuration (with SSL)');
} else {
  dbConfig = {
    host: process.env.POSTGRES_HOST || "db",
    port: process.env.POSTGRES_PORT || 5432,
    database: process.env.POSTGRES_DB || "cleaning_db",
    user: process.env.POSTGRES_USER || "betty_user",
    password: process.env.POSTGRES_PASSWORD,
    ssl: false
  };
  console.log('Using local Docker database configuration');
}

const db = pgp(dbConfig);
app.use(express.json({ limit: '32kb' }));
protect(app, db);

app.use('/bootstrap', express.static(path.join(__dirname, 'node_modules/bootstrap/dist')));
app.use('/icons', express.static(path.join(__dirname, 'node_modules/@fortawesome/fontawesome-free')));
for (const file of ['index.html', 'employee.html', 'script.js', 'mobile.js', 'style.css']) {
  app.get('/' + file, (_req, res) => res.sendFile(path.join(__dirname, file)));
}

const hasTwilio =
  process.env.ENABLE_SMS === 'true' &&
  !!process.env.TWILIO_ACCOUNT_SID &&
  !!process.env.TWILIO_AUTH_TOKEN &&
  (process.env.TWILIO_MESSAGING_SERVICE_SID || process.env.TWILIO_FROM_NUMBER);

const twilioClient = hasTwilio
  ? twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
  : null;

function computeRemindAt(job_date, job_time, minutesBefore) {
  if (!job_date || !job_time) return null;

  const dt = new Date(`${job_date}T${job_time}:00`);
  if (Number.isNaN(dt.getTime())) return null;

  const mins = Number(minutesBefore) || 0;
  dt.setMinutes(dt.getMinutes() - mins);
  return dt;
}

async function sendReminderSMS(to, body) {
  if (!hasTwilio) throw new Error('Twilio env vars missing');
  if (!twilioClient) throw new Error('Twilio client not initialized');

  const msg = {
    to,
    body,
  };

  if (process.env.TWILIO_MESSAGING_SERVICE_SID) {
    msg.messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;
  } else {
    msg.from = process.env.TWILIO_FROM_NUMBER;
  }

  return twilioClient.messages.create(msg);
}

app.get('/api/health', async (_req, res) => {
  try {
    await db.one('SELECT 1 as ok');
    res.json({
      database: 'connected',
      environment: process.env.DATABASE_URL ? 'Render/Production' : 'Local Development',
      twilio: hasTwilio ? 'configured' : 'disabled',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({
      database: 'disconnected',
      error: 'Database request failed',
      environment: process.env.DATABASE_URL ? 'Render' : 'Local',
    });
  }
});

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/api/events', async (_req, res) => {
  try {
    const rows = await db.any(`
      SELECT
        id,
        client_name,
        job_type,
        to_char(job_date, 'YYYY-MM-DD') AS job_date,  -- normalized
        to_char(job_time, 'HH24:MI')    AS job_time,  -- normalized
        payment_amount,
        employee_hours,
        employee_payment,
        notes,
        reminder_phone,
        CASE WHEN remind_at IS NULL THEN NULL
            ELSE to_char(remind_at, 'YYYY-MM-DD"T"HH24:MI:SSOF')
        END AS remind_at,
        reminder_sent,
        created_at
      FROM events
      ORDER BY job_date, job_time
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Database request failed' });
  }
});

app.post('/api/events', async (req, res) => {
  try {
    const {
      client_name,
      job_type = 'cleaning',
      job_date,
      job_time,
      payment_amount = 0,
      employee_hours = 0,
      employee_payment = 0,
      notes = null,
      reminder_phone = null,
      reminder_minutes = 0
    } = req.body;

    if (!client_name?.trim()) {
      return res.status(400).json({ error: 'Client name required' });
    }
    if (!job_date) {
      return res.status(400).json({ error: 'Job date required' });
    }
    if (!job_time) {
      return res.status(400).json({ error: 'Job time required' });
    }

    let phone = hasTwilio && reminder_phone ? String(reminder_phone).trim() : null;

    if (phone) {
      phone = phone.replace(/[^\d+]/g, '');

      if (/^\d{10}$/.test(phone)) phone = `+1${phone}`;

      if (/^1\d{10}$/.test(phone)) phone = `+${phone}`;

      if (!/^\+\d{10,15}$/.test(phone)) {
        return res.status(400).json({
          error: 'Invalid reminder_phone. Use E.164 like +12025550123'
        });
      }
    }

    const remind_at = phone ? computeRemindAt(job_date, job_time, reminder_minutes) : null;

    const row = await db.one(
      `INSERT INTO events
       (client_name, job_type, job_date, job_time, payment_amount, employee_hours, employee_payment, notes, reminder_phone, remind_at, reminder_sent)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false)
       RETURNING *`,
      [client_name.trim(), job_type, job_date, job_time, payment_amount, employee_hours, employee_payment, notes, phone, remind_at]
    );
    res.status(201).json(row);
  } catch (err) {
  console.error('POST /api/events error:', err);
  res.status(500).json({ error: 'Database request failed' });
  }
});

app.delete('/api/events/:id', async (req, res) => {
  try {
    const { id } = req.params; // UUID
    const result = await db.result('DELETE FROM events WHERE id = $1', [id]);
    if (result.rowCount === 0) return res.status(404).json({ error: 'Event not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/events error:', err);
    res.status(500).json({ error: 'Database request failed' });
  }
});

app.get('/api/payments', async (_req, res) => {
  try {
    const rows = await db.any(`
      SELECT
        id,
        employee_name,
        amount,
        to_char(payment_date, 'YYYY-MM-DD') AS payment_date,  -- normalized
        related_event,
        created_at
      FROM payments
      ORDER BY payment_date
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Database request failed' });
  }
});

app.post('/api/payments', async (req, res) => {
  try {
    const { employee_name, amount, payment_date, related_event = null } = req.body;
    const row = await db.one(
      `INSERT INTO payments (employee_name, amount, payment_date, related_event)
       VALUES ($1,$2,$3,$4)
       RETURNING *`,
      [employee_name, amount, payment_date || new Date(), related_event]
    );
    res.status(201).json(row);
  } catch (err) {
    res.status(500).json({ error: 'Database request failed' });
  }
});

app.get('/api/employees', async (_req, res, next) => {
  try {
    res.json(await db.any('SELECT id, name FROM employees WHERE active ORDER BY lower(name)'));
  } catch (err) {
    next(err);
  }
});

app.post('/api/employees', async (req, res, next) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > 100 || name.includes('\0')) {
    return res.status(400).json({ error: 'Enter a name of up to 100 characters.' });
  }
  try {
    const employee = await db.oneOrNone(
      `INSERT INTO employees (name) VALUES ($1)
       ON CONFLICT (lower(name)) DO UPDATE SET active = TRUE
       WHERE NOT employees.active RETURNING id, name`, [name]
    );
    if (!employee) return res.status(409).json({ error: 'Employee already exists' });
    res.status(201).json(employee);
  } catch (err) {
    next(err);
  }
});

// Older records have a name but no employee ID. Show these separately before deletion.
async function removalCounts(tx, employee) {
  return tx.one(`
    SELECT count(*) FILTER (WHERE employee_id = $1)::int AS linked,
           count(*) FILTER (WHERE employee_id IS NULL)::int AS legacy,
           (SELECT count(*)::int FROM payments WHERE lower(trim(employee_name)) = lower($2)) AS payments
    FROM work_entries
    WHERE employee_id = $1 OR (employee_id IS NULL AND lower(trim(employee_name)) = lower($2))
  `, [employee.id, employee.name]);
}

app.get('/api/employees/:id/removal', async (req, res, next) => {
  try {
    const employee = await db.oneOrNone('SELECT id, name FROM employees WHERE id = $1 AND active', [req.params.id]);
    if (!employee) return res.sendStatus(404);
    res.json(await removalCounts(db, employee));
  } catch (err) {
    next(err);
  }
});

app.delete('/api/employees/:id/permanent', async (req, res, next) => {
  const { name, preview, includeLegacy } = req.body || {};
  try {
    const status = await db.tx(async tx => {
      const employee = await tx.oneOrNone(
        'SELECT id, name FROM employees WHERE id = $1 AND active FOR UPDATE', [req.params.id]);
      if (!employee) return 404;
      if (name !== employee.name) return 400;
      await tx.none('LOCK TABLE work_entries, payments IN SHARE ROW EXCLUSIVE MODE');
      const counts = await removalCounts(tx, employee);
      if (Object.keys(counts).some(key => counts[key] !== preview?.[key])) return 409;
      if (counts.legacy || counts.payments) {
        if (includeLegacy !== true) return 400;
        await tx.none('DELETE FROM work_entries WHERE employee_id IS NULL AND lower(trim(employee_name)) = lower($1)', [name]);
        await tx.none('DELETE FROM payments WHERE lower(trim(employee_name)) = lower($1)', [name]);
      }
      await tx.none('DELETE FROM work_entries WHERE employee_id = $1', [employee.id]);
      await tx.none('DELETE FROM employees WHERE id = $1', [employee.id]);
      return 204;
    });
    res.sendStatus(status);
  } catch (err) {
    next(err);
  }
});

app.delete('/api/employees/:id', async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) return res.sendStatus(400);
  try {
    const result = await db.result('UPDATE employees SET active = FALSE WHERE id = $1 AND active', [id]);
    res.sendStatus(result.rowCount ? 204 : 404);
  } catch (err) {
    next(err);
  }
});

app.get('/api/work-entries', async (_req, res) => {
  try {
    const rows = await db.any(`
      SELECT
        id,
        employee_name,
        to_char(date_worked, 'YYYY-MM-DD') AS date_worked,
        hours_worked,
        flat_pay,
        notes
      FROM work_entries
      ORDER BY date_worked DESC, id DESC
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Database request failed' });
  }
});

app.post("/api/work-entries", async (req, res) => {
  const { employee_id, date_worked, hours_worked, pay, notes } = req.body || {};
  if (!Number.isSafeInteger(employee_id) || employee_id < 1 || employee_id > 2147483647) {
    return res.status(400).json({ error: 'Select an employee' });
  }

  try {
    const result = await db.result(`
      INSERT INTO work_entries (employee_id, employee_name, date_worked, hours_worked, flat_pay, notes)
      SELECT id, name, $2, $3, $4, $5 FROM employees WHERE id = $1 AND active
    `, [employee_id, date_worked, hours_worked, pay, notes]);
    if (!result.rowCount) return res.status(404).json({ error: 'Employee not found' });

    res.status(201).json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Database insert failed" });
  }
});

app.delete('/api/work-entries/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });

    const result = await db.result('DELETE FROM work_entries WHERE id = $1', [id]);
    if (result.rowCount === 0) return res.status(404).json({ error: 'Work entry not found' });

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Database request failed' });
  }
});

async function processDueReminders() {
  if (!hasTwilio) return;

  try {
    const due = await db.any(`
      SELECT
        id,
        client_name,
        job_type,
        to_char(job_date, 'YYYY-MM-DD') AS job_date,
        to_char(job_time, 'HH24:MI')    AS job_time,
        reminder_phone
      FROM events
      WHERE reminder_phone IS NOT NULL
        AND remind_at IS NOT NULL
        AND reminder_sent = false
        AND remind_at <= NOW()
      ORDER BY remind_at ASC
      LIMIT 10
    `);

    for (const e of due) {
      const when = `${e.job_date} ${e.job_time}`;
      const body = `Reminder: ${e.job_type} for "${e.client_name}" at ${when}.`;

      try {
        await sendReminderSMS(e.reminder_phone, body);

        await db.none(
          `UPDATE events
           SET reminder_sent = true
           WHERE id = $1`,
          [e.id]
        );

        console.log('Reminder sent for event', e.id);
      } catch (smsErr) {
        console.error('Twilio send failed for event', e.id, smsErr.message);

        // If it's an invalid number, don't retry forever
        if (String(smsErr.message).includes('not a valid phone number')) {
          await db.none('UPDATE events SET reminder_sent = true WHERE id = $1', [e.id]);
        }
      }
    }
  } catch (err) {
    console.error('processDueReminders error:', err.message);
  }
}

if (hasTwilio) setInterval(processDueReminders, 30_000);

app.get('/api/summary/revenue', async (req, res) => {
  try {
    const { year, month } = req.query;
    const result = await db.one(
      `SELECT COALESCE(SUM(payment_amount),0) AS total
       FROM events
       WHERE ($1::int IS NULL OR EXTRACT(YEAR FROM job_date) = $1)
         AND ($2::int IS NULL OR EXTRACT(MONTH FROM job_date) = $2)`,
      [year || null, month || null]
    );
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: 'Database request failed' });
  }
});

app.get('/api/summary/employee', async (req, res) => {
  try {
    const { year, month } = req.query;
    const result = await db.one(
      `SELECT
         COALESCE(SUM(employee_payment),0) AS total_employee_payment,
         COALESCE(SUM(employee_hours),0)   AS total_hours
       FROM events
       WHERE ($1::int IS NULL OR EXTRACT(YEAR FROM job_date) = $1)
         AND ($2::int IS NULL OR EXTRACT(MONTH FROM job_date) = $2)`,
      [year || null, month || null]
    );
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: 'Database request failed' });
  }
});

const PORT = process.env.PORT || 3000;
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({ error: 'Request failed' });
});

async function initializeDatabase() {
  const scripts = ['00_create.sql', '00_schema.sql', '01_employees.sql'];
  for (const file of scripts) {
    const sql = require('node:fs').readFileSync(path.join(__dirname, 'init_data', file), 'utf8');
    await db.none(sql);
  }
  await prepareOwner(db);
}

initializeDatabase().then(() => {
  app.listen(PORT, () => console.log('Calendar listening on port', PORT));
}).catch(err => {
  console.error('Database setup failed. Check database and initial password.', err.code);
  process.exit(1);
});
