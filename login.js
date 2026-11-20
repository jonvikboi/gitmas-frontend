const form = document.querySelector('#login');
const password = document.querySelector('#password');
const toggle = document.querySelector('#toggle-password');
const error = document.querySelector('#login-error');
const submit = form.querySelector('[type="submit"]');

toggle.addEventListener('click', () => {
  const visible = password.type === 'password';
  password.type = visible ? 'text' : 'password';
  toggle.textContent = visible ? 'Hide' : 'Show';
  toggle.setAttribute('aria-pressed', String(visible));
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  error.hidden = true;
  submit.disabled = true;
  submit.textContent = 'Signing in…';
  try {
    const response = await fetch('/api/session', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: form.username.value.trim(), password: password.value}),
    });
    if (response.ok) {
      window.location.replace('/');
      return;
    }
    if (response.status === 401) {
      error.textContent = 'The username or password is incorrect.';
    } else if (response.status === 429) {
      error.textContent = 'Too many attempts. Wait a minute and try again.';
    } else {
      error.textContent = 'Sign-in is unavailable. Try again shortly.';
    }
  } catch {
    error.textContent = 'Could not reach Gitmas. Try again shortly.';
  }
  error.hidden = false;
  submit.disabled = false;
  submit.textContent = 'Sign in';
});
