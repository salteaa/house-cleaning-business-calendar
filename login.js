document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault();
  const error = document.querySelector('[role=alert]');
  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Calendar-Request': '1' },
      body: JSON.stringify(Object.fromEntries(new FormData(event.target)))
    });
    if (response.ok) return location.replace('/');
    error.textContent = response.status === 429 ? 'Too many attempts. Try again in 15 minutes.'
      : response.status === 401 ? 'Incorrect username or password.' : 'Unable to sign in.';
  } catch {
    error.textContent = 'Check your connection and try again.';
  }
});

if (new URLSearchParams(location.search).get('changed') === '1') {
  const status = document.createElement('p');
  status.textContent = 'Password changed. Sign in with your new password.';
  status.style.color = '#235c40';
  document.querySelector('form').before(status);
  history.replaceState(null, '', '/login');
}
