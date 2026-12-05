// The add-recipe page. The public site has no server and holds no keys, so it cannot save
// anything itself: recipes are submitted through the home receiver (tools/receiver.py),
// which is reachable only on the owner's private Tailscale network.
//
// The receiver's address is kept on this device, not in the public site. A setup link
// (add.html#receiver=<address>) stores it, and add.html#receiver=off forgets it.
// index.js reads the same key to send the add-recipe button straight to the form.
(function () {
  'use strict';

  const RECEIVER_KEY = 'cookbook:receiver';
  const status = document.getElementById('add-status');

  function readSetupLink() {
    const match = location.hash.match(/^#receiver=(.+)$/);
    if (!match) return;
    history.replaceState(null, '', location.pathname);
    try {
      const value = decodeURIComponent(match[1]);
      if (value === 'off') {
        localStorage.removeItem(RECEIVER_KEY);
        status.textContent = 'כתובת המחשב בבית נמחקה מהמכשיר הזה.';
        return;
      }
      const url = new URL(value);
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.ts.net')) {
        status.textContent = 'קישור ההגדרה לא תקין.';
        return;
      }
      if (confirm('לשמור במכשיר הזה את כתובת המחשב בבית?\n' + url.hostname)) {
        localStorage.setItem(RECEIVER_KEY, url.origin);
        status.textContent = 'הכתובת נשמרה במכשיר הזה.';
      }
    } catch (error) {
      status.textContent = 'קישור ההגדרה לא תקין, או שהדפדפן לא מאפשר לשמור אותו.';
    }
  }

  function showState() {
    let receiver = null;
    try {
      receiver = localStorage.getItem(RECEIVER_KEY);
    } catch (error) {
      receiver = null;
    }
    if (receiver) document.getElementById('direct-link').href = receiver + '/add';
    document.getElementById('add-ready').hidden = !receiver;
    document.getElementById('add-setup').hidden = Boolean(receiver);
  }

  readSetupLink();
  showState();
})();
