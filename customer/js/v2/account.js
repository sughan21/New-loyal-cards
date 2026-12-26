/* Every card is linked to one Gmail (Continue with Google). This file handles that link,
   Google sign-in, the password reset email and the "your password was cleared" notice. */
(function () {
  const INTENT = 'sc_auth_intent';   // why we left the app: login | connect | recovery
  const PENDING = 'sc_auth_pending'; // signed in with Google, but no card linked yet
  const MY_CODE = 'sc_my_code';      // this customer's own setup code, while it lasts
  const DRAFT = 'sc_signup_draft';   // sign-up fields kept while away at Google (never the password)
  const DRAFT_FIELDS = ['regName', 'regPhone', 'regSetupCode', 'regBdayDay', 'regBdayMonth'];
  const db = () => window.loyaltyDb;
  const app = () => window.loyaltyApp || window.customerApp;
  const toast = (m, t) => app() && app().showToast(m, t || 'gold');
  // The iPhone wrapper app cannot open Google sign-in; the web app in Safari can.
  const iosApp = () => Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.iosAction);
  const store = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (_) {} };
  const read = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };

  // The Android app comes back through its own link; websites come back to the same page.
  function redirectUrl(extra) {
    const native = window.AndroidBridge && window.AndroidBridge.getAuthRedirect && window.AndroidBridge.getAuthRedirect();
    const base = native || (location.origin + location.pathname + '?authflow=1');
    return extra ? base + (base.includes('?') ? '&' : '?') + extra : base;
  }

  function modal(html) {
    let el = document.getElementById('scAccountModal');
    if (!el) {
      el = document.createElement('div');
      el.id = 'scAccountModal';
      el.className = 'modal-backdrop';
      document.body.appendChild(el);
      el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-close]')) close(); });
    }
    el.innerHTML = '<div class="modal-dialog" style="max-width:380px;">' +
      '<button type="button" class="modal-close-btn" data-close aria-label="Close">&times;</button>' + html + '</div>';
    el.classList.add('active');
    return el;
  }
  const close = () => { const el = document.getElementById('scAccountModal'); if (el) el.classList.remove('active'); };

  const input = (id, type, label) =>
    `<input id="${id}" type="${type}" class="custom-input" placeholder="${label}" aria-label="${label}" style="width:100%;margin-top:8px;">`;
  const button = (id, label) =>
    `<button type="button" id="${id}" class="primary-btn" style="width:100%;margin:10px 0 0;"><span>${label}</span></button>`;
  const title = (h, p) =>
    `<h3 style="font-size:1.2rem;color:var(--text-pure);">${h}</h3><p style="font-size:0.8rem;color:var(--text-muted);margin-top:4px;">${p}</p>`;
  const on = (el, id, fn) => el.querySelector('#' + id).addEventListener('click', fn);
  const value = (el, id) => el.querySelector('#' + id).value.trim();

  async function google(intent) {
    if (iosApp()) return toast('Google sign-in does not work in this app. Please open the web app in Safari.', 'error');
    if (!db() || !db().auth()) return toast('No connection to the server.', 'error');
    if (!(await db().googleEnabled())) return toast('Google sign-in is not switched on yet.', 'error');
    store(INTENT, intent);
    const { data, error } = await db().auth().auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: redirectUrl(), skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } }
    });
    if (error || !data || !data.url) return toast('Could not start Google sign-in.', 'error');
    if (window.AndroidBridge && window.AndroidBridge.openExternalUrl) window.AndroidBridge.openExternalUrl(data.url);
    else location.assign(data.url);
  }

  // After coming back from Google.
  async function signedIn(intent) {
    if (intent === 'register') {
      const email = await db().gmail();
      if (!email) {
        await db().authSignOut();
        toast('Please choose a Gmail address.', 'error');
      }
      restoreDraft();
      return showGmailStatus();
    }
    if (intent === 'connect') return link();
    const customer = await db().authLogin();
    if (customer) {
      store(PENDING, '');
      close();
      hideGate();
      app().adoptCustomer(customer);
      return toast(`Welcome back, ${customer.name}!`, 'success');
    }
    if (app() && app().currentUser && db().hasCustomerSession()) return link();
    close();
    return finishSignup();
  }

  // Signed in with Google but no card yet: ask for the mobile number and birthday.
  async function finishSignup() {
    app().switchAuthTab('register');
    await showGmailStatus();
    const name = document.getElementById('regName');
    if (name && !name.value) name.value = await db().googleName();
    const phone = document.getElementById('regPhone');
    if (phone) phone.focus();
    toast('Almost done. Enter your mobile number and birthday, and choose a password.', 'gold');
  }

  async function link() {
    const res = await db().linkAuth();
    store(PENDING, '');
    if (res.ok) {
      close();
      hideGate();
      toast('Gmail added. You can now use it to sign in and reset your password.', 'success');
      return requireGmail();
    }
    const why = {
      card_already_linked: 'This card already has a Gmail. Ask the cashier for a setup code to change it.',
      login_used_elsewhere: 'That Gmail is already on a different card. Choose another one.',
      not_gmail: 'Please choose a Gmail address.',
      signin: 'Sign in with your mobile number first.'
    };
    await db().authSignOut();
    toast(why[res.error] || 'Could not add the Gmail. Please try again.', 'error');
  }

  // A screen that cannot be closed until the card has a Gmail.
  function showGate() {
    let el = document.getElementById('scGate');
    if (!el) {
      el = document.createElement('div');
      el.id = 'scGate';
      el.style.cssText = 'position:fixed;inset:0;z-index:9000;background:rgba(30,20,12,0.82);display:flex;align-items:center;justify-content:center;padding:20px;';
      el.innerHTML = '<div class="modal-dialog" style="max-width:380px;transform:none;opacity:1;">' +
        title('Add your Gmail to continue', 'Every loyalty card now needs a Gmail. It keeps your stamps safe and is where password reset links are sent.') +
        button('scGateGoogle', 'Continue with Google') +
        '<button type="button" id="scGateOut" style="width:100%;margin-top:10px;background:none;border:0;color:var(--text-muted);font-size:0.8rem;cursor:pointer;">Sign out</button></div>';
      document.body.appendChild(el);
      on(el, 'scGateGoogle', () => google('connect'));
      on(el, 'scGateOut', () => { hideGate(); app().customerLogout(true); });
    }
  }
  function hideGate() { const el = document.getElementById('scGate'); if (el) el.remove(); }

  // Shown when a phone number is typed for a cleared card. Never contains a code.
  function passwordCleared() {
    const el = modal(title('Please set up your sign-in again', 'For your safety, the password on this card was cleared.') +
      '<p style="font-size:0.85rem;margin-top:8px;">If you are still signed in on a phone, open the app there: your setup code is shown to you. If you added your Gmail, continue with Google. If neither works, the shop can help.</p>' +
      button('scGoogle', 'Continue with Google') + button('scHaveCode', 'I have my setup code'));
    on(el, 'scGoogle', () => google('login'));
    on(el, 'scHaveCode', () => { close(); app().switchAuthTab('register'); });
  }

  // Shown only inside the signed-in customer's own app.
  async function showMyCode(phone) {
    const open = document.getElementById('scMyCode');
    if (open && open.closest('.modal-backdrop.active')) return;
    let saved = null;
    try { saved = JSON.parse(read(MY_CODE) || 'null'); } catch (_) {}
    if (!saved || saved.phone !== phone || saved.until < Date.now()) {
      const code = await db().mySetupCode();
      if (!code) return;
      saved = { phone, code, until: Date.now() + 23 * 3600 * 1000 };
      store(MY_CODE, JSON.stringify(saved));
    }
    const el = modal(title('Your password was cleared', 'Your private setup code. Do not share it.') +
      `<div id="scMyCode" style="font-size:1.8rem;font-weight:800;letter-spacing:6px;text-align:center;margin:10px 0;">${saved.code.replace(/\D/g, '')}</div>` +
      '<p style="font-size:0.8rem;">Choose a new password now. The code is only needed to set up another phone (Create New Account), and works for 24 hours.</p>' +
      input('scNew', 'password', 'New password (8 characters or more)') + input('scNew2', 'password', 'Type it again') +
      button('scSave', 'Save password'));
    on(el, 'scSave', async () => {
      const a = value(el, 'scNew');
      if (a.length < 8 || a === 'password123') return toast('Use at least 8 characters, not a common password.', 'error');
      if (a !== value(el, 'scNew2')) return toast('The two passwords do not match.', 'error');
      if (!(await db().setPassword(await window.LoyaltyCrypto.hashPassword(a)))) return toast('Could not save. Check your connection.', 'error');
      store(MY_CODE, '');
      close();
      toast('Password saved.', 'success');
    });
  }

  // Run whenever the app is opened or someone signs in.
  async function requireGmail() {
    const a = app();
    if (!a || !a.currentUser || !db()) return hideGate();
    const phone = a.currentUser.phone;
    if (!db().hasCustomerSession()) {
      const cleared = await db().needsPassword(phone);
      if (cleared === null) return; // offline: try again later
      a.customerLogout(true);
      return cleared ? passwordCleared() : toast('Please sign in again to continue.', 'gold');
    }
    if (read(PENDING)) await link(); // they pressed Continue with Google before signing in
    const linked = await db().cardLinked();
    if (linked === false && !iosApp() && await db().googleEnabled()) return showGate();
    if (linked === true) hideGate();
    if (await db().needsPassword(phone)) await showMyCode(phone);
  }

  // ---- sign-up form: Gmail is verified with Google before the card is made
  async function showGmailStatus() {
    const box = document.getElementById('scGmailBox');
    if (!box || !db()) return;
    const email = await db().gmail();
    box.querySelector('#scGmailText').textContent = email ? `✓ Gmail verified: ${email}` : 'Gmail (required)';
    box.querySelector('#scGmailBtn').textContent = email ? 'Change' : 'Continue with Google';
  }
  function saveDraft() {
    store(DRAFT, JSON.stringify(DRAFT_FIELDS.map(id => (document.getElementById(id) || {}).value || '')));
  }
  function restoreDraft() {
    try {
      JSON.parse(read(DRAFT) || '[]').forEach((v, i) => { const e = document.getElementById(DRAFT_FIELDS[i]); if (e) e.value = v; });
    } catch (_) {}
    store(DRAFT, '');
    app().switchAuthTab('register');
  }
  function addGmailStep() {
    const submit = document.querySelector('#registerForm button[type=submit]');
    if (!submit || document.getElementById('scGmailBox')) return;
    const box = document.createElement('div');
    box.id = 'scGmailBox';
    box.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;font-size:0.82rem;';
    box.innerHTML = '<span id="scGmailText">Gmail (required)</span><button type="button" id="scGmailBtn" class="scanner-opt-btn" style="margin:0;min-width:auto;">Continue with Google</button>';
    submit.parentElement.insertBefore(box, submit);
    box.querySelector('#scGmailBtn').addEventListener('click', async () => {
      await db().authSignOut();
      saveDraft();
      google('register');
    });
    showGmailStatus();
  }

  async function sendReset(email) {
    if (!/@(gmail|googlemail)\.com$/i.test(email)) return toast('Enter the Gmail address on your card.', 'error');
    store(INTENT, 'recovery');
    const { error } = await db().auth().auth.resetPasswordForEmail(email, { redirectTo: redirectUrl('recovery=1') });
    if (error) return toast('Could not send the email just now. Please try again later.', 'error');
    close();
    toast('If that email is on an account, a reset link is on its way.', 'success');
  }

  function openRecover() {
    const el = modal(title('Forgot your password?', 'Use the Gmail on your card.') +
      button('scGoogle', 'Continue with Google') +
      input('scEmail', 'email', 'Your Gmail address') + button('scReset', 'Email me a reset link') +
      '<p style="font-size:0.75rem;color:var(--text-muted);margin-top:12px;">No Gmail on your card yet? Open the app on a phone where you are still signed in. If you have none, the shop can help.</p>');
    on(el, 'scGoogle', () => google('login'));
    on(el, 'scReset', () => sendReset(value(el, 'scEmail')));
  }

  function openNewPassword() {
    const el = modal(title('Choose a new password', 'This is the password you use with your mobile number.') +
      input('scNew', 'password', 'New password (8 characters or more)') + input('scNew2', 'password', 'Type it again') +
      button('scSave', 'Save password'));
    on(el, 'scSave', async () => {
      const a = value(el, 'scNew');
      if (a.length < 8) return toast('Use at least 8 characters.', 'error');
      if (a !== value(el, 'scNew2')) return toast('The two passwords do not match.', 'error');
      const { error } = await db().auth().auth.updateUser({ password: a });
      if (error) return toast('Could not save the password: ' + error.message, 'error');
      const customer = await db().authLogin();
      close();
      if (!customer) return toast('No card is linked to this Gmail yet.', 'gold');
      await db().setPassword(await window.LoyaltyCrypto.hashPassword(a));
      app().adoptCustomer(customer);
      toast('Password changed. You are signed in.', 'success');
    });
  }

  // Coming back from Google or from an email link.
  async function finishRedirect() {
    const q = new URLSearchParams(location.search);
    if (!q.get('authflow')) return;
    const code = q.get('code');
    const failed = q.get('error_description');
    history.replaceState(null, '', location.pathname);
    if (failed) return toast(failed, 'error');
    if (!code || !db() || !db().auth()) return;
    const { error } = await db().auth().auth.exchangeCodeForSession(code);
    if (error) return toast('That sign-in link has expired or was opened on another device. Please try again.', 'error');
    const intent = q.get('recovery') ? 'recovery' : (read(INTENT) || 'login');
    store(INTENT, '');
    if (intent === 'recovery') return openNewPassword();
    await signedIn(intent);
  }

  window.ScAccount = { google, openRecover, requireGmail, passwordCleared };

  window.addEventListener('load', async () => {
    addGmailStep();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) requireGmail(); });
    await finishRedirect();
    await requireGmail();
  });
})();
