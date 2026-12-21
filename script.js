async function request(url, options = {}) {
  const headers = new Headers(options.headers);
  headers.set('X-Calendar-Request', '1');
  const response = await fetch(url, { ...options, headers });
  if (response.status === 401) location.replace('/login');
  return response;
}

async function showAccountName() {
  const response = await request('/api/me');
  if (!response.ok) return;
  const { username, isAdmin } = await response.json();
  document.getElementById('create-account').hidden = !isAdmin;
  document.getElementById('account-name').textContent = username.charAt(0).toUpperCase() + username.slice(1);
}

showAccountName().catch(() => console.warn('Could not load the account name.'));

function escapeText(value) {
  const span = document.createElement('span');
  span.textContent = value;
  return span.innerHTML;
}

document.getElementById('logout').addEventListener('click', async () => {
  try {
    const response = await request('/api/logout', { method: 'POST' });
    if (response.ok) return location.replace('/login');
  } catch {}
  showError('Could not sign out. Please try again.');
});

window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

const actions = { saveEvent, saveAppointment, saveOther, addPayment, filterEntriesByWeek };
for (const button of document.querySelectorAll('[data-action]')) {
  button.addEventListener('click', actions[button.dataset.action]);
}
document.getElementById('work_entries_list')?.addEventListener('click', event => {
  const button = event.target.closest('[data-delete-entry]');
  if (button) deleteWorkEntry(Number(button.dataset.deleteEntry));
});

let events = [];
let payments = [];
let workEntries = [];
let viewMode = document.getElementById('calendar') && compactScreen.matches ? 'week' : 'month';
let focusDate = new Date();
let filterMonthByDay = false;

function showError(msg) {
  let bar = document.getElementById('appError');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'appError';
    bar.className = 'alert alert-danger position-fixed top-0 start-50 translate-middle-x mt-2 shadow';
    bar.style.zIndex = '3000';
    document.body.appendChild(bar);
  }
  bar.textContent = msg;
  bar.classList.remove('d-none');
  setTimeout(() => bar.classList.add('d-none'), 4000);
}

function categoryClass(type) {
  switch ((type || '').toLowerCase()) {
    case 'cleaning':     return 'event-cleaning';
    case 'appointment':  return 'event-appointment';
    case 'other':        return 'event-other';
    default:             return 'event-default';
  }
}

const pad2 = (n) => String(n).padStart(2, '0');
const toISO = (d) => `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`;
const isSameDay = (a,b) => a.getFullYear()===b.getFullYear() && a.getMonth()===b.getMonth() && a.getDate()===b.getDate();
function startOfWeek(date) {
  const monday = new Date(date);
  monday.setDate(date.getDate() - (date.getDay() + 6) % 7);
  monday.setHours(0, 0, 0, 0);
  return monday;
}
const addDays = (d, n) => { const r=new Date(d); r.setDate(r.getDate()+n); return r; };

