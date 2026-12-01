/* ──────────────────────────────────────────────────────────────
   One site footer for every page
   Replaces each page's old footer (the many "© 2025 Sikhs in India ·
   Preserving Sikh Heritage & Unity" variants) with the same block:
   social icons, © line for the three sites, tagline, Privacy Policy.
   Kept: anything useful inside the old footer (Back buttons, a
   Gurudwara's address, the homepage's Explore links); "Related
   reading" lives outside the footer and is untouched.

   The block sits between <!-- site-footer:start --> and
   <!-- site-footer:end -->, so running this again just refreshes it.

   Run:  node scripts/site-footer.js
   Used by build-gurudwaras-near-me.js and build-sikh-history-pages.js.
   ────────────────────────────────────────────────────────────── */
var ICON = {
  facebook: '<path fill="#fff" d="M15.1 8.4h-1.9c-.6 0-.8.3-.8.9v1.3h2.7l-.4 2.7h-2.3V20h-2.9v-6.7H7.4v-2.7h2.1V8.9c0-2.2 1.3-3.4 3.3-3.4.9 0 1.9.2 1.9.2v2.7z"/>',
  whatsapp: '<path fill="#fff" d="M12 4.6a7.3 7.3 0 0 0-6.3 11l-1 3.6 3.7-1A7.3 7.3 0 1 0 12 4.6zm0 13.3c-1.1 0-2.2-.3-3.1-.9l-.2-.1-2.2.6.6-2.1-.2-.2A6 6 0 1 1 12 17.9zm3.3-4.5c-.2-.1-1.1-.5-1.2-.6-.2-.1-.3-.1-.4.1l-.6.7c-.1.1-.2.1-.4 0a4.9 4.9 0 0 1-2.4-2.1c-.2-.3.2-.3.5-1 0-.1 0-.2 0-.3l-.5-1.3c-.1-.3-.3-.3-.4-.3h-.4a.7.7 0 0 0-.5.3 2.2 2.2 0 0 0-.7 1.6 3.8 3.8 0 0 0 .8 2 8.6 8.6 0 0 0 3.3 2.9c1.2.5 1.7.6 2.3.5a2 2 0 0 0 1.3-.9 1.6 1.6 0 0 0 .1-.9c0-.1-.2-.2-.4-.3z"/>',
  instagram: '<rect x="5.5" y="5.5" width="13" height="13" rx="3.8" fill="none" stroke="#fff" stroke-width="1.7"/><circle cx="12" cy="12" r="3.1" fill="none" stroke="#fff" stroke-width="1.7"/><circle cx="15.9" cy="8.1" r=".95" fill="#fff"/>',
  youtube: '<path fill="#fff" d="M10.2 9.2v5.6l4.8-2.8z"/>',
  x: '<path fill="#fff" d="M15.7 6h1.9l-4.1 4.7L18.3 18h-3.8l-3-3.9L8.1 18H6.2l4.4-5L6 6h3.9l2.7 3.6L15.7 6zm-.7 10.8h1L9.1 7.1H8z"/>'
};
var BG = {
  facebook: '#1877F2',
  whatsapp: '#25D366',
  instagram: 'url(#sfIg)',
  youtube: '#FF0000',
  x: '#000'
};
var LINKS = [
  ['facebook', 'https://www.facebook.com/SikhsinWorld', 'Facebook'],
  ['whatsapp', 'https://whatsapp.com/channel/0029VbE1JrUIyPtUz3qlSd0N', 'WhatsApp channel'],
  ['instagram', 'https://www.instagram.com/sikhs_in_india', 'Instagram'],
  ['youtube', 'https://www.youtube.com/@SikhsInIndia', 'YouTube'],
  ['x', 'https://x.com/SikhsinIndiacom', 'X']
];

function icon(name) {
  var defs = name === 'instagram'
    ? '<defs><linearGradient id="sfIg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#FEDA75"/><stop offset=".35" stop-color="#FA7E1E"/><stop offset=".65" stop-color="#D62976"/><stop offset="1" stop-color="#4F5BD5"/></linearGradient></defs>'
    : '';
  return '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true" focusable="false">' + defs +
    '<rect width="24" height="24" rx="5.5" fill="' + BG[name] + '"/>' + ICON[name] + '</svg>';
}

var CSS = '.sii-footer{background:#fff!important;color:#111!important;text-align:center!important;padding:16px 12px 18px!important;margin:24px 0 0!important;' +
  'border-top:3px solid #F7941D!important;font:15px/1.5 Calibri,Arial,Helvetica,sans-serif!important;clear:both;letter-spacing:normal!important;text-transform:none!important}' +
  '.sii-footer .sf-social{display:inline-flex!important;gap:8px;padding:5px 8px;background:#f2f2f2;border-radius:8px;margin:0 0 8px!important}' +
  '.sii-footer .sf-social a{display:inline-flex!important;border-radius:6px;transition:transform .15s;padding:0!important;margin:0!important;background:none!important}' +
  '.sii-footer .sf-social a:hover{transform:translateY(-2px)}' +
  '.sii-footer p{margin:0!important;padding:0!important;color:#111!important;font:inherit!important;font-size:15px!important;text-align:center!important;text-indent:0!important}' +
  '.sii-footer p a{color:inherit!important;text-decoration:none!important;font:inherit!important}' +
  '.sii-footer p a.sf-privacy{color:#0645ad!important;text-decoration:underline!important}' +
  '.sf-explore{background:#0d1b3e;padding:12px 12px 14px;text-align:center}' +
  '.sf-explore a{color:rgba(255,255,255,.85)!important;text-decoration:none!important;font-size:13px;display:inline-block;padding:4px 7px}' +
  '.sf-explore a:hover{color:#F7941D!important}' +
  '@media (max-width:600px){.sii-footer p{font-size:13.5px!important}.sii-footer p.sf-sites{font-size:12.5px!important}}';

