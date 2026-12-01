// External pre-paint theme initializer (CSP-compliant: script-src 'self', zero inline scripts).
try {
  var saved = localStorage.getItem('ut.theme');
  var meta = document.querySelector('meta[name="color-scheme"]');
  if (saved === 'light' || saved === 'dark') {
    document.documentElement.setAttribute('data-theme', saved);
    if (meta) meta.setAttribute('content', saved);
  }
} catch {}