// Parse "YYYY-MM-DD" as a local date (no timezone shift)
function parseLocalISODate(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function getReminder(phoneId, minutesId) {
  const phone = document.getElementById(phoneId)?.value?.trim() || null;
  const minutes = parseInt(document.getElementById(minutesId)?.value, 10);
  return {
    reminder_phone: phone,
    reminder_minutes: Number.isFinite(minutes) ? minutes : 0
  };

}
function renderCalendar() {
  const cal = document.getElementById('calendar');
  if (!cal) return;

  cal.innerHTML = '';
  const titleEl = document.getElementById('calendarTitle');
  titleEl.textContent = focusDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  for (const mode of ['month', 'week']) {
    const button = document.getElementById(mode === 'month' ? 'btnMonth' : 'btnWeek');
    button.classList.toggle('active', viewMode === mode);
    button.setAttribute('aria-pressed', viewMode === mode);
  }

  if (compactScreen.matches) {
    renderMobileCalendar(cal, focusDate, viewMode, events, filterMonthByDay, date => {
      filterMonthByDay = viewMode === 'month';
      focusDate = date;
      renderCalendar();
    });
    return;
  }

  if (viewMode === 'month') renderMonthGrid(cal);
  else renderWeekGrid(cal);
}

function renderMonthGrid(container) {
  const headerRow = document.createElement('div');
  headerRow.className = 'row fw-bold text-center';
  ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].forEach(w => {
    const hd = document.createElement('div');
    hd.className = 'col-sm m-1';
    hd.textContent = w;
    headerRow.appendChild(hd);
  });
  container.appendChild(headerRow);

  const firstOfMonth = new Date(focusDate.getFullYear(), focusDate.getMonth(), 1);
  const start = startOfWeek(firstOfMonth);
  let dayPtr = new Date(start);

  for (let week = 0; week < 6; week++) {
    const row = document.createElement('div');
    row.className = 'row';
    for (let dow = 0; dow < 7; dow++) {
      const cell = document.createElement('div');
      cell.className = 'col-sm m-1 bg-white border border-dark rounded p-2 position-relative day-cell';

      const label = document.createElement('div');
      label.className = 'small fw-semibold';
      label.textContent = dayPtr.getDate();
      if (isSameDay(dayPtr, new Date())) {
        label.classList.add('text-primary');
        label.innerHTML = `<span class="badge bg-primary-subtle border border-primary text-dark">Today ${dayPtr.getDate()}</span>`;
      }
      if (dayPtr.getMonth() !== focusDate.getMonth()) cell.classList.add('opacity-50');
      cell.appendChild(label);

      const dayISO = toISO(dayPtr);
      const dayEvents = events
        .filter(e => e.job_date === dayISO)
        .sort((a,b) => String(a.job_time).localeCompare(String(b.job_time)));
      dayEvents.forEach(e => cell.appendChild(createEventCard(e, false)));

      row.appendChild(cell);
      dayPtr = addDays(dayPtr, 1);
    }
    container.appendChild(row);
    if (dayPtr.getMonth() !== focusDate.getMonth()) break;
  }
}

function renderWeekGrid(container) {
  const weekStart = startOfWeek(focusDate);

  const header = document.createElement('div');
  header.className = 'row fw-semibold text-center';
  for (let i=0;i<7;i++) {
    const d = addDays(weekStart, i);
    const hd = document.createElement('div');
    hd.className = 'col-sm m-1';
    const name = d.toLocaleString(undefined,{ weekday:'long' });
    hd.textContent = `${escapeText(name)} ${d.getMonth()+1}/${d.getDate()}`;
    header.appendChild(hd);
  }
  container.appendChild(header);

  const row = document.createElement('div');
  row.className = 'row';
  for (let i=0;i<7;i++) {
    const d = addDays(weekStart, i);
    const col = document.createElement('div');
    col.className = 'col-sm m-1 bg-white rounded p-2 position-relative day-cell';

    const chip = document.createElement('div');
    chip.className = 'small fw-semibold';
    chip.textContent = d.getDate();
    if (isSameDay(d, new Date())) {
      chip.classList.add('text-primary');
      chip.innerHTML = `<span class="badge bg-primary-subtle border border-primary text-dark">Today ${d.getDate()}</span>`;
    }
    col.appendChild(chip);

    const iso = toISO(d);
    const dayEvents = events
      .filter(e => e.job_date === iso)
      .sort((a,b)=>String(a.job_time).localeCompare(String(b.job_time)));
    dayEvents.forEach(e => col.appendChild(createEventCard(e, false)));

    row.appendChild(col);
  }
  container.appendChild(row);
}

function createEventCard(e, showDate = true) {
  const wrapper = document.createElement('div');
  wrapper.className = `event event-item border rounded m-1 p-2 ${categoryClass(e.job_type)}`;

const topRow = document.createElement('div');
topRow.className = 'd-flex justify-content-between align-items-start gap-2';
const header = document.createElement('div');
header.className = 'fw-semibold';
header.textContent = `${e.job_time ?? ''} — ${e.client_name ?? ''}`;
const delBtn = document.createElement('button');
delBtn.type = 'button';
delBtn.className = 'btn btn-sm';
delBtn.title = 'Delete';
delBtn.innerHTML = '<i class="fa-solid fa-trash"></i>';
delBtn.addEventListener('click', (ev) => {
  ev.stopPropagation();
  deleteEvent(e.id);
});
topRow.appendChild(header);
topRow.appendChild(delBtn);
wrapper.appendChild(topRow);

  if (e.job_type) {
    const typeLine = document.createElement('div');
    typeLine.className = 'col-12 small text-muted';
    typeLine.textContent = e.job_type.charAt(0).toUpperCase() + e.job_type.slice(1);
    wrapper.appendChild(typeLine);
  }

  if (e.job_type === 'cleaning' && e.payment_amount != null && !isNaN(e.payment_amount)) {
    const payLine = document.createElement('div');
    payLine.className = 'col-12 small';
    payLine.innerHTML = `<span class="badge text-bg-success textrounded">$${Number(e.payment_amount).toFixed(2)}</span>`;
    wrapper.appendChild(payLine);
  }

  if (showDate && e.job_date) {
    const dateLine = document.createElement('div');
    dateLine.className = 'col-12 small text-muted';
    const d = new Date(e.job_date);
    dateLine.textContent = d.toLocaleDateString();
    wrapper.appendChild(dateLine);
  }

  if (e.notes) {
    const notesDiv = document.createElement('div');
    notesDiv.className = 'col-12 small text-muted mt-1';
    notesDiv.innerHTML = `<strong>Notes:</strong> ${escapeText(e.notes)}`;
    wrapper.appendChild(notesDiv);
  }

  return wrapper;
}

