/* Shows the released screens until the database has been upgraded, then the new ones
   (*.v2.html) without needing another app update. */
(function () {
  var target = document.currentScript.getAttribute('data-v2');
  var FLAG = 'sc_db_v2';
  function go() { if (window.stop) window.stop(); location.replace(target + location.search + location.hash); }
  try { if (localStorage.getItem(FLAG) === '1') return go(); } catch (e) { return; }
  var last = 0;
  function check() {
    if (Date.now() - last < 60000) return;
    last = Date.now();
    // this function only exists on the upgraded database
    fetch('https://rhqpiskqgfmotazjzbnm.supabase.co/rest/v1/rpc/cust_needs_password', {
      method: 'POST', cache: 'no-store',
      headers: { apikey: 'sb_publishable_Jf7gwY9zb3exmw8RD98ERQ_o66Pq2xY', 'Content-Type': 'application/json' },
      body: '{"p_phone":"0"}'
    }).then(function (r) {
      if (r.ok) { localStorage.setItem(FLAG, '1'); go(); }
    }).catch(function () {});
  }
  check();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
  setInterval(check, 10 * 60000);
})();
