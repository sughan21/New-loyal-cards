/* Mandatory update: the installed Android customer app cannot be used once a newer version is
   published in data/version.json. The website and iPhone web app load the newest pages by
   themselves, so nothing is blocked there. */
(function () {
  var bridge = window.AndroidBridge;
  if (!bridge || !bridge.getAppVersionCode || !bridge.getAppFlavor || bridge.getAppFlavor() !== 'customer') return;

  var VERSION_URL = 'https://sughan21.github.io/New-loyal-cards/data/version.json';
  var APK_URL = 'https://github.com/sughan21/New-loyal-cards/releases/latest/download/LoyaltyPass-Customer.apk';
  var KEY = 'sc_required_version'; // remembered, so going offline does not skip the update
  var installed = Number(bridge.getAppVersionCode()) || 0;

  function read() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }

  function button(label, style, onTap) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = 'width:100%;max-width:320px;padding:14px;margin-top:12px;border-radius:14px;font-size:1rem;font-weight:800;cursor:pointer;' + style;
    b.addEventListener('click', onTap);
    return b;
  }

  function show(latest) {
    if (document.getElementById('scUpdateGate')) return;
    var el = document.createElement('div');
    el.id = 'scUpdateGate';
    el.setAttribute('role', 'alertdialog');
    el.setAttribute('aria-modal', 'true');
    el.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#1c120c;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;';
    var h = document.createElement('h2');
    h.textContent = 'Update required';
    var p = document.createElement('p');
    p.style.cssText = 'max-width:320px;line-height:1.5;';
    p.textContent = 'Version ' + latest.name + ' of your loyalty pass is ready. Please update to keep using it. Your stamps are safe.';
    el.append(h, p,
      button('Update now', 'border:0;background:#d9a441;color:#1c120c;', function () { bridge.downloadApk(APK_URL); }),
      button('Download in browser instead', 'border:1px solid #d9a441;background:transparent;color:#d9a441;', function () { bridge.openExternalUrl(APK_URL); }));
    document.body.appendChild(el);
    if (document.activeElement) document.activeElement.blur();
    // keep the keyboard and screen readers out of the screens underneath
    Array.prototype.forEach.call(document.body.children, function (c) { if (c !== el) c.inert = true; });
  }

  function apply() {
    var latest = read();
    if (latest && latest.code > installed) show(latest);
  }

  function check() {
    fetch(VERSION_URL + '?_t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (v) {
        var code = v && Number(v.customerVersionCode || v.versionCode);
        if (!code) return;
        localStorage.setItem(KEY, JSON.stringify({ code: code, name: String(v.customerVersion || v.version) }));
        if (code > installed) return apply();
        var el = document.getElementById('scUpdateGate');
        if (el) location.reload(); // the announcement was withdrawn
      })
      .catch(function () {});
  }

  apply();
  check();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
  setInterval(check, 30 * 60000);
})();