async function deleteWorkEntry(id) {
  if (!confirm('Delete this work entry?')) return;

  try {
    const res = await request(`/api/work-entries/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `Delete failed (${res.status})`);
    }

    await loadWorkEntries();
    renderWorkEntriesList();
    updateWeeklyTotals();
    updateMonthlyYearlyTotals();
  } catch (err) {
    showError(`Could not delete work entry: ${err.message}`);
  }
}

async function deleteEvent(id) {
  if (!confirm('Delete this item?')) return;

  try {
    const res = await request(`/api/events/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `DELETE /api/events/${id} ${res.status}`);
    }

    await loadEvents();
    renderCalendar();
  } catch (err) {
    showError(`Could not delete: ${err.message}`);
  }
}

function paymentPeriods(now) {
  const monday = startOfWeek(now);
  const year = now.getFullYear();
  const month = now.getMonth();
  return {
    today: [now, now],
    week: [monday, addDays(monday, 6)],
    month: [new Date(year, month, 1), new Date(year, month + 1, 0)],
    year: [new Date(year, 0, 1), new Date(year, 11, 31)]
  };
}

function paymentCents(jobs, from, through) {
  let total = 0;
  for (const job of jobs) {
    if (job.job_type !== 'cleaning' || !job.job_date) continue;
    if (job.job_date < from || job.job_date > through) continue;
    const cents = Math.round(Number(job.payment_amount) * 100);
    if (Number.isFinite(cents)) total += cents;
  }
  return total;
}

const payPanel = document.querySelector('.pay-summary');
const payFrom = document.getElementById('pay-from');
const payThrough = document.getElementById('pay-through');
const payDates = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
let paymentsLoaded = false;

function paymentTotal(from, through) {
  return paymentsLoaded ? currency.format(paymentCents(events, from, through) / 100) : '—';
}

function renderCustomPay() {
  const result = document.getElementById('range-total');
  const from = payFrom.value;
  const through = payThrough.value;
  if (!from || !through) result.textContent = 'Select both dates.';
  else if (from > through) result.textContent = 'End date must be on or after the start date.';
  else result.textContent = 'Total: ' + paymentTotal(from, through);
}

function renderClientPayments() {
  if (!payPanel) return;
  for (const [key, [from, through]] of Object.entries(paymentPeriods(new Date()))) {
    payPanel.querySelector('[data-period=' + key + ']').textContent = payDates.formatRange(from, through);
    payPanel.querySelector('[data-pay=' + key + ']').textContent = paymentTotal(toISO(from), toISO(through));
  }
  renderCustomPay();
}

if (payPanel) {
  const [first, last] = paymentPeriods(new Date()).week;
  payFrom.value = toISO(first);
  payThrough.value = toISO(last);
  payPanel.addEventListener('input', renderCustomPay);
  window.addEventListener('focus', renderClientPayments);
}

async function loadEvents() {
  try {
    const res = await request(`/api/events`);
    if (!res.ok) throw new Error(`GET /api/events ${res.status}`);
    events = await res.json();
    paymentsLoaded = true;
    renderClientPayments();
  } catch (err) {
    showError(`Could not load events: ${err.message}`);
    events = [];
    paymentsLoaded = false;
    renderClientPayments();
  }
}

