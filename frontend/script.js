/* =========================================================
   VAULTRIX — Application Logic (Full-Stack Version)
   All data operations call the REST API at /api/*.
   The UI rendering layer is unchanged from the original.
========================================================= */

document.addEventListener('DOMContentLoaded', () => {

  /* ============================================================
     API UTILITY LAYER
     Wraps fetch() with session credentials and JSON parsing.
  ============================================================ */
  const API = {
    async request(method, path, body) {
      const opts = {
        method,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' }
      };
      if (body) opts.body = JSON.stringify(body);
      const res = await fetch(path, opts);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    },
    get:    (path)        => API.request('GET',    path),
    post:   (path, body)  => API.request('POST',   path, body),
    put:    (path, body)  => API.request('PUT',    path, body),
    patch:  (path, body)  => API.request('PATCH',  path, body),
    delete: (path)        => API.request('DELETE', path),
  };

  /* ----------------------------------------------------------
     STATE — mirrors DB tables; updated after every API call
  ---------------------------------------------------------- */
  const state = {
    currentUser: null,
    customers: [],
    accounts: [],
    transactions: [],
    notifications: [],
    editingCustomerId: null,
    editingAccountId: null,
    historyPage: 1,
    historyPageSize: 8,
    auditLogs: [],
    adminUsers: [],
    adminTransactions: [],
    adminAuditLogs: [],
  };

  /* ---------------- UTILITIES ---------------- */
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];
  const fmtINR = n => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  const pad = (n, len = 4) => String(n).padStart(len, '0');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function downloadCsv(filename, headers, rows) {
    const csvCell = v => {
      const str = String(v ?? '');
      return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };
    const lines = [headers.map(csvCell).join(','), ...rows.map(r => r.map(csvCell).join(','))];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  /* ---------------- PRELOADER ---------------- */
  window.addEventListener('load', () => {
    setTimeout(() => $('#preloader').classList.add('hide'), 500);
  });
  setTimeout(() => $('#preloader') && $('#preloader').classList.add('hide'), 1600);

  /* ============================================================
     LOAD ALL DATA FROM API (DYNAMIC)
  ============================================================ */
  async function loadAllData() {
    const [customers, accounts, transactions, dbStats] = await Promise.all([
      API.get('/api/customers'),
      API.get('/api/accounts'),
      API.get('/api/transactions'),
      API.get('/api/stats').catch(() => null),
    ]);
    state.customers    = customers;
    state.accounts     = accounts;
    state.transactions = transactions.map(t => ({ ...t, date: new Date(t.created_at) }));
    state.dbStats      = dbStats;

    buildDynamicNotifications();
  }

  function buildDynamicNotifications() {
    state.notifications = state.transactions.slice(0, 6).map(t => {
      if (t.status === 'Rolled Back') {
        return { icon: 'fa-arrow-rotate-left', color: 'purple', title: 'Transaction Rolled Back', text: `${t.id} (${fmtINR(t.amount)}) was reversed.`, time: nowStrFromDate(t.date) };
      } else if (t.status === 'Failed') {
        return { icon: 'fa-circle-xmark', color: 'red', title: 'Transaction Failed', text: `${t.type} of ${fmtINR(t.amount)} could not complete.`, time: nowStrFromDate(t.date) };
      } else if (t.type === 'Deposit') {
        return { icon: 'fa-arrow-down', color: 'green', title: 'Deposit Credited', text: `${fmtINR(t.amount)} credited to ${t.to_account}.`, time: nowStrFromDate(t.date) };
      } else if (t.type === 'Withdraw') {
        return { icon: 'fa-arrow-up', color: 'blue', title: 'Withdrawal Processed', text: `${fmtINR(t.amount)} debited from ${t.from_account}.`, time: nowStrFromDate(t.date) };
      } else {
        return { icon: 'fa-right-left', color: 'blue', title: 'Transfer Completed', text: `${fmtINR(t.amount)} moved ${t.from_account} → ${t.to_account}.`, time: nowStrFromDate(t.date) };
      }
    });
  }

  async function refreshData() {
    await loadAllData();
    populateAccountCustomerDropdown();
    populateAccountSelects();
    renderCustomerTable($('#customerSearch').value);
    renderAccountTable($('#accountSearch').value);
    renderRollbackTable($('#rollbackSearch').value);
    renderHistoryTable();
    computeAndAnimateStats();
    renderRecentActivity();
  }

  /* ============================================================
     NAVIGATION
  ============================================================ */
  function switchView(target) {
    if (!target) return;
    if (target === 'superAdmin' && state.currentUser?.role !== 'super_admin') return;
    $$('.view').forEach(v => v.classList.remove('active'));
    const el = document.getElementById(target);
    if (el) el.classList.add('active');
    $$('.nav-link-item, .side-link').forEach(a =>
      a.classList.toggle('active', a.dataset.target === target)
    );
    if (target === 'auditLogs') loadAuditLogs();
    if (target === 'superAdmin') loadSuperAdminData();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (window.innerWidth <= 768) $('#sidebar').classList.remove('mobile-open');
  }

  $$('[data-target]').forEach(el => {
    el.addEventListener('click', e => {
      e.preventDefault();
      switchView(el.dataset.target);
    });
  });

  // Handle clicking the Vaultrix logo (acts as a page refresh)
  $$('.brand-mark').forEach(brandLogo => {
    brandLogo.style.cursor = 'pointer';
    brandLogo.addEventListener('click', () => {
      location.reload();
    });
  });

  /* ---------------- SIDEBAR TOGGLE ---------------- */
  $('#sidebarToggle').addEventListener('click', () => {
    if (window.innerWidth <= 768) {
      $('#sidebar').classList.toggle('mobile-open');
    } else {
      $('#sidebar').classList.toggle('collapsed');
      $('.main-content').classList.toggle('expanded');
    }
  });

  /* ---------------- NOTIFICATIONS PANEL ---------------- */
  function renderNotifications() {
    const list = $('#notifList');
    const dot = $('.notif-dot');
    if (dot) dot.style.display = state.notifications.length > 0 ? 'block' : 'none';

    if (state.notifications.length === 0) {
      list.innerHTML = `<div style="padding:30px 10px;text-align:center;color:var(--muted);font-size:12.5px;">You're all caught up.</div>`;
      return;
    }
    list.innerHTML = state.notifications.map(n => `
      <div class="notif-item">
        <i class="fa-solid ${n.icon} icon-${n.color}" style="background:var(--bg-alt);"></i>
        <div class="notif-text">
          <b>${n.title}</b>
          ${n.text}
          <div class="notif-time">${n.time}</div>
        </div>
      </div>
    `).join('');
  }

  $('#notifBtn').addEventListener('click', e => {
    e.stopPropagation();
    $('#notifPanel').classList.toggle('show');
  });
  document.addEventListener('click', e => {
    if (!$('#notifPanel').contains(e.target) && e.target !== $('#notifBtn'))
      $('#notifPanel').classList.remove('show');
  });
  $('#notifClear').addEventListener('click', () => {
    state.notifications = [];
    renderNotifications();
  });

  function pushNotification(icon, color, title, text) {
    state.notifications.unshift({ icon, color, title, text, time: 'Just now' });
    renderNotifications();
  }

  /* ---------------- TOASTS ---------------- */
  function toast(type, title, msg) {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `
      <i class="fa-solid ${type === 'success' ? 'fa-circle-check' : 'fa-circle-exclamation'}"></i>
      <div><strong>${title}</strong><span>${msg}</span></div>`;
    $('#toastStack').appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 400);
    }, 3800);
  }

  /* ---------------- LOADING BUTTON STATE ---------------- */
  function setLoading(btn, isLoading) {
    if (isLoading) {
      btn.dataset.originalHtml = btn.innerHTML;
      btn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin"></i> Processing…`;
      btn.disabled = true;
    } else {
      btn.innerHTML = btn.dataset.originalHtml;
      btn.disabled = false;
    }
  }

  /* ---------------- RIPPLE EFFECT ---------------- */
  document.addEventListener('click', e => {
    const btn = e.target.closest('.btn-action, .btn-glass-primary, .btn-glass-ghost');
    if (!btn) return;
    const circle = document.createElement('span');
    const rect = btn.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    circle.className = 'ripple';
    circle.style.width = circle.style.height = size + 'px';
    circle.style.left = (e.clientX - rect.left - size / 2) + 'px';
    circle.style.top = (e.clientY - rect.top - size / 2) + 'px';
    btn.appendChild(circle);
    setTimeout(() => circle.remove(), 650);
  });

  /* ============================================================
     AUTHENTICATION & INTERACTIVE LOGIN
  ============================================================ */
  function showAuthError(id, msg) {
    const el = $(id);
    el.textContent = msg;
    el.classList.add('show');
    const card = $('#authCard');
    if (card) {
      card.classList.remove('shake');
      void card.offsetWidth;
      card.classList.add('shake');
    }
  }
  function hideAuthError(id) { $(id).classList.remove('show'); }

  function setAuthMode(mode) {
    const tabs = $('#authTabs');
    $('#tabLogin').classList.toggle('active', mode === 'login');
    $('#tabRegister').classList.toggle('active', mode === 'register');
    $('#loginForm').classList.toggle('active', mode === 'login');
    $('#registerForm').classList.toggle('active', mode === 'register');
    $('#forgotForm').classList.toggle('active', mode === 'forgot');
    if (tabs) tabs.style.display = mode === 'forgot' ? 'none' : 'flex';

    hideAuthError('#loginError');
    hideAuthError('#registerError');
    hideAuthError('#forgotError');

    if (mode === 'login') {
      $('#authTitle').textContent = 'Welcome back';
      $('#authSubtitle').textContent = 'Sign in to access your Vaultrix ledger.';
    } else if (mode === 'register') {
      $('#authTitle').textContent = 'Create your workspace';
      $('#authSubtitle').textContent = 'Launch your isolated banking ledger in seconds.';
    } else {
      $('#authTitle').textContent = 'Reset your password';
      $('#authSubtitle').textContent = 'Verify your username and email to set a new password.';
    }
  }

  $('#tabLogin').addEventListener('click', () => setAuthMode('login'));
  $('#tabRegister').addEventListener('click', () => setAuthMode('register'));
  $('#openForgotBtn')?.addEventListener('click', () => {
    $('#forgotStep1').classList.add('active');
    $('#forgotStep2').classList.remove('active');
    $('#forgotCodeBanner').style.display = 'none';
    const currentId = $('#loginId').value.trim();
    if (currentId && !currentId.includes('@')) $('#forgotUsername').value = currentId;
    if (currentId && currentId.includes('@')) $('#forgotEmail').value = currentId;
    setAuthMode('forgot');
  });
  $('#backToLoginBtn')?.addEventListener('click', () => setAuthMode('login'));

  // Show/hide password toggles across auth forms
  document.addEventListener('click', e => {
    const btn = e.target.closest('.pw-toggle');
    if (!btn) return;
    const input = document.getElementById(btn.dataset.target);
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    const icon = btn.querySelector('i');
    if (icon) icon.className = show ? 'fa-regular fa-eye-slash' : 'fa-regular fa-eye';
  });

  // Live password strength meters
  function bindStrengthMeter(inputSel, meterSel) {
    const input = $(inputSel);
    const meter = $(meterSel);
    if (!input || !meter) return;
    const bar = meter.querySelector('.pw-strength-bar span');
    const label = meter.querySelector('.pw-strength-label');

    input.addEventListener('input', () => {
      const val = input.value;
      if (!val) {
        bar.style.width = '0%';
        label.textContent = 'Password strength';
        label.style.color = 'var(--muted)';
        return;
      }
      let score = 0;
      if (val.length >= 6) score++;
      if (val.length >= 10) score++;
      if (/[A-Z]/.test(val) && /[a-z]/.test(val)) score++;
      if (/[0-9]/.test(val) && /[^A-Za-z0-9]/.test(val)) score++;
      const levels = [
        { w: '25%', c: 'var(--danger)', t: 'Weak' },
        { w: '50%', c: 'var(--warn)', t: 'Fair' },
        { w: '75%', c: 'var(--blue)', t: 'Good' },
        { w: '100%', c: 'var(--success)', t: 'Strong' },
      ];
      const lvl = levels[Math.max(0, Math.min(3, score - 1))];
      bar.style.width = lvl.w;
      bar.style.background = lvl.c;
      label.textContent = lvl.t;
      label.style.color = lvl.c;
    });
  }
  bindStrengthMeter('#regPassword', '#regStrength');
  bindStrengthMeter('#resetNewPassword', '#resetStrength');

  // Clear inline field error as user types
  $$('.auth-form input').forEach(inp => {
    inp.addEventListener('input', () => {
      inp.closest('.field')?.classList.remove('show-error');
    });
  });

  // Interactive Rollback Preview card on left showcase
  let previewRolledBack = false;
  $('#previewUndoBtn')?.addEventListener('click', () => {
    previewRolledBack = !previewRolledBack;
    const btn = $('#previewUndoBtn');
    const badge = $('#previewStatusBadge');
    $('#previewFromBal').textContent = previewRolledBack ? '₹50,000' : '₹40,000';
    $('#previewToBal').textContent   = previewRolledBack ? '₹15,000' : '₹25,000';
    badge.textContent = previewRolledBack ? 'Rolled Back' : 'Success';
    badge.className = `preview-status ${previewRolledBack ? 'is-rolled' : 'is-success'}`;
    btn.classList.toggle('is-rolled', previewRolledBack);
    btn.querySelector('span').textContent = previewRolledBack ? 'Replay Transfer' : 'Try Rollback Undo';
  });

  // Subtle 3D tilt on preview card
  const previewCard = $('#authPreviewCard');
  if (previewCard) {
    previewCard.addEventListener('mousemove', e => {
      const r = previewCard.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width - 0.5) * 8;
      const y = ((e.clientY - r.top) / r.height - 0.5) * -8;
      previewCard.style.transform = `perspective(700px) rotateX(${y}deg) rotateY(${x}deg)`;
    });
    previewCard.addEventListener('mouseleave', () => {
      previewCard.style.transform = '';
    });
  }

  // Interactive Feature Pills
  $$('.feature-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      $$('.feature-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      if ($('#featurePillDesc')) $('#featurePillDesc').textContent = pill.dataset.desc || '';
    });
  });

  // Login
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    hideAuthError('#loginError');
    const form = e.target;
    if (!validateForm(form)) return;

    const btn = $('#loginBtn');
    setLoading(btn, true);
    try {
      const { user } = await API.post('/api/auth/login', {
        identifier: $('#loginId').value,
        password: $('#loginPassword').value,
        rememberMe: Boolean($('#loginRemember')?.checked),
      });
      await logIn(user);
    } catch (err) {
      showAuthError('#loginError', err.message);
    } finally {
      setLoading(btn, false);
    }
  });

  // Register
  $('#registerForm').addEventListener('submit', async e => {
    e.preventDefault();
    hideAuthError('#registerError');
    $('#regConfirmPassword').closest('.field').classList.remove('show-error');
    const form = e.target;
    if (!validateForm(form)) return;

    if ($('#regPassword').value !== $('#regConfirmPassword').value) {
      $('#regConfirmPassword').closest('.field').classList.add('show-error');
      $('#regConfirmError').textContent = 'Passwords must match.';
      return;
    }

    const btn = $('#registerBtn');
    setLoading(btn, true);
    try {
      const { user } = await API.post('/api/auth/register', {
        name: $('#regName').value.trim(),
        username: $('#regUsername').value.trim(),
        email: $('#regEmail').value.trim(),
        password: $('#regPassword').value,
      });
      toast('success', 'Account created', 'Welcome to Vaultrix — logging you in…');
      await logIn(user);
    } catch (err) {
      showAuthError('#registerError', err.message);
    } finally {
      setLoading(btn, false);
    }
  });

  // Forgot Password (2-step)
  let forgotTimer = null;
  function startResetCountdown(seconds) {
    clearInterval(forgotTimer);
    let rem = seconds;
    const render = () => {
      const m = String(Math.floor(rem / 60)).padStart(2, '0');
      const s = String(rem % 60).padStart(2, '0');
      if ($('#forgotCountdown')) $('#forgotCountdown').textContent = `${m}:${s}`;
    };
    render();
    forgotTimer = setInterval(() => {
      rem = Math.max(0, rem - 1);
      render();
      if (rem === 0) clearInterval(forgotTimer);
    }, 1000);
  }

  async function requestResetCode(btn) {
    hideAuthError('#forgotError');
    const usernameEl = $('#forgotUsername');
    const emailEl = $('#forgotEmail');
    let ok = true;
    [usernameEl, emailEl].forEach(el => {
      const valid = el.checkValidity() && el.value.trim() !== '';
      el.closest('.field').classList.toggle('show-error', !valid);
      if (!valid) ok = false;
    });
    if (!ok) return;

    setLoading(btn, true);
    try {
      const res = await API.post('/api/auth/forgot-password', {
        username: usernameEl.value.trim(),
        email: emailEl.value.trim(),
      });
      $('#forgotStep1').classList.remove('active');
      $('#forgotStep2').classList.add('active');
      if (res.resetCode) {
        $('#forgotCodeDisplay').textContent = res.resetCode;
        $('#forgotCodeBanner').style.display = 'flex';
      }
      startResetCountdown((res.expiresInMinutes || 15) * 60);
      toast('success', 'Code generated', res.message);
    } catch (err) {
      showAuthError('#forgotError', err.message);
    } finally {
      setLoading(btn, false);
    }
  }

  $('#forgotRequestBtn')?.addEventListener('click', () => requestResetCode($('#forgotRequestBtn')));
  $('#forgotResendBtn')?.addEventListener('click', () => requestResetCode($('#forgotResendBtn')));
  $('#fillResetCodeBtn')?.addEventListener('click', () => {
    $('#resetCode').value = $('#forgotCodeDisplay').textContent.trim();
    $('#resetCode').closest('.field').classList.remove('show-error');
    $('#resetNewPassword').focus();
  });

  $('#forgotForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    hideAuthError('#forgotError');
    if (!$('#forgotStep2').classList.contains('active')) {
      requestResetCode($('#forgotRequestBtn'));
      return;
    }

    let ok = true;
    $$('#forgotStep2 input[required]').forEach(el => {
      const valid = el.checkValidity() && el.value.trim() !== '';
      el.closest('.field').classList.toggle('show-error', !valid);
      if (!valid) ok = false;
    });
    if (!ok) return;

    if ($('#resetNewPassword').value !== $('#resetConfirmPassword').value) {
      $('#resetConfirmPassword').closest('.field').classList.add('show-error');
      $('#resetConfirmError').textContent = 'Passwords must match.';
      return;
    }

    const btn = $('#forgotResetBtn');
    setLoading(btn, true);
    try {
      const res = await API.post('/api/auth/reset-password', {
        username: $('#forgotUsername').value.trim(),
        email: $('#forgotEmail').value.trim(),
        code: $('#resetCode').value.trim(),
        newPassword: $('#resetNewPassword').value,
      });
      clearInterval(forgotTimer);
      toast('success', 'Password reset', res.message);
      const resetUser = $('#forgotUsername').value.trim();
      $('#forgotForm').reset();
      $('#loginId').value = resetUser;
      $('#loginPassword').value = '';
      setAuthMode('login');
      $('#loginPassword').focus();
    } catch (err) {
      showAuthError('#forgotError', err.message);
    } finally {
      setLoading(btn, false);
    }
  });

  function updateRoleUI(user) {
    const isAdmin = Boolean(user && user.role === 'super_admin');
    if ($('#navSuperAdmin'))    $('#navSuperAdmin').style.display    = isAdmin ? '' : 'none';
    if ($('#sideSuperAdmin'))   $('#sideSuperAdmin').style.display   = isAdmin ? '' : 'none';
    if ($('#profileRoleBadge')) $('#profileRoleBadge').style.display = isAdmin ? 'inline-block' : 'none';
  }

  async function logIn(user) {
    state.currentUser = user;
    updateRoleUI(user);
    await loadAllData();

    $('#authScreen').classList.add('hide');
    $('#appRoot').classList.add('show');

    refreshProfileUI();
    populateAccountCustomerDropdown();
    populateAccountSelects();
    renderCustomerTable();
    renderAccountTable();
    renderRollbackTable();
    renderHistoryTable();
    computeAndAnimateStats();
    renderRecentActivity();
    renderNotifications();
    switchView('dashboard');

    toast('success', 'Logged in', `Welcome back, ${user.name.split(' ')[0]}.`);
  }

  async function logOut() {
    await API.post('/api/auth/logout').catch(() => {});
    state.currentUser = null;
    state.customers = [];
    state.accounts = [];
    state.transactions = [];
    state.notifications = [];
    state.auditLogs = [];
    state.adminUsers = [];
    state.adminTransactions = [];
    state.adminAuditLogs = [];
    updateRoleUI(null);
    $('#appRoot').classList.remove('show');
    $('#authScreen').classList.remove('hide');
    $('#loginForm').reset();
    $('#registerForm').reset();
    hideAuthError('#loginError');
  }

  $('#logoutBtn').addEventListener('click', e => { e.preventDefault(); logOut(); });

  // Check if already logged in (page refresh)
  async function checkSession() {
    try {
      const user = await API.get('/api/auth/me');
      if (user) {
        await logIn(user);
      } else {
        $('#preloader').classList.add('hide');
      }
    } catch {
      $('#preloader').classList.add('hide');
    }
  }

  /* ============================================================
     PROFILE
  ============================================================ */
  function refreshProfileUI() {
    const u = state.currentUser;
    if (!u) return;
    $('#chipName').textContent = u.name;
    $('#chipAvatar').src = u.avatar || `https://api.dicebear.com/7.x/notionists/svg?seed=${encodeURIComponent(u.username)}&backgroundColor=b6e3f4`;
    $('#profileAvatarImg').src = u.avatar || $('#chipAvatar').src;
    $('#profileNameDisplay').textContent = u.name;
    $('#profileUsernameDisplay').textContent = '@' + u.username;
    $('#profileEmailDisplay').textContent = u.email;
    $('#profilePhoneDisplay').textContent = u.mobile || 'Not provided';
    const dt = new Date(u.created_at);
    $('#profileCreatedDisplay').textContent = isNaN(dt)
      ? '—'
      : dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    $('#editName').value = u.name;
    $('#editUsername').value = u.username;
    $('#editEmail').value = u.email;
    $('#editMobile').value = u.mobile || '';
    // Update hero card holder name
    const cardHolder = $('#cardHolderName');
    if (cardHolder) cardHolder.textContent = u.name;
  }

  $('#profileForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (!validateForm(e.target)) return;
    const btn = e.target.querySelector('button[type="submit"]');
    setLoading(btn, true);
    try {
      const updated = await API.put('/api/auth/profile', {
        name: $('#editName').value.trim(),
        username: $('#editUsername').value.trim(),
        email: $('#editEmail').value.trim(),
        mobile: $('#editMobile').value.trim(),
      });
      state.currentUser = { ...state.currentUser, ...updated };
      refreshProfileUI();
      toast('success', 'Profile updated', 'Your details have been saved.');
    } catch (err) {
      toast('error', 'Update failed', err.message);
    } finally {
      setLoading(btn, false);
    }
  });

  $('#avatarInput').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const updated = await API.put('/api/auth/avatar', { avatar: reader.result });
        state.currentUser = updated;
        refreshProfileUI();
        toast('success', 'Photo updated', 'Your new profile picture is saved.');
      } catch (err) {
        toast('error', 'Update failed', err.message);
      }
    };
    reader.readAsDataURL(file);
  });

  $('#openChangePassword').addEventListener('click', () => {
    $('#passwordForm').reset();
    hideAuthError('#passwordError');
    $('#passwordModal').classList.add('show');
  });
  $('#passwordCancel').addEventListener('click', () => $('#passwordModal').classList.remove('show'));
  $('#passwordModal').addEventListener('click', e => {
    if (e.target.id === 'passwordModal') $('#passwordModal').classList.remove('show');
  });

  $('#passwordForm').addEventListener('submit', async e => {
    e.preventDefault();
    hideAuthError('#passwordError');
    if (!validateForm(e.target)) return;
    const btn = e.target.querySelector('button[type="submit"]');
    setLoading(btn, true);
    try {
      await API.put('/api/auth/password', {
        currentPassword: $('#currentPassword').value,
        newPassword: $('#newPassword').value,
      });
      $('#passwordModal').classList.remove('show');
      toast('success', 'Password changed', 'Your password has been updated.');
    } catch (err) {
      showAuthError('#passwordError', err.message);
    } finally {
      setLoading(btn, false);
    }
  });

  /* ============================================================
     ANIMATED DASHBOARD STATS (100% DYNAMIC FROM DATABASE)
  ============================================================ */
  function computeAndAnimateStats() {
    const dbStats       = state.dbStats || {};
    const successCount  = dbStats.successfulTransactions ?? state.transactions.filter(t => t.status === 'Success').length;
    const failedCount   = dbStats.failedTransactions ?? state.transactions.filter(t => t.status === 'Failed').length;
    const rollbackCount = dbStats.rollbackCount ?? state.transactions.filter(t => t.status === 'Rolled Back').length;
    const totalBalance  = dbStats.totalBalance ?? state.accounts.reduce((s, a) => s + a.balance, 0);

    $('#statCustomers').dataset.count    = dbStats.totalCustomers ?? state.customers.length;
    $('#statAccounts').dataset.count     = dbStats.totalAccounts ?? state.accounts.length;
    $('#statBalance').dataset.count      = totalBalance;
    $('#statTransactions').dataset.count = dbStats.totalTransactions ?? state.transactions.length;
    $('#statSuccess').dataset.count      = successCount;
    $('#statFailed').dataset.count       = failedCount;
    $('#statRollback').dataset.count     = rollbackCount;

    $$('.stat-num').forEach(el => {
      const target   = Number(el.dataset.count);
      const prefix   = el.dataset.prefix || '';
      const duration = 1400;
      const start    = performance.now();
      function tick(now) {
        const p     = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - p, 3);
        const val   = Math.floor(eased * target);
        el.textContent = prefix + val.toLocaleString('en-IN');
        if (p < 1) requestAnimationFrame(tick);
        else el.textContent = prefix + target.toLocaleString('en-IN');
      }
      requestAnimationFrame(tick);
    });

    // Dynamic Hero Card update from database
    const primaryAccount = dbStats.primaryAccount || state.accounts[0];
    if (primaryAccount) {
      const cardNumEl = $('#cardNumber');
      if (cardNumEl) {
        // Format account number as virtual bank card
        const numStr = primaryAccount.id.replace(/\D/g, '').padStart(16, '411000713348');
        cardNumEl.innerHTML = numStr.match(/.{1,4}/g).join('&nbsp;&nbsp;');
      }
    }
    if (state.currentUser) {
      const nameEl = $('#cardHolderName');
      if (nameEl) nameEl.textContent = state.currentUser.name;
    }

    // Hero card balance animation (Live Vault Total Balance)
    const cardEl     = $('#cardBalance');
    const cardTarget = totalBalance;
    const startT     = performance.now();
    const dur        = 1600;
    function animCard(now) {
      const p     = Math.min(1, (now - startT) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      cardEl.textContent = fmtINR(Math.floor(eased * cardTarget));
      if (p < 1) requestAnimationFrame(animCard);
    }
    requestAnimationFrame(animCard);
  }

  /* ============================================================
     RECENT ACTIVITY (dashboard)
  ============================================================ */
  function renderRecentActivity() {
    const list   = $('#recentActivityList');
    const iconMap = { Deposit: ['fa-arrow-down', 'green'], Withdraw: ['fa-arrow-up', 'red'], Transfer: ['fa-right-left', 'blue'] };
    const rows   = state.transactions.slice(0, 7);
    if (rows.length === 0) {
      list.innerHTML = `<div style="padding:24px;text-align:center;color:var(--muted)">No transactions yet.</div>`;
      return;
    }
    list.innerHTML = rows.map(t => {
      const [icon, color] = iconMap[t.type] || ['fa-circle', 'blue'];
      return `
      <div class="activity-row">
        <div class="activity-icon icon-${color}"><i class="fa-solid ${icon}"></i></div>
        <div class="activity-text">
          <b>${t.type} · ${t.id}</b>
          <span>${t.from_account !== '—' ? t.from_account : ''}${t.from_account !== '—' && t.to_account !== '—' ? ' → ' : ''}${t.to_account !== '—' ? t.to_account : ''} · ${t.status}</span>
        </div>
        <div class="activity-amount">${fmtINR(t.amount)}</div>
      </div>`;
    }).join('');
  }

  /* ============================================================
     FORM VALIDATION
  ============================================================ */
  function validateForm(form) {
    let valid = true;
    $$('input[required], select[required]', form).forEach(input => {
      const field = input.closest('.field');
      const ok    = input.checkValidity() && input.value.trim() !== '';
      field.classList.toggle('show-error', !ok);
      if (!ok) valid = false;
    });
    return valid;
  }

  /* ============================================================
     CUSTOMER MODULE
  ============================================================ */
  function renderCustomerTable(filter = '') {
    const tbody = $('#customerTable tbody');
    const rows  = state.customers.filter(c =>
      c.name.toLowerCase().includes(filter.toLowerCase()) ||
      c.id.toLowerCase().includes(filter.toLowerCase()) ||
      c.email.toLowerCase().includes(filter.toLowerCase())
    );
    tbody.innerHTML = rows.map(c => `
      <tr data-id="${c.id}">
        <td class="mono">${c.id}</td>
        <td>${c.name}</td>
        <td class="mono">${c.phone}</td>
        <td>${c.email}</td>
        <td>${c.address}</td>
        <td style="white-space:nowrap;">
          <button class="row-icon-btn edit-cust" title="Edit"><i class="fa-solid fa-pen"></i></button>
          <button class="row-icon-btn danger delete-cust" title="Delete"><i class="fa-solid fa-trash"></i></button>
        </td>
      </tr>`).join('') || `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:24px;">No customers found.</td></tr>`;

    $$('.edit-cust', tbody).forEach(btn => btn.addEventListener('click', e => {
      const id = e.target.closest('tr').dataset.id;
      loadCustomerIntoForm(id);
    }));
    $$('.delete-cust', tbody).forEach(btn => btn.addEventListener('click', async e => {
      const id = e.target.closest('tr').dataset.id;
      try {
        await API.delete(`/api/customers/${id}`);
        state.customers = state.customers.filter(c => c.id !== id);
        renderCustomerTable($('#customerSearch').value);
        populateAccountCustomerDropdown();
        toast('success', 'Customer removed', `${id} deleted from records.`);
      } catch (err) {
        toast('error', 'Delete failed', err.message);
      }
    }));
  }

  function loadCustomerIntoForm(id) {
    const c = state.customers.find(c => c.id === id);
    if (!c) return;
    state.editingCustomerId = id;
    $('#custId').value      = c.id;
    $('#custName').value    = c.name;
    $('#custPhone').value   = c.phone;
    $('#custEmail').value   = c.email;
    $('#custAddress').value = c.address;
    switchView('customers');
  }

  $('#customerForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    if (!validateForm(form)) return;
    const btn = form.querySelector('button[type="submit"]');
    setLoading(btn, true);
    try {
      const payload = {
        name:    $('#custName').value.trim(),
        phone:   $('#custPhone').value.trim(),
        email:   $('#custEmail').value.trim(),
        address: $('#custAddress').value.trim(),
      };
      if (state.editingCustomerId) {
        const updated = await API.put(`/api/customers/${state.editingCustomerId}`, payload);
        const idx = state.customers.findIndex(c => c.id === state.editingCustomerId);
        state.customers[idx] = updated;
        toast('success', 'Customer updated', `${updated.id} saved successfully.`);
      } else {
        const created = await API.post('/api/customers', payload);
        state.customers.unshift(created);
        toast('success', 'Customer added', `${created.id} created successfully.`);
      }
      state.editingCustomerId = null;
      form.reset();
      renderCustomerTable();
      populateAccountCustomerDropdown();
    } catch (err) {
      toast('error', 'Save failed', err.message);
    } finally {
      setLoading(btn, false);
    }
  });

  $('#custUpdateBtn').addEventListener('click', () => {
    if (!state.editingCustomerId) { toast('error', 'No customer selected', 'Pick a row to edit first.'); return; }
    $('#customerForm').requestSubmit();
  });
  $('#custDeleteBtn').addEventListener('click', async () => {
    if (!state.editingCustomerId) { toast('error', 'No customer selected', 'Pick a row to delete first.'); return; }
    try {
      await API.delete(`/api/customers/${state.editingCustomerId}`);
      state.customers = state.customers.filter(c => c.id !== state.editingCustomerId);
      state.editingCustomerId = null;
      $('#customerForm').reset();
      renderCustomerTable();
      populateAccountCustomerDropdown();
      toast('success', 'Customer removed', 'Record deleted.');
    } catch (err) {
      toast('error', 'Delete failed', err.message);
    }
  });
  $('#customerSearch').addEventListener('input', e => renderCustomerTable(e.target.value));

  /* ============================================================
     ACCOUNT MODULE
  ============================================================ */
  function populateAccountCustomerDropdown() {
    const sel = $('#accCustomer');
    sel.innerHTML = '<option value="">Select customer</option>' +
      state.customers.map(c => `<option value="${c.id}">${c.name} (${c.id})</option>`).join('');
  }

  function populateAccountSelects() {
    const opts = state.accounts.map(a =>
      `<option value="${a.id}">${a.id} — ${a.customer_name} (${fmtINR(a.balance)})</option>`
    ).join('');
    ['#depAccount', '#wdAccount', '#fromAccount', '#toAccount'].forEach(sel => {
      $(sel).innerHTML = '<option value="">Select account</option>' + opts;
    });
  }

  function renderAccountTable(filter = '') {
    const tbody = $('#accountTable tbody');
    const rows  = state.accounts.filter(a =>
      a.id.toLowerCase().includes(filter.toLowerCase()) ||
      a.customer_name.toLowerCase().includes(filter.toLowerCase())
    );
    tbody.innerHTML = rows.map(a => `
      <tr data-id="${a.id}">
        <td class="mono">${a.id}</td>
        <td>${a.customer_name}</td>
        <td>${a.type}</td>
        <td class="mono">${fmtINR(a.balance)}</td>
        <td><span class="badge ${a.status === 'Active' ? 'badge-success' : a.status === 'Frozen' ? 'badge-warn' : 'badge-danger'}">${a.status}</span></td>
        <td style="white-space:nowrap;">
          <button class="row-icon-btn edit-acc" title="Edit"><i class="fa-solid fa-pen"></i></button>
          <button class="row-icon-btn danger delete-acc" title="Delete"><i class="fa-solid fa-trash"></i></button>
        </td>
      </tr>`).join('') || `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:24px;">No accounts found.</td></tr>`;

    $$('.edit-acc', tbody).forEach(btn => btn.addEventListener('click', e => {
      loadAccountIntoForm(e.target.closest('tr').dataset.id);
    }));
    $$('.delete-acc', tbody).forEach(btn => btn.addEventListener('click', async e => {
      const id = e.target.closest('tr').dataset.id;
      try {
        await API.delete(`/api/accounts/${id}`);
        state.accounts = state.accounts.filter(a => a.id !== id);
        renderAccountTable($('#accountSearch').value);
        populateAccountSelects();
        toast('success', 'Account removed', `${id} deleted.`);
      } catch (err) {
        toast('error', 'Delete failed', err.message);
      }
    }));
  }

  function loadAccountIntoForm(id) {
    const a = state.accounts.find(a => a.id === id);
    if (!a) return;
    state.editingAccountId = id;
    $('#accNumber').value   = a.id;
    $('#accCustomer').value = a.customer_id;
    $('#accType').value     = a.type;
    $('#accBalance').value  = a.balance;
    $('#accStatus').value   = a.status;
    switchView('accounts');
  }

  $('#accountForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    if (!validateForm(form)) return;
    const btn = form.querySelector('button[type="submit"]');
    setLoading(btn, true);
    try {
      const payload = {
        customer_id: $('#accCustomer').value,
        type:        $('#accType').value,
        balance:     Number($('#accBalance').value),
        status:      $('#accStatus').value,
      };
      if (state.editingAccountId) {
        const updated = await API.put(`/api/accounts/${state.editingAccountId}`, payload);
        const idx = state.accounts.findIndex(a => a.id === state.editingAccountId);
        state.accounts[idx] = updated;
        toast('success', 'Account updated', `${updated.id} saved.`);
      } else {
        const created = await API.post('/api/accounts', payload);
        state.accounts.unshift(created);
        toast('success', 'Account created', `${created.id} is now active.`);
      }
      state.editingAccountId = null;
      form.reset();
      renderAccountTable();
      populateAccountSelects();
    } catch (err) {
      toast('error', 'Save failed', err.message);
    } finally {
      setLoading(btn, false);
    }
  });

  $('#accUpdateBtn').addEventListener('click', () => {
    if (!state.editingAccountId) { toast('error', 'No account selected', 'Pick a row to edit first.'); return; }
    $('#accountForm').requestSubmit();
  });
  $('#accDeleteBtn').addEventListener('click', async () => {
    if (!state.editingAccountId) { toast('error', 'No account selected', 'Pick a row to delete first.'); return; }
    try {
      await API.delete(`/api/accounts/${state.editingAccountId}`);
      state.accounts = state.accounts.filter(a => a.id !== state.editingAccountId);
      state.editingAccountId = null;
      $('#accountForm').reset();
      renderAccountTable();
      populateAccountSelects();
      toast('success', 'Account removed', 'Record deleted.');
    } catch (err) {
      toast('error', 'Delete failed', err.message);
    }
  });
  $('#accountSearch').addEventListener('input', e => renderAccountTable(e.target.value));

  /* ============================================================
     DEPOSIT
  ============================================================ */
  $('#depositForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    if (!validateForm(form)) return;
    const btn = $('#depositBtn');
    setLoading(btn, true);
    try {
      const { transaction, account } = await API.post('/api/transactions/deposit', {
        account_id: $('#depAccount').value,
        amount:     Number($('#depAmount').value),
      });

      // Update local state
      const idx = state.accounts.findIndex(a => a.id === account.id);
      if (idx > -1) state.accounts[idx] = account;
      state.transactions.unshift({ ...transaction, date: new Date(transaction.created_at) });

      $('#depositBurst').classList.add('show');
      setTimeout(() => $('#depositBurst').classList.remove('show'), 1400);
      toast('success', 'Deposit successful', `${fmtINR(transaction.amount)} credited to ${account.id}.`);
      pushNotification('fa-arrow-down', 'green', 'Deposit successful', `${fmtINR(transaction.amount)} credited to ${account.id}.`);
      form.reset();
      populateAccountSelects();
      renderAccountTable($('#accountSearch').value);
      renderRecentActivity();
      renderHistoryTable();
      renderRollbackTable();
      computeAndAnimateStats();
    } catch (err) {
      toast('error', 'Deposit failed', err.message);
    } finally {
      setLoading(btn, false);
    }
  });

  /* ============================================================
     WITHDRAW
  ============================================================ */
  $('#withdrawForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    if (!validateForm(form)) return;
    const btn = $('#withdrawBtn');
    setLoading(btn, true);
    const errField = $('#wdAmount').closest('.field');
    errField.classList.remove('show-error');
    $('#wdError').textContent = 'Enter a valid amount.';

    try {
      const { transaction, account } = await API.post('/api/transactions/withdraw', {
        account_id: $('#wdAccount').value,
        amount:     Number($('#wdAmount').value),
      });
      const idx = state.accounts.findIndex(a => a.id === account.id);
      if (idx > -1) state.accounts[idx] = account;
      state.transactions.unshift({ ...transaction, date: new Date(transaction.created_at) });

      toast('success', 'Withdrawal successful', `${fmtINR(transaction.amount)} debited from ${account.id}.`);
      pushNotification('fa-arrow-up', 'blue', 'Withdrawal successful', `${fmtINR(transaction.amount)} debited from ${account.id}.`);
      form.reset();
      populateAccountSelects();
      renderAccountTable($('#accountSearch').value);
      renderRecentActivity();
      renderHistoryTable();
      renderRollbackTable();
      computeAndAnimateStats();
    } catch (err) {
      // May include a failed transaction in the response — load it if available
      if (err.message.includes('Insufficient')) {
        errField.classList.add('show-error');
        $('#wdError').textContent = err.message;
        pushNotification('fa-circle-xmark', 'red', 'Withdrawal failed', err.message);
        // Reload transactions to get the Failed entry
        const txns = await API.get('/api/transactions').catch(() => null);
        if (txns) state.transactions = txns.map(t => ({ ...t, date: new Date(t.created_at) }));
        renderRecentActivity(); renderHistoryTable(); computeAndAnimateStats();
      } else {
        toast('error', 'Withdrawal failed', err.message);
      }
    } finally {
      setLoading(btn, false);
    }
  });

  /* ============================================================
     TRANSFER
  ============================================================ */
  $('#transferForm').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    if (!validateForm(form)) return;

    $('#toAccount').closest('.field').classList.remove('show-error');
    $('#transferAmount').closest('.field').classList.remove('show-error');

    if ($('#fromAccount').value === $('#toAccount').value) {
      $('#toAccount').closest('.field').classList.add('show-error');
      $('#transferError').textContent = 'Source and destination must differ.';
      return;
    }

    const btn = $('#transferBtn');
    setLoading(btn, true);
    try {
      const { transaction, from, to } = await API.post('/api/transactions/transfer', {
        from_account_id: $('#fromAccount').value,
        to_account_id:   $('#toAccount').value,
        amount:          Number($('#transferAmount').value),
      });

      // Update local accounts
      [from, to].forEach(acc => {
        const idx = state.accounts.findIndex(a => a.id === acc.id);
        if (idx > -1) state.accounts[idx] = acc;
      });
      state.transactions.unshift({ ...transaction, date: new Date(transaction.created_at) });

      toast('success', 'Transfer complete', `${fmtINR(transaction.amount)} sent from ${from.id} to ${to.id}.`);
      pushNotification('fa-right-left', 'blue', 'Transfer completed', `${fmtINR(transaction.amount)} moved ${from.id} → ${to.id}.`);
      form.reset();
      populateAccountSelects();
      renderAccountTable($('#accountSearch').value);
      renderRecentActivity();
      renderHistoryTable();
      renderRollbackTable();
      computeAndAnimateStats();
    } catch (err) {
      if (err.message.includes('Insufficient')) {
        $('#transferAmount').closest('.field').classList.add('show-error');
        $('#transferAmountError').textContent = err.message;
        const txns = await API.get('/api/transactions').catch(() => null);
        if (txns) state.transactions = txns.map(t => ({ ...t, date: new Date(t.created_at) }));
        renderRecentActivity(); renderHistoryTable(); computeAndAnimateStats();
      } else {
        toast('error', 'Transfer failed', err.message);
      }
    } finally {
      setLoading(btn, false);
    }
  });

  /* ============================================================
     ROLLBACK MODULE
  ============================================================ */
  function renderRollbackTable(filter = '') {
    const tbody = $('#rollbackTable tbody');
    const rows  = state.transactions
      .filter(t => t.rollback_status === 'Eligible')
      .filter(t => t.id.toLowerCase().includes(filter.toLowerCase()))
      .slice(0, 25);

    tbody.innerHTML = rows.map(t => `
      <tr data-id="${t.id}">
        <td>${t.id}</td>
        <td>${t.type}</td>
        <td class="mono">${fmtINR(t.amount)}</td>
        <td><span class="badge badge-success">${t.status}</span></td>
        <td>${nowStrFromDate(t.date)}</td>
        <td><button class="btn-action btn-delete rollback-trigger"><i class="fa-solid fa-arrow-rotate-left"></i> Rollback</button></td>
      </tr>`).join('') || `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:24px;">No eligible transactions to roll back.</td></tr>`;

    $$('.rollback-trigger', tbody).forEach(btn => btn.addEventListener('click', e => {
      openRollbackModal(e.target.closest('tr').dataset.id);
    }));
  }

  function nowStrFromDate(d) {
    if (!d || isNaN(d)) return '—';
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) + ', ' +
      d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  }

  let pendingRollbackId = null;
  function openRollbackModal(id) {
    pendingRollbackId = id;
    $('#rollbackModalText').innerHTML = `This will reverse transaction <strong>${id}</strong> and restore the previous balances.`;
    $('#rollbackModal').classList.add('show');
  }
  $('#rollbackCancel').addEventListener('click', () => $('#rollbackModal').classList.remove('show'));
  $('#rollbackModal').addEventListener('click', e => {
    if (e.target.id === 'rollbackModal') $('#rollbackModal').classList.remove('show');
  });

  $('#rollbackConfirm').addEventListener('click', async () => {
    if (!pendingRollbackId) return;
    const btn = $('#rollbackConfirm');
    setLoading(btn, true);
    try {
      const { transaction } = await API.post(`/api/transactions/${pendingRollbackId}/rollback`);

      // Refresh all accounts and transactions from server
      const [accounts, txns] = await Promise.all([
        API.get('/api/accounts'),
        API.get('/api/transactions'),
      ]);
      state.accounts     = accounts;
      state.transactions = txns.map(t => ({ ...t, date: new Date(t.created_at) }));

      toast('success', 'Transaction rolled back', `${transaction.id} reversed. Balances restored.`);
      pushNotification('fa-arrow-rotate-left', 'purple', 'Transaction rolled back', `${transaction.id} was reversed successfully.`);
    } catch (err) {
      toast('error', 'Rollback failed', err.message);
    } finally {
      pendingRollbackId = null;
      setLoading(btn, false);
      $('#rollbackModal').classList.remove('show');
      renderRollbackTable($('#rollbackSearch').value);
      renderHistoryTable();
      renderAccountTable($('#accountSearch').value);
      populateAccountSelects();
      computeAndAnimateStats();
      renderRecentActivity();
    }
  });

  $('#rollbackSearch').addEventListener('input', e => renderRollbackTable(e.target.value));

  /* ============================================================
     TRANSACTION HISTORY
  ============================================================ */
  function getFilteredHistory() {
    const search     = $('#historySearch').value.toLowerCase();
    const typeFilter = $('#historyFilter').value;
    const sort       = $('#historySort').value;

    let rows = state.transactions.filter(t =>
      (typeFilter === 'all' || t.type === typeFilter) &&
      (t.id.toLowerCase().includes(search) ||
       (t.from_account || '').toLowerCase().includes(search) ||
       (t.to_account || '').toLowerCase().includes(search))
    );

    if (sort === 'desc')        rows.sort((a, b) => b.date - a.date);
    if (sort === 'asc')         rows.sort((a, b) => a.date - b.date);
    if (sort === 'amount_desc') rows.sort((a, b) => b.amount - a.amount);
    if (sort === 'amount_asc')  rows.sort((a, b) => a.amount - b.amount);
    return rows;
  }

  function statusBadge(status) {
    if (status === 'Success')     return '<span class="badge badge-success">Success</span>';
    if (status === 'Failed')      return '<span class="badge badge-danger">Failed</span>';
    if (status === 'Rolled Back') return '<span class="badge badge-warn">Rolled Back</span>';
    return `<span class="badge badge-neutral">${status}</span>`;
  }

  function renderHistoryTable() {
    const all        = getFilteredHistory();
    const totalPages = Math.max(1, Math.ceil(all.length / state.historyPageSize));
    state.historyPage = Math.min(state.historyPage, totalPages);
    const start = (state.historyPage - 1) * state.historyPageSize;
    const rows  = all.slice(start, start + state.historyPageSize);

    $('#historyTable tbody').innerHTML = rows.map(t => `
      <tr>
        <td>${t.id}</td>
        <td>${t.date ? t.date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}</td>
        <td class="mono">${t.from_account || '—'}</td>
        <td class="mono">${t.to_account || '—'}</td>
        <td>${t.type}</td>
        <td class="mono">${fmtINR(t.amount)}</td>
        <td>${statusBadge(t.status)}</td>
        <td>${t.rollback_status}</td>
      </tr>`).join('') || `<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:24px;">No transactions match your filters.</td></tr>`;

    // Pagination
    const pager = $('#historyPagination');
    let html = '';
    for (let i = 1; i <= totalPages; i++) {
      html += `<button class="page-btn ${i === state.historyPage ? 'active' : ''}" data-page="${i}">${i}</button>`;
    }
    pager.innerHTML = html;
    $$('.page-btn', pager).forEach(btn => btn.addEventListener('click', () => {
      state.historyPage = Number(btn.dataset.page);
      renderHistoryTable();
    }));
  }

  ['#historySearch'].forEach(sel => $(sel).addEventListener('input', () => { state.historyPage = 1; renderHistoryTable(); }));
  ['#historyFilter', '#historySort'].forEach(sel => $(sel).addEventListener('change', () => { state.historyPage = 1; renderHistoryTable(); }));

  $('#historyExportCsvBtn')?.addEventListener('click', () => {
    const rows = getFilteredHistory();
    if (!rows.length) {
      toast('error', 'Nothing to export', 'No transactions match your current filters.');
      return;
    }
    const headers = ['Txn ID', 'Date', 'From Account', 'To Account', 'Type', 'Amount (INR)', 'Status', 'Rollback Status'];
    const csvRows = rows.map(t => [
      t.id,
      t.created_at || (t.date ? t.date.toISOString() : ''),
      t.from_account || '—',
      t.to_account || '—',
      t.type,
      t.amount,
      t.status,
      t.rollback_status
    ]);
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadCsv(`vaultrix-transactions-${dateStamp}.csv`, headers, csvRows);
    toast('success', 'CSV exported', `Exported ${rows.length} transaction(s).`);
  });

  /* ============================================================
     AUDIT LOGS
  ============================================================ */
  function getFilteredAuditLogs() {
    const q = ($('#auditSearch')?.value || '').toLowerCase();
    return state.auditLogs.filter(a =>
      !q ||
      (a.action || '').toLowerCase().includes(q) ||
      (a.target || '').toLowerCase().includes(q) ||
      (a.details || '').toLowerCase().includes(q) ||
      (a.actor_name || '').toLowerCase().includes(q)
    );
  }

  function renderAuditLogsTable() {
    const tbody = $('#auditLogsTable tbody');
    if (!tbody) return;
    const rows = getFilteredAuditLogs();
    tbody.innerHTML = rows.map(a => `
      <tr>
        <td>${esc(nowStrFromDate(new Date(a.created_at)))}</td>
        <td>@${esc(a.actor_name)}</td>
        <td><span class="badge badge-neutral">${esc(a.action)}</span></td>
        <td class="mono">${esc(a.target || '—')}</td>
        <td>${esc(a.details || '')}</td>
      </tr>`).join('') || `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:24px;">No audit log events yet.</td></tr>`;
  }

  async function loadAuditLogs() {
    try {
      state.auditLogs = await API.get('/api/audit-logs');
      renderAuditLogsTable();
    } catch (err) {
      toast('error', 'Audit log load failed', err.message);
    }
  }

  $('#auditSearch')?.addEventListener('input', () => renderAuditLogsTable());
  $('#auditRefreshBtn')?.addEventListener('click', () => loadAuditLogs());
  $('#auditExportCsvBtn')?.addEventListener('click', () => {
    const rows = getFilteredAuditLogs();
    if (!rows.length) {
      toast('error', 'Nothing to export', 'No audit events match your search.');
      return;
    }
    const headers = ['Time', 'Actor', 'Action', 'Target', 'Details'];
    const csvRows = rows.map(a => [a.created_at, a.actor_name, a.action, a.target || '—', a.details || '']);
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadCsv(`vaultrix-audit-logs-${dateStamp}.csv`, headers, csvRows);
    toast('success', 'CSV exported', `Exported ${rows.length} audit event(s).`);
  });

  /* ============================================================
     DARK MODE + THEME
  ============================================================ */
  function setDark(on) {
    document.body.classList.toggle('dark', on);
    if ($('#darkModeSwitch')) $('#darkModeSwitch').checked = on;
    if ($('#themeToggleTop i')) $('#themeToggleTop i').className = on ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
    if ($('#authThemeToggle i')) $('#authThemeToggle i').className = on ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
  }
  $('#themeToggleTop').addEventListener('click', () => setDark(!document.body.classList.contains('dark')));
  $('#authThemeToggle')?.addEventListener('click', () => setDark(!document.body.classList.contains('dark')));
  $('#darkModeSwitch').addEventListener('change', e => setDark(e.target.checked));

  // Close open modals with Escape key
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    $('#rollbackModal')?.classList.remove('show');
    $('#passwordModal')?.classList.remove('show');
  });

  $$('.theme-dot').forEach(dot => dot.addEventListener('click', () => {
    document.body.setAttribute('data-theme', dot.dataset.theme);
    $$('.theme-dot').forEach(d => d.classList.remove('active'));
    dot.classList.add('active');
  }));

  /* ============================================================
     LANGUAGE TRANSLATION
  ============================================================ */
  const langSelect = $('#langSelect');
  if (langSelect) {
    langSelect.addEventListener('change', (e) => {
      const lang = e.target.value;
      if (lang === 'en') {
        document.cookie = `googtrans=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;`;
        document.cookie = `googtrans=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; domain=.${location.hostname};`;
      } else {
        document.cookie = `googtrans=/en/${lang}; path=/;`;
      }
      location.reload();
    });

    const match = document.cookie.match(/googtrans=\/en\/([a-z]{2})/);
    if (match && match[1]) {
      langSelect.value = match[1];
    } else {
      langSelect.value = 'en';
    }
  }

  // Hide the google translate banner if it shows up
  const style = document.createElement('style');
  style.innerHTML = `
    .skiptranslate iframe { display: none !important; }
    body { top: 0 !important; }
    .skiptranslate { display: none !important; }
  `;
  document.head.appendChild(style);

  /* ============================================================
     SUPER ADMIN CONSOLE
  ============================================================ */
  async function loadSuperAdminData() {
    if (state.currentUser?.role !== 'super_admin') return;
    try {
      const [overview, users, txns, auditRows] = await Promise.all([
        API.get('/api/admin/overview'),
        API.get('/api/admin/users'),
        API.get('/api/admin/transactions'),
        API.get('/api/admin/audit-logs'),
      ]);
      state.adminUsers = users;
      state.adminTransactions = txns;
      state.adminAuditLogs = auditRows;
      renderAdminOverview(overview);
      renderAdminUsers($('#adminUserSearch')?.value || '');
      renderAdminTransactions();
      renderAdminAuditLogs();
    } catch (err) {
      toast('error', 'Super Admin load failed', err.message);
    }
  }

  function renderAdminOverview(ov) {
    if (!ov) return;
    $('#adminTotalUsers').textContent     = ov.totalUsers;
    $('#adminTotalCustomers').textContent = ov.totalCustomers;
    $('#adminTotalAccounts').textContent  = ov.totalAccounts;
    $('#adminTotalBalance').textContent   = fmtINR(ov.totalBalance);
    $('#adminTotalTxns').textContent      = ov.totalTransactions;
    $('#adminTotalRollbacks').textContent = ov.rollbackTransactions;
  }

  function renderAdminUsers(filter = '') {
    const tbody = $('#adminUsersTable tbody');
    if (!tbody) return;
    const q = filter.toLowerCase();
    const rows = state.adminUsers.filter(u =>
      u.name.toLowerCase().includes(q) ||
      u.username.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.id.toLowerCase().includes(q)
    );

    tbody.innerHTML = rows.map(u => {
      const isSelf = u.id === state.currentUser?.id;
      const roleBadge = u.role === 'super_admin'
        ? '<span class="badge badge-warn">Super Admin</span>'
        : '<span class="badge badge-neutral">User</span>';
      const statusBadgeHtml = u.status === 'Active'
        ? '<span class="badge badge-success">Active</span>'
        : '<span class="badge badge-danger">Suspended</span>';
      const nextStatus = u.status === 'Active' ? 'Suspended' : 'Active';
      const nextRole = u.role === 'super_admin' ? 'user' : 'super_admin';

      return `
        <tr data-id="${esc(u.id)}">
          <td class="mono">${esc(u.id)}</td>
          <td><strong>${esc(u.name)}</strong><br><small style="color:var(--muted)">@${esc(u.username)} · ${esc(u.email)}</small></td>
          <td>${roleBadge}</td>
          <td>${statusBadgeHtml}</td>
          <td>${u.customerCount}</td>
          <td>${u.accountCount}</td>
          <td class="mono">${fmtINR(u.totalBalance)}</td>
          <td style="white-space:nowrap;">
            ${isSelf ? '<span class="badge badge-neutral">You</span>' : `
              <button type="button" class="btn-action btn-update admin-status-btn" data-next="${nextStatus}">
                ${u.status === 'Active' ? 'Suspend' : 'Activate'}
              </button>
              <button type="button" class="btn-action btn-save admin-role-btn" data-next="${nextRole}">
                ${u.role === 'super_admin' ? 'Make User' : 'Make Admin'}
              </button>
              <button type="button" class="btn-action btn-delete admin-delete-btn" title="Delete tenant"><i class="fa-solid fa-trash"></i></button>
            `}
          </td>
        </tr>`;
    }).join('') || `<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:24px;">No users found.</td></tr>`;

    $$('.admin-status-btn', tbody).forEach(btn => btn.addEventListener('click', async e => {
      const id = e.target.closest('tr').dataset.id;
      const next = btn.dataset.next;
      try {
        await API.patch(`/api/admin/users/${id}/status`, { status: next });
        toast('success', 'User updated', `${id} is now ${next}.`);
        loadSuperAdminData();
      } catch (err) {
        toast('error', 'Action failed', err.message);
      }
    }));

    $$('.admin-role-btn', tbody).forEach(btn => btn.addEventListener('click', async e => {
      const id = e.target.closest('tr').dataset.id;
      const next = btn.dataset.next;
      try {
        await API.patch(`/api/admin/users/${id}/role`, { role: next });
        toast('success', 'Role updated', `${id} role set to ${next}.`);
        loadSuperAdminData();
      } catch (err) {
        toast('error', 'Action failed', err.message);
      }
    }));

    $$('.admin-delete-btn', tbody).forEach(btn => btn.addEventListener('click', async e => {
      const id = e.target.closest('tr').dataset.id;
      if (!confirm(`Delete tenant ${id} and all their customers, accounts, and transactions?`)) return;
      try {
        await API.delete(`/api/admin/users/${id}`);
        toast('success', 'Tenant deleted', `${id} and all associated records removed.`);
        loadSuperAdminData();
      } catch (err) {
        toast('error', 'Delete failed', err.message);
      }
    }));
  }

  function renderAdminTransactions() {
    const tbody = $('#adminTxnsTable tbody');
    if (!tbody) return;
    tbody.innerHTML = state.adminTransactions.map(t => `
      <tr>
        <td class="mono">${esc(t.id)}</td>
        <td>@${esc(t.tenant_username || t.user_id || '—')}</td>
        <td>${esc(t.type)}</td>
        <td class="mono">${esc(t.from_account || '—')}</td>
        <td class="mono">${esc(t.to_account || '—')}</td>
        <td class="mono">${fmtINR(t.amount)}</td>
        <td>${statusBadge(t.status)}</td>
        <td>${nowStrFromDate(new Date(t.created_at))}</td>
      </tr>`).join('') || `<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:24px;">No platform transactions yet.</td></tr>`;
  }

  function renderAdminAuditLogs() {
    const tbody = $('#adminAuditTable tbody');
    if (!tbody) return;
    tbody.innerHTML = state.adminAuditLogs.map(a => `
      <tr>
        <td>${esc(nowStrFromDate(new Date(a.created_at)))}</td>
        <td>@${esc(a.actor_name)}</td>
        <td><span class="badge badge-neutral">${esc(a.action)}</span></td>
        <td class="mono">${esc(a.target || '—')}</td>
        <td>${esc(a.details || '')}</td>
      </tr>`).join('') || `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:24px;">No platform audit events yet.</td></tr>`;
  }

  $('#adminUserSearch')?.addEventListener('input', e => renderAdminUsers(e.target.value));
  $('#adminRefreshBtn')?.addEventListener('click', () => loadSuperAdminData());

  /* ============================================================
     BOOTSTRAP — check session and start the app
  ============================================================ */
  checkSession();

});
