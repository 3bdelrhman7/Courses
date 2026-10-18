'use strict';

// Shared helpers used by every page.

async function api(path, options = {}) {
  const opts = {
    credentials: 'same-origin',
    headers: {},
    ...options
  };
  if (opts.body && !(opts.body instanceof FormData)) {
    opts.headers['Content-Type'] = 'application/json';
    if (typeof opts.body !== 'string') opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch('/api' + path, opts);
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || ('Request failed (' + res.status + ')'));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function money(n) {
  const v = Number(n) || 0;
  return (Number.isInteger(v) ? v.toString() : v.toFixed(2)) + ' EGP';
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

let _meCache;
async function getMe(force) {
  if (!force && _meCache !== undefined) return _meCache;
  try {
    const data = await api('/auth/me');
    _meCache = data.user;
  } catch {
    _meCache = null;
  }
  return _meCache;
}

function setAlert(el, type, message) {
  if (!el) return;
  if (!message) { el.className = 'alert'; el.textContent = ''; return; }
  el.className = 'alert show ' + type;
  el.textContent = message;
}

// Build the top navigation, including live balance when logged in.
async function renderNav(active) {
  const el = document.getElementById('nav');
  if (!el) return null;
  const me = await getMe();
  const link = (href, label) =>
    `<a href="${href}"${active === label ? ' style="color:var(--text)"' : ''}>${label}</a>`;

  el.className = 'nav';
  el.innerHTML = `
    <div class="container nav-inner">
      <a class="brand" href="/">🎓 My<span>Courses</span></a>
      <div class="nav-links">
        ${link('/', 'Courses')}
        ${me ? link('/account.html', 'My Lectures') : ''}
        ${me ? link('/wallet.html', 'Wallet') : ''}
        ${me ? `<span class="balance-pill" title="Wallet balance">${money(me.balance)}</span>` : ''}
        ${me && me.role === 'admin' ? link('/admin.html', 'Admin') : ''}
        ${me ? `<a href="#" id="logoutLink">Logout</a>` : link('/login.html', 'Login')}
        ${me ? '' : link('/register.html', 'Sign up')}
      </div>
    </div>`;

  const logout = document.getElementById('logoutLink');
  if (logout) {
    logout.addEventListener('click', async (e) => {
      e.preventDefault();
      await api('/auth/logout', { method: 'POST' });
      _meCache = undefined;
      location.href = '/';
    });
  }
  return me;
}

// Stronger client-side guard for the video element.
function hardenPlayer(video) {
  if (!video) return;
  video.setAttribute('controlsList', 'nodownload noremoteplayback noplaybackrate');
  video.setAttribute('disablePictureInPicture', 'true');
  video.setAttribute('oncontextmenu', 'return false');
  video.addEventListener('contextmenu', (e) => e.preventDefault());
  video.addEventListener('dragstart', (e) => e.preventDefault());
}