async function loadPayments() {
  try {
    const res = await request(`/api/payments`);
    if (!res.ok) throw new Error(`GET /api/payments ${res.status}`);
    payments = await res.json();
  } catch (err) {
    showError(`Could not load payments: ${err.message}`);
    payments = [];
  }
}

async function loadWorkEntries() {
  try {
    const res = await request(`/api/work-entries`);
    if (!res.ok) throw new Error(`GET /api/work-entries ${res.status}`);
    workEntries = await res.json();
  } catch (err) {
    showError(`Could not load work entries: ${err.message}`);
    workEntries = [];
  }
}

async function saveEvent() {
  const form = document.getElementById('cleaning_form');
  if (!form || !form.reportValidity()) return;
  const r = getReminder('cleaning_reminder_phone', 'cleaning_reminder_minutes');
  const payload = {
    client_name: document.getElementById('client_name').value.trim(),
    job_type: 'cleaning',
    job_date: document.getElementById('event_date').value,
    job_time: document.getElementById('event_time').value,
    payment_amount: parseFloat(document.getElementById('event_payment').value) || 0,
    notes: document.getElementById('event_notes').value.trim(),
    reminder_phone: document.getElementById('cleaning_reminder_phone')?.value.trim() || null,
    reminder_minutes: Number(document.getElementById('cleaning_reminder_minutes')?.value || 0),
    ...r
  };

  try {
    const res = await request(`/api/events`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`POST /api/events ${res.status}`);
    if (compactScreen.matches) focusDate = parseLocalISODate(payload.job_date);
    form.reset();
    await loadEvents();
    renderCalendar();
    const modalEl = document.getElementById('cleaning_modal');
    if (modalEl && window.bootstrap) bootstrap.Modal.getInstance(modalEl)?.hide();
  } catch (err) {
    showError(`Could not save cleaning: ${err.message}`);
  }
}

async function saveAppointment() {
  const form = document.getElementById('appointment_form');
  if (!form || !form.reportValidity()) return;
  const r = getReminder('appt_reminder_phone', 'appt_reminder_minutes');
  const payload = {
    client_name: document.getElementById('appt_title').value.trim(),
    job_type: 'appointment',
    job_date: document.getElementById('appt_date').value,
    job_time: document.getElementById('appt_time').value,
    notes: document.getElementById('appt_notes').value.trim(),
    reminder_phone: document.getElementById('appt_reminder_phone')?.value.trim() || null,
    reminder_minutes: Number(document.getElementById('appt_reminder_minutes')?.value || 0),
    ...r
  };

  try {
    const res = await request(`/api/events`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`POST /api/events ${res.status}`);
    if (compactScreen.matches) focusDate = parseLocalISODate(payload.job_date);
    form.reset();
    await loadEvents();
    renderCalendar();
    const modalEl = document.getElementById('appointment_modal');
    if (modalEl && window.bootstrap) bootstrap.Modal.getInstance(modalEl)?.hide();
  } catch (err) {
    showError(`Could not save appointment: ${err.message}`);
  }
}

async function saveOther() {
  const form = document.getElementById('other_form');
  if (!form || !form.reportValidity()) return;
  const r = getReminder('other_reminder_phone', 'other_reminder_minutes');
  const payload = {
    client_name: document.getElementById('other_title').value.trim(),
    job_type: 'other',
    job_date: document.getElementById('other_date').value,
    job_time: document.getElementById('other_time').value,
    notes: document.getElementById('other_notes').value.trim(),
    reminder_phone: document.getElementById('other_reminder_phone')?.value.trim() || null,
    reminder_minutes: Number(document.getElementById('other_reminder_minutes')?.value || 0),
    ...r
  };

  try {
    const res = await request(`/api/events`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`POST /api/events ${res.status}`);
    if (compactScreen.matches) focusDate = parseLocalISODate(payload.job_date);
    form.reset();
    await loadEvents();
    renderCalendar();
    const modalEl = document.getElementById('other_modal');
    if (modalEl && window.bootstrap) bootstrap.Modal.getInstance(modalEl)?.hide();
  } catch (err) {
    showError(`Could not save item: ${err.message}`);
  }
}

const employeeSelect = document.getElementById('employee_name');
const employeeFilter = document.getElementById('employee_filter');
const employeeStatus = document.getElementById('employee_status');