function footerBlock() {
  var social = LINKS.map(function (l) {
    return '<a href="' + l[1] + '" target="_blank" rel="noopener" aria-label="SikhsInIndia on ' + l[2] + '">' + icon(l[0]) + '</a>';
  }).join('');
  return '<!-- site-footer:start -->\n<style>' + CSS + '</style>\n' +
    '<div class="sii-footer" role="contentinfo">\n' +
    '  <div class="sf-social">' + social + '</div>\n' +
    '  <p class="sf-sites">&copy; 2025 <a href="https://sikhsinworld.com/">SikhsInWorld.com</a> | ' +
    '<a href="https://sikhsinindia.com/">SikhsInIndia.com</a> | ' +
    '<a href="https://sikhsinuae.com/">SikhsInUAE.com</a></p>\n' +
    '  <p>Gurbani, Gurpurab greetings and Sikh heritage, every day</p>\n' +
    '  <p>Discover &bull; Learn &bull; Connect &bull; Serve</p>\n' +
    '  <p><a class="sf-privacy" href="/100-misc/11-privacy-policy.html">Privacy Policy</a></p>\n' +
    '</div>\n<!-- site-footer:end -->';
}

/* What to keep from an old footer: back links/buttons and a Gurudwara address. */
function keepFrom(old) {
  var kept = [];
  var backRe = /<(a|button)\b[^>]*(?:class="[^"]*(?:btn-back|hn-back|sh-back|back-button)[^"]*"|onclick="goBack\(\)")[^>]*>[\s\S]*?<\/\1>(?:\s*<script>[\s\S]*?<\/script>)?/g;
  var m;
  while ((m = backRe.exec(old))) kept.push('<div style="display:flex;justify-content:center;margin:18px auto 0;padding:0 12px">' + m[0] + '</div>');
  var addr = old.match(/<strong>\s*(Address|पता|ਪਤਾ):\s*<\/strong>([\s\S]*?)(?:<br\s*\/?>|<\/div>)/);
  if (addr && !/undefined/.test(addr[2]) && addr[2].trim()) {
    kept.push('<p class="sf-address" style="text-align:center;margin:18px 12px 0;font-size:14px;color:#333"><strong>' + addr[1] + ':</strong> ' + addr[2].trim() + '</p>');
  }
  return kept.join('\n');
}

/* The homepage keeps its Explore links (nav.footer-links) above the new footer. */
function keepExplore(old) {
  var nav = old.match(/<nav class="footer-links"[\s\S]*?<\/nav>/);
  if (!nav) return '';
  return '<div class="sf-explore">' + nav[0] + '</div>';
}

/* Index just after the </div> that closes the <div> starting at `start`. */
function closeOfDiv(s, start) {
  var re = /<div\b[^>]*>|<\/div\s*>/gi, depth = 0, m;
  re.lastIndex = start;
  while ((m = re.exec(s))) {
    depth += m[0][1] === '/' ? -1 : 1;
    if (depth === 0) return m.index + m[0].length;
  }
  return -1;
}

function applyFooter(html) {
  var block = footerBlock();
  // Already converted: refresh the block.
  if (html.indexOf('<!-- site-footer:start -->') !== -1) {
    return html.replace(/<!-- site-footer:start -->[\s\S]*?<!-- site-footer:end -->/, block);
  }
  var found = false;
  function replaceWith(match) {
    found = true;
    var kept = keepFrom(match) + keepExplore(match);
    return (kept ? kept + '\n' : '') + block;
  }
  // 1. <footer …>…</footer> elements (sikh-history pages keep their "All 365 days" link via keepFrom).
  var out = html.replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/g, function (m) {
    if (found) { var k = keepFrom(m); return k; } // a second <footer>: keep its back link only
    return replaceWith(m);
  });
  // 2. <div class="footer"> … </div>, matched with its own closing tag.
  var start;
  while ((start = out.search(/<div class="footer"[\s>]/)) !== -1) {
    var end = closeOfDiv(out, start);
    if (end === -1) break;
    var old = out.slice(start, end);
    var rep = found ? keepFrom(old) : replaceWith(old);
    out = out.slice(0, start) + rep + out.slice(end);
  }
  if (found) return out;
  // 3. No footer at all: add one before </body> (public pages only; see CLI filter).
  var at = out.search(/<\/body>/i);
  if (at === -1) return out;
  return out.slice(0, at) + block + '\n' + out.slice(at);
}

if (typeof module === 'object' && module.exports) module.exports = { applyFooter: applyFooter, footerBlock: footerBlock };

if (typeof require === 'function' && typeof module === 'object' && require.main === module) {
  var fs = require('fs'), path = require('path');
  var ROOT = path.join(__dirname, '..'), n = 0;
  // Admin, password, test and old/copy pages are not part of the public site.
  var SKIP = /(^|\/)(00-index|node_modules|old|backup|\.git)(\/|$)|copy|password|admin|test|template/i;
  (function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach(function (d) {
      if (d.name[0] === '.') return;
      var p = path.join(dir, d.name), rel = path.relative(ROOT, p).split(path.sep).join('/');
      if (d.isDirectory()) { if (!SKIP.test(rel)) walk(p); return; }
      if (!/\.html$/.test(d.name) || SKIP.test(rel)) return;
      var s = fs.readFileSync(p, 'utf8');
      if (/http-equiv="refresh"/i.test(s) && s.length < 3000) return; // redirect stubs
      var t = applyFooter(s);
      if (t !== s) { fs.writeFileSync(p, t, 'utf8'); n++; }
    });
  })(ROOT);
  console.log('New footer on', n, 'pages');
}
