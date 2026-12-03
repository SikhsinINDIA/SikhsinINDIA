/* Builds data/sggs-words.json: for every English-letters word in Sri Guru
   Granth Sahib Ji's transliteration (normalised the same way as the Gurbani
   search on 03-nitnem/03-08-sri-guru-granth-sahib.html), the Gurmukhi
   spellings it stands for, most common first.

     { "ja": [["ਜਾ", 1180], ["ਝਾ", 3]], "tu": [["ਤੂ", 1690], ["ਤੁ", 41]], ... }

   The search uses it to turn "ja tu" into ਜਾ ਤੂ and run BaniDB's exact
   Gurmukhi full-word search. Gurbani doesn't change, so this only needs
   re-running if normWord() below (or on the page) changes.
   Run by .github/workflows/build-sggs-words.yml. */
'use strict';
const fs = require('fs');
const path = require('path');

const API = 'https://api.banidb.com/v2';
const ANGS = 1430;
const MAX_FORMS = 4;
const OUT = path.join(__dirname, '..', 'data', 'sggs-words.json');

// Keep identical to normWord() in 03-nitnem/03-08-sri-guru-granth-sahib.html.
function normWord(w) {
  return w.toLowerCase().replace(/\(n\)/g, 'n').replace(/[^a-z]/g, '')
    .replace(/w/g, 'v').replace(/y/g, 'i').replace(/z/g, 'j').replace(/q/g, 'k')
    .replace(/([^aeiou])h/g, '$1')
    .replace(/ee|ii/g, 'i').replace(/oo|uu/g, 'u')
    .replace(/(.)\1+/g, '$1')
    .replace(/ai|ei|ae/g, 'e').replace(/au|ou/g, 'o')
    .replace(/(.)\1+/g, '$1');
}
const trTokens = (s) => (s || '').split(/\s+/).filter((t) => /[a-z]/i.test(t));
const gmTokens = (s) => (s || '').split(/\s+/)
  .filter((t) => /[ਁ-ੴ]/.test(t) && !/^[।॥੦-੯]+$/.test(t));

async function getAng(n) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(`${API}/angs/${n}/G`);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (err) {
      if (attempt === 4) throw new Error(`Ang ${n}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

(async () => {
  const counts = {};   // word -> { gurmukhi: n }
  let lines = 0, skipped = 0;
  const queue = Array.from({ length: ANGS }, (_, i) => i + 1);
  async function worker() {
    while (queue.length) {
      const n = queue.shift();
      const data = await getAng(n);
      for (const v of data.page || []) {
        const tw = trTokens(v.transliteration && v.transliteration.english);
        const gw = gmTokens(v.verse && v.verse.unicode);
        if (tw.length !== gw.length) { skipped++; continue; }
        lines++;
        tw.forEach((t, i) => {
          // A nasal "(n)" (too(n), a(n)dhar) may be typed with or without
          // the n, so such words are listed under both spellings.
          const keys = new Set([normWord(t), normWord(t.replace(/\(n\)/g, ''))]);
          keys.forEach((k) => {
            if (!k) return;
            const m = counts[k] || (counts[k] = {});
            m[gw[i]] = (m[gw[i]] || 0) + 1;
          });
        });
      }
      if (n % 100 === 0) console.log(`Ang ${n} done`);
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));

  if (lines < 40000) throw new Error(`Only ${lines} lines read - not writing a partial word list`);
  const out = {};
  Object.keys(counts).sort().forEach((k) => {
    out[k] = Object.entries(counts[k]).sort((a, b) => b[1] - a[1]).slice(0, MAX_FORMS);
  });
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log(`${lines} lines used, ${skipped} skipped (word counts differ), ${Object.keys(out).length} words, ` +
    `${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
})().catch((err) => { console.error(err); process.exit(1); });