const removeEmployee = document.getElementById('remove_employee');

function updateRemoveButton() {
  removeEmployee.disabled = !employeeSelect.value;
}

employeeSelect?.addEventListener('change', updateRemoveButton);
if (removeEmployee) {
  const dialog = document.getElementById('remove_dialog');
  const form = document.getElementById('remove_form');
  const confirmName = document.getElementById('confirm_name');
  const includeLegacy = document.getElementById('include_legacy');
  const submit = document.getElementById('confirm_remove');
  const error = document.getElementById('remove_error');
  let selected, preview;

  function updateDialog() {
    const permanent = form.elements.mode.value === 'delete';
    document.getElementById('delete_details').hidden = !permanent;
    submit.textContent = permanent ? 'Delete forever' : 'Archive';
    submit.disabled = permanent && (confirmName.value !== selected.text ||
      ((preview.legacy || preview.payments) && !includeLegacy.checked));
  }

  form.addEventListener('input', updateDialog);
  document.getElementById('cancel_remove').onclick = () => dialog.close();
  removeEmployee.addEventListener('click', async () => {
    selected = employeeSelect.selectedOptions[0];
    if (!selected?.value) return;
    removeEmployee.disabled = true;
    try {
      const response = await request('/api/employees/' + selected.value + '/removal');
      if (!response.ok) throw new Error();
      preview = await response.json();
      form.reset();
      error.textContent = '';
      document.getElementById('remove_title').textContent = 'Remove ' + selected.text + '?';
      document.getElementById('record_count').textContent =
        'This permanently deletes ' + preview.linked + ' linked work entries, ' +
        preview.legacy + ' name-only work entries and ' + preview.payments +
        ' name-only payments. This cannot be undone.';
      document.getElementById('legacy_label').hidden = !(preview.legacy || preview.payments);
      updateDialog();
      dialog.showModal();
    } catch {
      employeeStatus.textContent = 'Could not check employee records. Refresh the page.';
    } finally {
      updateRemoveButton();
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const permanent = form.elements.mode.value === 'delete';
    const options = { method: 'DELETE' };
    if (permanent) {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify({ name: confirmName.value, preview, includeLegacy: includeLegacy.checked });
    }
    submit.disabled = true;
    try {
      const response = await request('/api/employees/' + selected.value + (permanent ? '/permanent' : ''), options);
      if (!response.ok) throw new Error();
      dialog.close();
      if (permanent) return location.reload();
      employeeStatus.textContent = selected.text + ' archived. Add the same name to restore this employee.';
      selected.remove();
      refreshEmployeeFilter();
      filterEntriesByWeek();
      updateRemoveButton();
    } catch {
      error.textContent = 'Could not remove employee. Refresh and review the records again.';
    }
  });
}

function filteredEntries() {
  const name = employeeFilter?.value;
  return workEntries.filter(entry => !name || entry.employee_name === name);
}

function refreshEmployeeFilter() {
  if (!employeeFilter) return;
  const selected = employeeFilter.value;
  const names = new Set(workEntries.map(entry => entry.employee_name).filter(Boolean));
  for (const option of employeeSelect.options) {
    if (option.value) names.add(option.text);
  }
  employeeFilter.replaceChildren(new Option('All employees', ''));
  for (const name of [...names].sort()) employeeFilter.add(new Option(name, name));
  if (names.has(selected)) employeeFilter.value = selected;
}

employeeFilter?.addEventListener('change', filterEntriesByWeek);

async function loadEmployees() {
  if (!employeeSelect) return;
  try {
    const response = await request('/api/employees');
    if (!response.ok) throw new Error();
    const employees = await response.json();
    employeeSelect.replaceChildren(new Option('Select an employee', ''));
    for (const employee of employees) employeeSelect.add(new Option(employee.name, employee.id));
    refreshEmployeeFilter();
  } catch {
    employeeStatus.textContent = 'Could not load employees. Refresh the page.';
  }
}

document.getElementById('add_employee')?.addEventListener('submit', async event => {
  event.preventDefault();
  const input = document.getElementById('new_employee');
  const name = input.value.trim();
  if (!name) {
    employeeStatus.textContent = 'Enter an employee name.';
    return;
  }
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    const response = await request('/api/employees', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    if (response.status === 409) {
      employeeStatus.textContent = 'That name already exists. Add a last name or initial.';
      return;
    }
    if (!response.ok) throw new Error();
    const employee = await response.json();
    employeeSelect.add(new Option(employee.name, employee.id, false, true));
    updateRemoveButton();
    refreshEmployeeFilter();
    input.value = '';
    employeeStatus.textContent = employee.name + ' added and selected for payment.';
  } catch {
    employeeStatus.textContent = 'Could not add employee. Please try again.';
  } finally {
    button.disabled = false;
  }
});

async function addPayment() {
  if (!employeeSelect.reportValidity()) return;
  const employee_id = Number(employeeSelect.value);
  const date_worked = document.getElementById("date_worked").value;
  const hours_worked = parseFloat(document.getElementById("hours_worked").value);
  const pay = parseFloat(document.getElementById("pay").value);
  const notes = document.getElementById("notes").value.trim();

  if (!date_worked || isNaN(hours_worked) || isNaN(pay)) {
    alert("Please fill out date, hours worked, and amount paid.");
    return;
  }

  const body = {
    employee_id,
    date_worked,
    hours_worked,
    pay,
    notes
  };

  try {
    const res = await request(`/api/work-entries`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      throw new Error("Failed to add work entry");
    }

    document.getElementById("hours_worked").value = "";
    document.getElementById("pay").value = "";
    document.getElementById("notes").value = "";

    await loadWorkEntries();

    if (employeeFilter.value) employeeFilter.value = employeeSelect.selectedOptions[0].text;

    // Show the week containing the new entry.
    const wf = document.getElementById('week_filter');
    if (wf && date_worked) {
      const info = getISOWeekInfo(parseLocalISODate(date_worked));
      wf.value = `${info.year}-W${pad2(info.week)}`;
    }

    renderWorkEntriesList();
    updateWeeklyTotals();
    updateMonthlyYearlyTotals();

  } catch (err) {
    console.error(err);
    alert("Error submitting work entry");
  }
}

function getSelectedWeekFilter() {
  const wf = document.getElementById('week_filter');
  if (!wf || !wf.value) return null;

  const [yearStr, weekStr] = wf.value.split('-W');
  const year = parseInt(yearStr, 10);
  const week = parseInt(weekStr, 10);
  if (isNaN(year) || isNaN(week)) return null;

  return { year, week };
}

function getISOWeekInfo(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7; // 1..7 (Mon..Sun)

  // Move to Thursday of this week (ISO definition)
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);

  const year = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);

  return { year, week };
}

