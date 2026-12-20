CREATE TABLE IF NOT EXISTS employees (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL CHECK (btrim(name) <> '')
);

CREATE UNIQUE INDEX IF NOT EXISTS employees_name_unique ON employees (lower(name));

ALTER TABLE work_entries ADD COLUMN IF NOT EXISTS employee_id INTEGER REFERENCES employees(id);

ALTER TABLE employees ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;
