CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  client_name TEXT NOT NULL,
  job_type TEXT NOT NULL CHECK (job_type IN ('cleaning','appointment','other')),
  job_date DATE NOT NULL,
  job_time TIME NOT NULL,
  payment_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  employee_hours NUMERIC(5,2) DEFAULT 0,
  employee_payment NUMERIC(10,2) DEFAULT 0,
  notes TEXT,

  -- reminder fields
  reminder_phone TEXT,
  remind_at TIMESTAMPTZ,
  reminder_sent BOOLEAN NOT NULL DEFAULT FALSE,

  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  employee_name TEXT NOT NULL,
  amount NUMERIC(10,2) NOT NULL,
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  related_event UUID REFERENCES events(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS work_entries (
  id SERIAL PRIMARY KEY,
  employee_name TEXT,
  date_worked DATE,
  hours_worked NUMERIC(5,2),
  flat_pay NUMERIC(10,2),
  notes TEXT
);