function renderWorkEntriesList() {
  const list = document.getElementById('work_entries_list');
  if (!list) return;

  const filter = getSelectedWeekFilter();
  let entries = filteredEntries();

  if (filter) {
    entries = entries.filter(e => {
      if (!e.date_worked) return false;
      const info = getISOWeekInfo(parseLocalISODate(e.date_worked));
      return info.year === filter.year && info.week === filter.week;
    });
  }

  entries.sort((a,b) => String(a.date_worked).localeCompare(String(b.date_worked)));

  list.innerHTML = entries.map(e => {
    const dateLabel = e.date_worked
      ? parseLocalISODate(e.date_worked).toLocaleDateString()
      : '';
    const hours = (e.hours_worked != null) ? Number(e.hours_worked).toFixed(2) : '0.00';
    const pay = (e.flat_pay != null) ? Number(e.flat_pay).toFixed(2) : '0.00';
    const notes = e.notes ? `<div class="small text-muted mt-1">${escapeText(e.notes)}</div>` : '';
    const name = e.employee_name || 'Employee';

return `
  <li class="list-group-item d-flex flex-column">
    <div class="d-flex justify-content-between align-items-start">
      <div class="fw-semibold">${escapeText(name)}</div>
      <button
        type="button"
        class="btn btn-sm"
        title="Delete"
        data-delete-entry="${Number(e.id)}">
        <i class="fa-solid fa-trash"></i>
      </button>
    </div>

    <div class="d-flex justify-content-between small text-muted">
      <span>${dateLabel}</span>
      <span>${hours} hrs — $${pay}</span>
    </div>

    ${notes}
  </li>
`;
  }).join('');
}

