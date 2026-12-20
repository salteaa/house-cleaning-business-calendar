const compactScreen = window.matchMedia('(max-width: 991.98px)');

function renderMobileCalendar(container, selected, mode, jobs, filterMonthByDay, onSelect) {
  const month = mode === 'month';
  const fullMonth = month && !filterMonthByDay;
  const first = new Date(selected.getFullYear(), selected.getMonth(), 1);
  const start = startOfWeek(month ? first : selected);
  const last = new Date(selected.getFullYear(), selected.getMonth() + 1, 0);
  const days = month ? Math.ceil(((first.getDay() + 6) % 7 + last.getDate()) / 7) * 7 : 7;
  const today = new Date();
  const byDate = new Map();
  for (const job of jobs) {
    if (!byDate.has(job.job_date)) byDate.set(job.job_date, []);
    byDate.get(job.job_date).push(job);
  }

  const dates = document.createElement('div');
  dates.className = 'date-picker';
  for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
    const label = document.createElement('span');
    label.textContent = day;
    dates.append(label);
  }
  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    const entries = byDate.get(toISO(date)) || [];
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = date.getDate();
    button.setAttribute('aria-label', date.toLocaleDateString(undefined, { dateStyle: 'full' }) + ', ' + entries.length + ' events');
    button.setAttribute('aria-pressed', !fullMonth && isSameDay(date, selected));
    if (isSameDay(date, today)) button.setAttribute('aria-current', 'date');
    if (month && date.getMonth() !== selected.getMonth()) button.classList.add('outside-month');
    if (entries.length) button.classList.add('has-events');
    button.addEventListener('click', () => {
      onSelect(date);
      container.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
      if (!month) container.querySelector('.selected-day')?.scrollIntoView({ block: 'nearest' });
    });
    dates.append(button);
  }
  container.append(dates);

  if (!month) {
    const range = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    document.getElementById('calendarTitle').textContent = range.formatRange(start, addDays(start, 6));
  }

  if (!paymentsLoaded) {
    const message = document.createElement('p');
    message.className = 'agenda-empty';
    message.textContent = 'Calendar unavailable.';
    container.append(message);
    return;
  }

  let agenda;
  if (fullMonth) {
    agenda = Array.from({ length: last.getDate() }, (_, i) => addDays(first, i));
    if (!agenda.some(date => byDate.has(toISO(date)))) {
      const empty = document.createElement('p');
      empty.className = 'agenda-empty';
      empty.textContent = 'No events for this month.';
      container.append(empty);
      return;
    }
  } else if (month) {
    agenda = [selected];
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.id = 'all-month';
    reset.className = 'btn btn-outline-secondary btn-sm w-100';
    reset.textContent = 'Show full month';
    reset.addEventListener('click', () => document.getElementById('btnMonth').click());
    container.append(reset);
  } else {
    agenda = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }

  for (const date of agenda) {
    const entries = byDate.get(toISO(date)) || [];
    const chosen = !fullMonth && isSameDay(date, selected);
    if (!entries.length && !chosen) continue;

    const section = document.createElement('section');
    section.className = chosen ? 'agenda-day selected-day' : 'agenda-day';
    const heading = document.createElement('h2');
    heading.className = 'agenda-title';
    heading.textContent = date.toLocaleDateString(undefined, {
      weekday: 'long', month: 'short', day: 'numeric'
    });
    if (isSameDay(date, today)) {
      const badge = document.createElement('span');
      badge.className = 'today-tag';
      badge.textContent = 'Today';
      heading.append(badge);
    }
    section.append(heading);
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'agenda-empty';
      empty.textContent = 'No events for this day.';
      section.append(empty);
    }
    entries.sort((a, b) => a.job_time.localeCompare(b.job_time));
    for (const job of entries) section.append(createAgendaRow(job));
    container.append(section);
  }
}

function createAgendaRow(job) {
  const row = document.createElement('details');
  row.className = 'agenda-row ' + categoryClass(job.job_type);
  const summary = document.createElement('summary');
  const time = document.createElement('time');
  time.textContent = job.job_time;
  const name = document.createElement('span');
  name.className = 'agenda-name';
  name.textContent = job.client_name;
  const amount = document.createElement('span');
  amount.className = 'agenda-amount';
  amount.textContent = job.job_type === 'cleaning'
    ? currency.format(Number(job.payment_amount))
    : job.job_type === 'appointment' ? 'Appointment' : 'Other';
  summary.append(time, name, amount);

  const body = document.createElement('div');
  body.className = 'agenda-info';
  const notes = document.createElement('span');
  notes.textContent = job.notes || 'No notes';
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'btn btn-sm text-danger';
  remove.textContent = 'Delete';
  remove.addEventListener('click', () => deleteEvent(job.id));
  body.append(notes, remove);
  row.append(summary, body);
  return row;
}
