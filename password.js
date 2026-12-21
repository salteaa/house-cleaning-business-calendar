fetch('/api/me').then(response => response.json()).then(user => {
  document.querySelector('[autocomplete="username"]').value = user.username || '';
}).catch(() => {});

const form = document.querySelector('form');
const message = document.querySelector('[role=alert]');
const button = form.querySelector('button');

form.addEventListener('submit', async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  if (data.password !== data.confirm) {
    message.textContent = 'The new passwords do not match.';
    return;
  }
  if (data.password === data.current) {
    message.textContent = 'Choose a different password.';
    return;
  }
  button.disabled = true;
  try {
    const response = await fetch('/api/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Calendar-Request': '1' },
      body: JSON.stringify(data)
    });
    if (response.status === 401) return location.replace('/login');
    if (response.ok) {
      form.reset();
      return location.replace('/login?changed=1');
    }
    message.textContent = response.status === 403 ? 'Current password is incorrect.'
      : response.status === 429 ? 'Too many attempts. Try again in 15 minutes.'
      : 'Unable to change password.';
  } catch {
    message.textContent = 'Check your connection and try again.';
  } finally {
    button.disabled = false;
  }
});