function updateWeeklyTotals() {
  const hoursEl = document.getElementById('weekly_hours_total');
  const payEl = document.getElementById('weekly_pay_total');
  if (!hoursEl || !payEl) return;

  const filter = getSelectedWeekFilter();
  let entries = filteredEntries();

  if (filter) {
    entries = entries.filter(e => {
      if (!e.date_worked) return false;
      const info = getISOWeekInfo(parseLocalISODate(e.date_worked));
      return info.year === filter.year && info.week === filter.week;
    });
  }

  const totals = entries.reduce(
    (acc, e) => {
      acc.hours += Number(e.hours_worked || 0);
      acc.pay += Number(e.flat_pay || 0);
      return acc;
    },
    { hours: 0, pay: 0 }
  );

  hoursEl.textContent = totals.hours.toFixed(2);
  payEl.textContent = totals.pay.toFixed(2);
}

function getReferenceDateForTotals() {
  const filter = getSelectedWeekFilter();
  if (filter) {
    // Approximate: Monday of ISO week "filter.week" in "filter.year"
    const jan4 = new Date(filter.year, 0, 4);
    const day = jan4.getDay() || 7;                  // 1..7 (Mon..Sun, Sun->7)
    const week1Monday = new Date(jan4);
    week1Monday.setDate(jan4.getDate() - (day - 1)); // Monday of week 1

    const d = new Date(week1Monday);
    d.setDate(week1Monday.getDate() + (filter.week - 1) * 7);
    return d; // local date in that week
  }
  return new Date();
}

function updateMonthlyYearlyTotals() {
  const mhEl = document.getElementById('monthly_hours_total');
  const mpEl = document.getElementById('monthly_pay_total');
  const yhEl = document.getElementById('yearly_hours_total');
  const ypEl = document.getElementById('yearly_pay_total');
  if (!mhEl || !mpEl || !yhEl || !ypEl) return;

  const ref = getReferenceDateForTotals();
  const refYear = ref.getFullYear();
  const refMonth = ref.getMonth(); // 0–11

  let monthlyHours = 0, monthlyPay = 0, yearlyHours = 0, yearlyPay = 0;

  filteredEntries().forEach(e => {
    if (!e.date_worked) return;
    const d = parseLocalISODate(e.date_worked);
    const y = d.getFullYear();
    const m = d.getMonth();
    const hours = Number(e.hours_worked || 0);
    const pay = Number(e.flat_pay || 0);

    if (y === refYear) {
      yearlyHours += hours;
      yearlyPay += pay;

      if (m === refMonth) {
        monthlyHours += hours;
        monthlyPay += pay;
      }
    }
  });

  mhEl.textContent = monthlyHours.toFixed(2);
  mpEl.textContent = monthlyPay.toFixed(2);
  yhEl.textContent = yearlyHours.toFixed(2);
  ypEl.textContent = yearlyPay.toFixed(2);
}

function filterEntriesByWeek() {
  renderWorkEntriesList();
  updateWeeklyTotals();
  updateMonthlyYearlyTotals();
}

function updateQuickPayUI() {
  const totalQuick = document.getElementById('total_paid');
  if (!totalQuick) return;
  const total = payments.reduce((s,p)=>s+Number(p.amount||0),0);
  totalQuick.textContent = total.toFixed(2);
  const listQuick = document.getElementById('payment_list');
  if (listQuick) {
    listQuick.innerHTML = payments
      .slice()
      .sort((a,b)=>String(a.payment_date).localeCompare(String(b.payment_date)))
      .map(p=>`<li class="list-group-item d-flex justify-content-between">
        <span>${escapeText(p.payment_date)} — ${escapeText(p.employee_name)}</span>
        <span>$${Number(p.amount).toFixed(2)}</span>
      </li>`).join('');
  }
}

function renderPaymentsList() {
  const list = document.getElementById('payment_list');
  if (!list) return;
  const { y, m } = getFilterMonth();
  const shown = payments.filter(p => {
    if (!y || !m) return true;
    const [py, pm] = String(p.payment_date).split('-');
    return py === y && pm === m;
  });
  list.innerHTML = shown.slice().sort((a,b)=>String(a.payment_date).localeCompare(String(b.payment_date)))
    .map(p=>`<li class="list-group-item d-flex justify-content-between">
      <span>${escapeText(p.payment_date)} — ${escapeText(p.employee_name)}</span>
      <span>$${Number(p.amount).toFixed(2)}</span>
    </li>`).join('');
}

