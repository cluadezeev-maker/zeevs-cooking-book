// The add-recipe form. The site has no server and holds no keys: a submission is packed
// into files and handed to the phone's share sheet, where the user saves it to their own
// Google Drive (inputs/inbox). tools/inbox.py reads that folder.
(function () {
  'use strict';

  const form = document.getElementById('add-form');
  const status = document.getElementById('add-status');
  // File types the share sheet accepts and tools/inbox.py recognises.
  const EXTENSIONS = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
    'text/plain': 'txt',
  };

  // The home receiver (tools/receiver.py) is reachable only on the owner's private Tailscale
  // network. Its address is kept on this device, not in the public site: a setup link
  // (add.html#receiver=<address>) stores it, and add.html#receiver=off forgets it.
  const RECEIVER_KEY = 'cookbook:receiver';

  function readSetupLink() {
    const match = location.hash.match(/^#receiver=(.+)$/);
    if (!match) return;
    history.replaceState(null, '', location.pathname);
    try {
      const value = decodeURIComponent(match[1]);
      if (value === 'off') {
        localStorage.removeItem(RECEIVER_KEY);
        return;
      }
      const url = new URL(value);
      const allowed = (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.endsWith('.ts.net');
      if (allowed && confirm('לשמור במכשיר הזה את כתובת המחשב בבית?\n' + url.hostname)) {
        localStorage.setItem(RECEIVER_KEY, url.origin);
      }
    } catch (error) {
      status.textContent = 'קישור ההגדרה לא תקין, או שהדפדפן לא מאפשר לשמור אותו.';
    }
  }

  function showDirectLink() {
    let receiver = null;
    try {
      receiver = localStorage.getItem(RECEIVER_KEY);
    } catch (error) {
      return;
    }
    if (!receiver) return;
    document.getElementById('direct-link').href = receiver + '/add';
    document.getElementById('direct').hidden = false;
    document.getElementById('fallback-title').hidden = false;
  }

  readSetupLink();
  showDirectLink();

  function stamp(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return (
      date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) + '-' +
      pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds())
    );
  }

  // One submission = recipe_<stamp>.txt (the form fields, as JSON) + recipe_<stamp>_<n>.<ext> attachments.
  function buildFiles() {
    const now = new Date();
    const id = 'recipe_' + stamp(now);
    const picked = Array.from(form.elements.files.files);
    const attachments = picked.map(
      (file, index) => new File([file], id + '_' + (index + 1) + '.' + EXTENSIONS[file.type], { type: file.type })
    );
    const note = {
      name: form.elements.name.value.trim(),
      link: form.elements.link.value.trim(),
      text: form.elements.text.value.trim(),
      requests: form.elements.requests.value.trim(),
      submitted_at: now.toISOString(),
      files: attachments.map((file) => file.name),
    };
    const noteFile = new File([JSON.stringify(note, null, 2)], id + '.txt', { type: 'text/plain' });
    return [noteFile].concat(attachments);
  }

  function download(files) {
    files.forEach((file) => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      link.click();
      URL.revokeObjectURL(link.href);
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const picked = Array.from(form.elements.files.files);
    const hasContent = form.elements.link.value.trim() || form.elements.text.value.trim() || picked.length;
    if (!hasContent) {
      status.textContent = 'צריך לפחות קישור, טקסט או קובץ אחד.';
      return;
    }
    const unsupported = picked.filter((file) => !EXTENSIONS[file.type]);
    if (unsupported.length) {
      status.textContent =
        'אפשר לצרף רק תמונות (JPG, PNG, WebP), PDF או קובץ טקסט. לא מתאים: ' +
        unsupported.map((file) => file.name).join(', ');
      return;
    }

    const files = buildFiles();
    if (!(navigator.canShare && navigator.canShare({ files }))) {
      download(files);
      status.textContent = 'הדפדפן הזה לא פותח חלון שיתוף, אז הקבצים ירדו למכשיר. מעלים אותם לתיקיית inbox ב-Drive.';
      return;
    }
    try {
      await navigator.share({ files, title: form.elements.name.value.trim() || 'מתכון חדש' });
      form.reset();
      status.textContent = 'אם שמרת ב-Drive בתיקיית inbox, המתכון ממתין שם. עכשיו מבקשים מ-Claude לעבד את המתכונים שממתינים.';
    } catch (error) {
      status.textContent =
        error.name === 'AbortError'
          ? 'השיתוף בוטל. הטופס נשאר כמו שהוא.'
          : 'השיתוף נכשל (' + error.name + '). הטופס נשאר כמו שהוא, אפשר לנסות שוב.';
    }
  });
})();
