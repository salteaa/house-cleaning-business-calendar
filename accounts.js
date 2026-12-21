const form = document.querySelector('form');
const statusMessage = document.querySelector('[role=status]');
const submit = form.querySelector('button');

form.addEventListener('submit', async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  data.username = data.username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,50}$/.test(data.username) || ['admin', 'owner'].includes(data.username)) {
    statusMessage.textContent = 'Choose a username other than admin or owner. Use 3–50 letters, numbers, dots, underscores or hyphens.';
    return;
  }
  if (data.password !== data.confirm || data.current === data.password) {
    statusMessage.textContent = 'The new passwords must match and be different from the admin password.';
    return;
  }

  submit.disabled = true;
  try {
    const response = await fetch('/api/accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Calendar-Request': '1' },
      body: JSON.stringify(data)
    });
    if (response.status === 401) return location.replace('/login');
    if (response.ok) {
      form.reset();
      form.hidden = true;
      statusMessage.style.color = '#235c40';
      statusMessage.textContent = 'Account created. ' + data.username + ' can now sign in and change their password in Settings.';
      return;
    }
    const messages = {
      403: 'Check your admin password.',
      409: 'That username is taken.',
      429: 'Too many attempts. Try again in 15 minutes.'
    };
    statusMessage.textContent = messages[response.status] || 'Could not create account.';
  } catch {
    statusMessage.textContent = 'Check your connection and try again.';
  } finally {
    submit.disabled = false;
  }
});
