// Customer app: the shop's Google reviews, and a short tour for new installs.
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, css, text) => {
    const n = document.createElement(tag);
    if (css) n.style.cssText = css;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  // ---------- Google reviews ----------
  // Shown exactly as Google returns them (no filtering, editing or saving), with Google's required credits.
  const ENDPOINT = 'https://rhqpiskqgfmotazjzbnm.supabase.co/functions/v1/google-reviews';
  const BOX = 'background:#fff;border:1px solid #e5dac9;border-radius:18px;padding:14px;box-shadow:0 4px 14px rgba(42,27,18,0.06);';
  const MUTED = 'font-size:0.72rem;color:#6f5a47;';
  const LINK = 'color:#8a4f1d;font-weight:700;text-decoration:none;';
  const stars = (n) => {
    const full = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
    const s = el('span', 'color:#f59e0b;letter-spacing:1px;white-space:nowrap;', '★'.repeat(full) + '☆'.repeat(5 - full));
    s.setAttribute('aria-label', full + ' out of 5 stars');
    return s;
  };
  const safeUrl = (u) => (/^https:\/\//i.test(u || '') ? u : '');
  const link = (url, text, css) => {
    const a = el('a', css || LINK, text);
    if (safeUrl(url)) {
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.addEventListener('click', (e) => {
        if (!window.AndroidBridge || !window.AndroidBridge.openExternalUrl) return;
        e.preventDefault();
        window.AndroidBridge.openExternalUrl(url);
      });
    }
    return a;
  };

  function reviewBox(r) {
    const who = r.authorAttribution || {};
    const box = el('article', BOX + 'display:flex;flex-direction:column;gap:8px;');
    box.className = 'sc-review';

    const head = el('div', 'display:flex;align-items:center;gap:10px;');
    if (safeUrl(who.photoUri)) {
      const img = el('img', 'width:36px;height:36px;border-radius:50%;flex-shrink:0;');
      img.src = who.photoUri;
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.onerror = () => img.remove();
      head.append(img);
    }
    const name = el('div', 'min-width:0;flex:1;');
    name.append(link(who.uri, who.displayName || 'Google user', 'display:block;font-weight:800;font-size:0.84rem;color:#1c120c;text-decoration:none;overflow-wrap:anywhere;'));
    const line = el('div', MUTED + 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;');
    line.append(stars(r.rating), el('span', '', r.relativePublishTimeDescription || ''));
    name.append(line);
    head.append(name);
    box.append(head);

    const text = (r.text && r.text.text) || '';
    if (text) box.append(el('div', 'font-size:0.82rem;line-height:1.5;color:#3b2a1d;white-space:pre-line;overflow-wrap:anywhere;', text));
    if (r.originalText && r.text && r.originalText.languageCode !== r.text.languageCode) box.append(el('div', MUTED, 'Translated by Google'));

    const foot = el('div', 'display:flex;justify-content:space-between;gap:10px;font-size:0.72rem;');
    if (safeUrl(r.googleMapsUri)) foot.append(link(r.googleMapsUri, 'View on Google Maps ↗'));
    if (safeUrl(r.flagContentUri)) foot.append(link(r.flagContentUri, 'Report', 'color:#6f5a47;margin-left:auto;'));
    box.append(foot);
    return box;
  }

  function renderReviews(data) {
    const host = $('#scReviews');
    const list = data && Array.isArray(data.reviews) ? data.reviews : [];
    if (!host || !list.length) return false;
    const title = el('div', 'display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;');
    title.append(el('div', 'font-size:0.95rem;font-weight:800;color:#1c120c;', 'What customers say'));
    // Google's text credit: exact words, never translated or wrapped.
    const credit = el('span', 'font-family:Roboto,Arial,sans-serif;font-weight:400;font-size:13px;color:#5e5e5e;white-space:nowrap;', 'Google Maps');
    credit.setAttribute('translate', 'no');
    title.append(credit);
    const parts = [title];
    if (data.rating) {
      const sum = el('div', MUTED + 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;');
      sum.append(el('strong', 'font-size:1.05rem;color:#1c120c;', Number(data.rating).toFixed(1)), stars(data.rating),
        el('span', '', data.userRatingCount ? '(' + data.userRatingCount + ' ratings)' : ''));
      parts.push(sum);
    }
    parts.push(el('div', MUTED, 'Sorted by relevance, as provided by Google.'));
    list.forEach((r) => parts.push(reviewBox(r)));
    const note = el('div', MUTED, 'Reviews aren’t verified by Google, but Google checks for and removes fake content. ');
    note.append(link('https://support.google.com/contributionpolicy/answer/7422880', 'Learn more'));
    parts.push(note);
    if (safeUrl(data.googleMapsUri)) parts.push(link(data.googleMapsUri, 'See all reviews on Google Maps ↗', LINK + 'font-size:0.8rem;text-align:center;'));
    host.replaceChildren(...parts);
    host.style.display = 'flex';
    return true;
  }

  // Ask once, when the customer first reaches My card. Nothing is stored on the phone.
  let asked = false;
  async function loadReviews() {
    if (asked) return;
    asked = true;
    try {
      const res = await fetch(ENDPOINT, { method: 'POST', cache: 'no-store' });
      if (!res.ok || !renderReviews(await res.json())) asked = false;
    } catch (_) { asked = false; }
  }
  function watchReviews() {
    const near = $('#customerGoogleReviewBtn');
    if (near && $('#scReviews') && window.IntersectionObserver) new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) loadReviews(); }, { rootMargin: '0px 0px 300px 0px' }).observe(near);
  }

  // ---------- App tour: shown once to every customer, new or updating ----------
  const TOUR_KEY = 'sc_tour';

  const STEPS = [
    ['home', '.sc-home-summary', 'Your stamps', 'See how many stamps you have and what reward comes next.'],
    ['home', '.sc-qr-outline-btn', 'Scan at the shop', 'At the counter, tap here and scan the shop’s QR code. One scan a day.'],
    ['home', '#tabViewHome .sc-special-card', 'Today’s Special', 'The dessert of the day. Tap it to order.'],
    ['chat', '[data-sc-tab="chat"]', 'Sweet chat', 'Tell the chat how you feel and it suggests something sweet.'],
    ['order', '[data-sc-tab="order"]', 'Order', 'Order for pickup or delivery, and see your past orders.'],
    ['card', '[data-sc-tab="card"]', 'My card', 'Your loyalty card, rewards and visit history.'],
    ['home', '#customerSettingsBtn, #openSettingsBtn', 'Settings', 'Change your settings, or see this tour again.']
  ];
  let step = -1, layer = null, ring = null, card = null, timer = null;
  const shown = (n) => !!n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden';
  // Wait until the home screen is really in front: no sign-in, Gmail, update or other pop-up over it.
  function ready() {
    if (!shown($('#customerDashboard')) || !window.scSwitchTab) return false;
    if ($('#scGate') || $('#scAccountModal')) return false;
    const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return !!top && !!top.closest('#customerDashboard, #customerBottomNav');
  }

  function closeTour() {
    if (!layer) return false;
    clearTimeout(timer);
    layer.remove();
    layer = null;
    localStorage.setItem(TOUR_KEY, 'done');
    window.scSwitchTab('home');
    return true;
  }

  function button(text, css, run) {
    const b = el('button', 'border:0;border-radius:12px;padding:10px 16px;font:inherit;font-weight:800;font-size:0.82rem;cursor:pointer;' + css, text);
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
  }

  function show(i) {
    if (i >= STEPS.length) return closeTour();
    step = i;
    const [tab, selector, title, body] = STEPS[i];
    window.scSwitchTab(tab);
    ring.style.display = card.style.display = 'none';
    const target = Array.from(document.querySelectorAll(selector)).find(shown);
    if (target && !target.closest('#customerBottomNav')) target.scrollIntoView({ block: 'center' });
    clearTimeout(timer);
    // the tab slides in, so measure after it has settled
    timer = setTimeout(() => {
      if (!layer) return;
      const r = target ? target.getBoundingClientRect() : null;
      if (r) {
        Object.assign(ring.style, { display: 'block', left: r.left - 6 + 'px', top: r.top - 6 + 'px', width: r.width + 12 + 'px', height: r.height + 12 + 'px' });
      }
      const row = el('div', 'display:flex;gap:8px;align-items:center;margin-top:12px;');
      row.append(button('Skip', 'background:none;color:#6f5a47;padding-left:0;', closeTour), el('span', 'flex:1;'));
      if (i) row.append(button('Back', 'background:#f1e7da;color:#1c120c;', () => show(i - 1)));
      row.append(button(i === STEPS.length - 1 ? 'Done' : 'Next', 'background:#1c120c;color:#fff;', () => show(i + 1)));
      card.replaceChildren(
        el('div', MUTED + 'font-weight:800;', (i + 1) + ' of ' + STEPS.length),
        el('div', 'font-size:1rem;font-weight:800;color:#1c120c;margin-top:2px;', title),
        el('div', 'font-size:0.84rem;line-height:1.45;color:#3b2a1d;margin-top:4px;', body),
        row);
      card.style.display = 'block';
      const h = card.offsetHeight;
      let top = r ? r.bottom + 16 : (innerHeight - h) / 2;
      if (r && top + h > innerHeight - 12) top = r.top - h - 16;
      card.style.top = Math.max(12, Math.min(top, innerHeight - h - 12)) + 'px';
    }, 350);
  }

  function startTour() {
    if (layer) return;
    // the layer catches every tap, so nothing underneath can be pressed during the tour
    layer = el('div', 'position:fixed;inset:0;z-index:3000;');
    layer.id = 'scTour';
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-label', 'App tour');
    ring = el('div', 'position:fixed;border:3px solid #d89b56;border-radius:18px;box-shadow:0 0 0 9999px rgba(23,13,8,0.66);pointer-events:none;');
    card = el('div', 'position:fixed;left:16px;right:16px;max-width:420px;margin:0 auto;background:#fff;border-radius:20px;padding:16px;box-shadow:0 18px 40px rgba(23,13,8,0.4);');
    layer.append(ring, card);
    document.body.append(layer);
    show(0);
  }

  window.scCloseTour = closeTour;
  window.scStartTour = () => {
    // the Settings window has its own close button; use it so it closes the usual way
    const close = $('#closeSettingsModalBtn');
    if (close) close.click();
    setTimeout(() => { if (shown($('#customerDashboard'))) startTour(); }, 250);
  };

  document.addEventListener('DOMContentLoaded', () => {
    watchReviews();
    const replay = $('#scReplayTourBtn');
    if (replay) replay.addEventListener('click', window.scStartTour);
    if (localStorage.getItem(TOUR_KEY) === 'done') return;
    let calm = 0;
    const wait = setInterval(() => {
      if (localStorage.getItem(TOUR_KEY) === 'done' || layer) return clearInterval(wait);
      calm = ready() ? calm + 1 : 0;
      // two quiet seconds, so pop-ups that open just after sign-in come first
      if (calm >= 3) { clearInterval(wait); startTour(); }
    }, 700);
  });
})();