function filterPaymentsByMonth() { renderPaymentsList(); updateMonthlyTotal(); }

function updateMonthlyTotal() {
  const totalEl = document.getElementById('monthly_total');
  if (!totalEl) return;
  const { y, m } = getFilterMonth(true);
  const total = payments
    .filter(p => String(p.payment_date).startsWith(`${y}-${m}-`))
    .reduce((s,p)=>s+Number(p.amount||0),0);
  totalEl.textContent = total.toFixed(2);
}

function getFilterMonth(defaultToCurrent=false){
  const mf = document.getElementById('month_filter');
  if (mf && mf.value) { const [y,m] = mf.value.split('-'); return { y, m }; }
  if (defaultToCurrent) { const d = new Date(); return { y: String(d.getFullYear()), m: pad2(d.getMonth()+1) }; }
  return { y:null, m:null };
}

document.addEventListener('DOMContentLoaded', async () => {
  if (document.querySelector('.sms-field')) {
    request('/api/health')
      .then(response => response.json())
      .then(({ twilio }) => {
        if (twilio === 'configured') {
          document.querySelectorAll('.sms-field').forEach(field => field.hidden = false);
        }
      })
      .catch(() => console.warn('SMS settings unavailable'));
  }

  const prev = document.getElementById('btnPrevMonth');
  const next = document.getElementById('btnNextMonth');
  const today = document.getElementById('btnToday');
  const monthBtn = document.getElementById('btnMonth');
  const weekBtn = document.getElementById('btnWeek');

  if (today) {
    const actions = document.querySelector('.action-list');
    const updateLayout = () => {
      const target = compactScreen.matches ? '#mobile-actions' : '.sticky-panel';
      document.querySelector(target).prepend(actions);
      renderCalendar();
    };
    compactScreen.addEventListener('change', updateLayout);
    updateLayout();
    for (const modal of document.querySelectorAll('.modal')) {
      modal.addEventListener('show.bs.modal', () => {
        const input = modal.querySelector('input[type="date"]');
        if (input && compactScreen.matches) input.value = toISO(focusDate);
      });
    }
  }

  function moveCalendar(direction) {
    filterMonthByDay = false;
    if (viewMode === 'week') focusDate = addDays(focusDate, direction * 7);
    else {
      const year = focusDate.getFullYear();
      const month = focusDate.getMonth() + direction;
      const lastDay = new Date(year, month + 1, 0).getDate();
      focusDate = new Date(year, month, Math.min(focusDate.getDate(), lastDay));
    }
    renderCalendar();
  }
  prev?.addEventListener('click', () => moveCalendar(-1));
  next?.addEventListener('click', () => moveCalendar(1));
  today?.addEventListener('click', () => { focusDate = new Date(); filterMonthByDay = viewMode === 'month'; renderCalendar(); });
  monthBtn?.addEventListener('click', () => { viewMode = 'month'; filterMonthByDay = false; renderCalendar(); });
  weekBtn?.addEventListener('click', () => { viewMode = 'week'; renderCalendar(); });
  const weekFilter = document.getElementById('week_filter');
  weekFilter?.addEventListener('change', () => {
    filterEntriesByWeek();
  });

  await loadEvents();
  await loadPayments();
  await loadWorkEntries();
  await loadEmployees();

  const wf = document.getElementById('week_filter');
  if (wf && !wf.value) {
    const info = getISOWeekInfo(new Date());
    wf.value = `${info.year}-W${pad2(info.week)}`;
  }
  renderCalendar();
  renderWorkEntriesList();
  updateWeeklyTotals();
  updateMonthlyYearlyTotals();
});

window.saveEvent = saveEvent;
window.saveAppointment = saveAppointment;
window.saveOther = saveOther;
window.addPayment = addPayment;
window.renderWorkEntriesList = renderWorkEntriesList;
window.filterEntriesByWeek = filterEntriesByWeek;
window.updateWeeklyTotals = updateWeeklyTotals;
window.renderPaymentsList = renderPaymentsList;
window.filterPaymentsByMonth = filterPaymentsByMonth;
window.updateMonthlyYearlyTotals = updateMonthlyYearlyTotals;
window.deleteEvent = deleteEvent;
window.deleteWorkEntry = deleteWorkEntry;
