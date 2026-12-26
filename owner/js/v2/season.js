// Christmas and New Year look for both apps (inside the app only; the home screen icon is unchanged).
// Turns itself off on 6 January 2027 at 6:00 AM India time.
(function () {
  const FROM = Date.parse('2026-12-15T00:00:00+05:30');
  const UNTIL = Date.parse('2027-01-06T06:00:00+05:30');
  const GREETING = 'Merry Christmas & Happy New Year!';
  const GREEN = '#14533f', RED = '#c0272d';
  if (Date.now() >= UNTIL) return;

  const css = `
    html.sc-xmas .app-header, html.sc-xmas .sc-owner-brand { background: ${GREEN} !important; border-color: ${GREEN} !important; }
    html.sc-xmas .sc-owner-brand { border-radius: 16px; padding: 10px 12px; }
    html.sc-xmas .sc-owner-sidebar { background: ${GREEN} !important; }
    html.sc-xmas .app-header .brand-title, html.sc-xmas .app-header .brand-title span, html.sc-xmas .app-header .brand-subtitle { color: #fff !important; }
    html.sc-xmas .app-header .header-icon-btn { color: #fff !important; background: rgba(255,255,255,0.14) !important; border-color: rgba(255,255,255,0.25) !important; }
    html.sc-xmas .primary-btn, html.sc-xmas .scan-main-btn, html.sc-xmas .sc-btn-dark, html.sc-xmas .sc-btn-amber,
    html.sc-xmas .sc-cta-gold, html.sc-xmas .sc-chat-send, html.sc-xmas .auth-tab-btn.active, html.sc-xmas .sc-order-cat.active {
      background: ${RED} !important; border-color: ${RED} !important; color: #fff !important; }
    .sc-xmas-banner { margin: 0 0 12px; border-radius: 14px; padding: 12px 14px; background: #fde3e3; color: #9b1c22; font-weight: 800; font-size: 0.86rem; text-align: center; }
  `;

  // The shop logo with a Santa hat and a small Santa, drawn here so no picture file is needed.
  function festive(img) {
    const c = document.createElement('canvas');
    c.width = c.height = 400;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, 400, 400);
    g.scale(2, 2);
    const fill = (color, d) => { g.fillStyle = color; g.fill(new Path2D(d)); };
    const dot = (color, x, y, r) => { g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
    const bar = (color, x, y, w, h) => { g.fillStyle = color; g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, h / 2) : g.rect(x, y, w, h); g.fill(); };
    g.save(); g.translate(36, 46); g.rotate(-20 * Math.PI / 180); g.scale(0.8, 0.8);
    fill('#d5262c', 'M-26 0 C-20 -30 6 -44 34 -26 C40 -22 42 -16 42 -10 L32 -12 C28 -18 22 -20 18 -18 L24 0 Z');
    bar('#fff', -31, -5, 60, 13); dot('#fff', 43, -8, 9);
    g.restore();
    g.save(); g.translate(170, 170); g.scale(0.7, 0.7);
    fill('#fff', 'M-28 6 Q-34 40 0 40 Q34 40 28 6 Q14 18 0 14 Q-14 18 -28 6Z');
    dot('#f6c9a4', 0, 0, 22);
    fill('#d5262c', 'M-24 -10 C-20 -36 8 -42 26 -26 L36 -12 L23 -10 Z');
    bar('#fff', -27, -15, 54, 10); dot('#fff', 37, -10, 7);
    dot('#2a1d14', -8, 1, 3); dot('#2a1d14', 8, 1, 3); dot('#ee8f7a', 0, 8, 5.5);
    fill('#fff', 'M0 13 Q-10 8 -20 16 Q-10 24 0 17 Q10 24 20 16 Q10 8 0 13Z');
    g.restore();
    return c.toDataURL('image/png');
  }

  const LOGOS = '.brand-logo-img, .auth-hero-img, .owner-badge-logo-img';
  let timer = null;

  function dress(img) {
    if (img.dataset.scPlain) return;
    const run = () => {
      if (!document.documentElement.classList.contains('sc-xmas') || img.dataset.scPlain || !img.naturalWidth) return;
      try { const plain = img.getAttribute('src'), made = festive(img); img.dataset.scPlain = plain; img.src = made; } catch (e) { /* keep the normal logo */ }
    };
    if (img.complete) run(); else img.addEventListener('load', run, { once: true });
  }

  function banner(parent, before) {
    if (!parent || parent.querySelector(':scope > .sc-xmas-banner')) return;
    const b = document.createElement('div');
    b.className = 'sc-xmas-banner';
    b.textContent = '🎄 ' + GREETING;
    parent.insertBefore(b, before || parent.firstChild);
  }

  function start() {
    if (Date.now() < FROM) return;
    const style = document.createElement('style');
    style.id = 'scXmasStyle';
    style.textContent = css;
    document.head.appendChild(style);
    document.documentElement.classList.add('sc-xmas');
    document.querySelectorAll(LOGOS).forEach(dress);
    const sub = document.querySelector('.app-header .brand-subtitle');
    if (sub) { sub.dataset.scPlain = sub.textContent; sub.textContent = GREETING; }
    banner(document.getElementById('tabViewHome'));
    banner(document.querySelector('.sc-owner-main'));
    banner(document.getElementById('ownerAuthSection'));
    // An app left open overnight goes back to normal too.
    timer = setInterval(check, 60000);
    document.addEventListener('visibilitychange', check);
  }

  function check() {
    if (Date.now() < UNTIL) return;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', check);
    document.documentElement.classList.remove('sc-xmas');
    document.getElementById('scXmasStyle')?.remove();
    document.querySelectorAll('.sc-xmas-banner').forEach((b) => b.remove());
    document.querySelectorAll('[data-sc-plain]').forEach((e) => {
      if (e.tagName === 'IMG') e.src = e.dataset.scPlain; else e.textContent = e.dataset.scPlain;
      delete e.dataset.scPlain;
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
