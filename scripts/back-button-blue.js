/* ──────────────────────────────────────────────────────────────
   Blue Back buttons
   Gives every Back button (.btn-back, .hn-back, .sh-back,
   .back-button) a navy background with white bold text, so it
   stands apart from the orange information buttons. Adds one small
   <style id="back-btn-blue"> block just before </head>; its rules
   use !important so they override each page's own button styles.

   Run:  node scripts/back-button-blue.js   (safe to run again)
   Used by build-gurudwaras-near-me.js and build-sikh-history-pages.js
   so regenerated pages keep the style.
   ────────────────────────────────────────────────────────────── */
var SEL = ['.btn-back', '.hn-back', '.sh-back', '.back-button'];
function all(suffix) { return SEL.map(function (s) { return s + suffix; }).join(','); }

var STYLE = '<style id="back-btn-blue">' +
  all('') + '{background:linear-gradient(135deg,#1a3a7a 0%,#0d1b3e 100%)!important;color:#fff!important;' +
  'font-weight:900!important;border:none!important;text-shadow:none!important;' +
  'box-shadow:inset 0 1px 0 rgba(255,255,255,.18),0 0 0 2px #0d1b3e,0 0 0 3.5px #4a6fb5!important}' +
  all(' svg') + '{color:#fff!important;stroke:#fff!important}' +
  all(':hover') + '{color:#fff!important;filter:brightness(1.25)!important}' +
  '</style>';

function addBlueBack(html) {
  if (html.indexOf('id="back-btn-blue"') !== -1) return html;
  if (!/class="(?:[^"]*\s)?(?:btn-back|hn-back|sh-back|back-button)(?:\s[^"]*)?"/.test(html)) return html;
  var at = html.search(/<\/head>/i);
  if (at === -1) return html;
  return html.slice(0, at) + STYLE + '\n' + html.slice(at);
}

if (typeof module === 'object' && module.exports) module.exports = { addBlueBack: addBlueBack, STYLE: STYLE };

if (typeof require === 'function' && typeof module === 'object' && require.main === module) {
  var fs = require('fs'), path = require('path');
  var ROOT = path.join(__dirname, '..'), n = 0;
  (function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach(function (d) {
      if (d.name[0] === '.' || d.name === 'node_modules') return;
      var p = path.join(dir, d.name);
      if (d.isDirectory()) return walk(p);
      if (!/\.html$/.test(d.name)) return;
      var s = fs.readFileSync(p, 'utf8'), t = addBlueBack(s);
      if (t !== s) { fs.writeFileSync(p, t, 'utf8'); n++; }
    });
  })(ROOT);
  console.log('Made the Back button blue on', n, 'pages');
}
