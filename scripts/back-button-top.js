/* ──────────────────────────────────────────────────────────────
   Back button above "Share This Page"
   Moves a page's Back button out of the footer to just above the
   "Share This Page" bar, so it comes straight after the page's own
   buttons and before Share, Related reading and Follow.

   node scripts/back-button-top.js        updates every page
   require('./back-button-top').moveBackUp(html) -> html (unchanged if
   the page has no share bar, no footer Back button, or is already done)
   ────────────────────────────────────────────────────────────── */
function moveBackUp(html) {
  if (html.indexOf('class="back-top"') !== -1) return html;
  var share = html.search(/<div class="gsb-share-container"/);
  if (share === -1) return html;
  // the Back button (link or button) after the share bar, i.e. in the footer
  var re = /<(a|button)\b[^>]*class="(?:[^"]*\s)?(?:btn-back|hn-back|sh-back|back-button)(?:\s[^"]*)?"[^>]*>[\s\S]*?<\/\1>/g;
  re.lastIndex = share;
  var m = re.exec(html);
  if (!m) return html;
  var el = m[0];
  // remove it, with the whitespace/newline in front of it
  var start = m.index;
  while (start > 0 && /[ \t]/.test(html[start - 1])) start--;
  if (html[start - 1] === '\n') start--;
  if (html[start - 1] === '\r') start--;
  var out = html.slice(0, start) + html.slice(m.index + el.length);
  // insert before the share bar (and its "SOCIAL SHARE BAR" comment, if right above it)
  var at = out.search(/<div class="gsb-share-container"/);
  var before = out.slice(0, at);
  var cm = before.match(/<!-- ── SOCIAL SHARE BAR ── -->\s*$/);
  if (cm) at -= cm[0].length;
  while (at > 0 && /[ \t]/.test(out[at - 1])) at--;
  var block = '<div class="back-top" style="display:flex;justify-content:center;margin:22px auto 6px;padding:0 12px">' +
    el + '</div>\n';
  return out.slice(0, at) + block + out.slice(at);
}

if (typeof module === 'object' && module.exports) module.exports = { moveBackUp: moveBackUp };

if (typeof require === 'function' && typeof module === 'object' && require.main === module) {
  var fs = require('fs'), path = require('path');
  var ROOT = path.join(__dirname, '..'), n = 0;
  (function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach(function (d) {
      if (d.name[0] === '.' || d.name === 'node_modules') return;
      var p = path.join(dir, d.name);
      if (d.isDirectory()) return walk(p);
      if (!/\.html$/.test(d.name)) return;
      var s = fs.readFileSync(p, 'utf8'), t = moveBackUp(s);
      if (t !== s) { fs.writeFileSync(p, t, 'utf8'); n++; }
    });
  })(ROOT);
  console.log('Moved the Back button above Share on', n, 'pages');
}
