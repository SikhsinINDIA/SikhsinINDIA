/* ──────────────────────────────────────────────────────────────
   Update Daily Hukamnama
   Fetches today's Hukamnama (as published from Sri Harmandir Sahib,
   Amritsar) from the BaniDB API and writes the full shabad - every
   line, in Gurmukhi with an English translation - to data/hukamnama.json
   and data/hukamnama.js, so it can be displayed entirely on this site
   with no redirect to SGPC or any other site.

   Runs on a daily schedule via .github/workflows/update-hukamnama.yml
   so the homepage never needs a manual edit. If the fetch fails for
   any reason, the script exits without touching the existing files,
   so the site simply keeps showing the last successful day.
   ────────────────────────────────────────────────────────────── */
const fs = require('fs');
const path = require('path');

const API_URL = 'https://api.banidb.com/v2/hukamnamas/today';
const OUT_JSON = path.join(__dirname, '..', 'data', 'hukamnama.json');
const OUT_JS = path.join(__dirname, '..', 'data', 'hukamnama.js');

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

function pad(n) { return String(n).padStart(2, '0'); }

/* The first line is the shabad's title (raag/mehla/ghar); the next is
   often the mangalacharan (starts with ੴ). The Hukamnama proper - the
   line worth showing as a preview - is the first verse after those. */
function pickPreviewVerse(verses) {
  for (let i = 1; i < verses.length; i++) {
    const gurmukhi = verses[i].verse.unicode || '';
    if (gurmukhi.indexOf('ੴ') === -1) return verses[i];
  }
  return verses[1] || verses[0];
}

async function fetchRecord(url) {
  const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
  if (!res.ok) throw new Error('BaniDB request failed: HTTP ' + res.status);
  return toRecord(await res.json());
}

async function main() {
  const out = await fetchRecord(API_URL);

  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + '\n', 'utf8');
  fs.writeFileSync(OUT_JS,
    '/* Auto-generated daily by .github/workflows/update-hukamnama.yml. Do not edit by hand. */\n' +
    'window.HUKAMNAMA = ' + JSON.stringify(out, null, 2) + ';\n',
    'utf8');

  console.log('Wrote', OUT_JSON, 'and', OUT_JS, 'for', out.date);
  writeHomepage(out);
  // Permanent page for the day, the archive, and hukamnama.html itself.
  const r = require('./hukamnama-pages.js').publish(out);
  console.log('Hukamnama pages:', r.days, 'days,', r.written, 'files written');
}

/* --backfill N: save the N days before today as archive pages (BaniDB keeps
   past Hukamnamas by date). Leaves today's data files as they are. */
async function backfill(days) {
  const pages = require('./hukamnama-pages.js');
  const today = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()));
  for (let i = days; i >= 1; i--) {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() - i);
    const url = `https://api.banidb.com/v2/hukamnamas/${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
    try {
      const rec = await fetchRecord(url);
      const { updated, ...keep } = rec;
      fs.mkdirSync(path.join(__dirname, '..', 'data', 'hukamnama-archive'), { recursive: true });
      fs.writeFileSync(path.join(__dirname, '..', 'data', 'hukamnama-archive', rec.date + '.json'),
        JSON.stringify(keep, null, 1) + '\n', 'utf8');
      console.log('saved', rec.date);
    } catch (e) {
      console.log('skipped', url, '-', e.message);
    }
  }
  const r = pages.build();
  console.log('Hukamnama pages:', r.days, 'days,', r.written, 'files written');
}

function toRecord(data) {
  const shabad = data.shabads && data.shabads[0];
  if (!shabad || !shabad.verses || !shabad.verses.length) {
    throw new Error('Unexpected BaniDB response shape (no shabad/verses)');
  }

  const info = shabad.shabadInfo;
  const g = data.date && data.date.gregorian;
  if (!g) throw new Error('Unexpected BaniDB response shape (no date)');

  const dateIso = g.year + '-' + pad(g.month) + '-' + pad(g.date);
  const dateDisplay = g.date + ' ' + MONTH_NAMES[g.month - 1] + ' ' + g.year;

  const titleVerse = shabad.verses[0];
  const previewVerse = pickPreviewVerse(shabad.verses);

  /* The full shabad, line by line, so the site can show the complete
     Hukamnama itself rather than sending readers to another site. */
  const verses = shabad.verses.map(function (v) {
    return {
      gurmukhi: v.verse.unicode || '',
      translation: (v.translation && v.translation.en &&
        (v.translation.en.bdb || v.translation.en.ssk)) || ''
    };
  });

  const out = {
    date: dateIso,
    dateDisplay: dateDisplay,
    ang: info.pageNo,
    raagGurmukhi: (info.raag && info.raag.unicode) || '',
    raagEnglish: (info.raag && info.raag.english) || '',
    writerEnglish: (info.writer && info.writer.english) || '',
    titleGurmukhi: (titleVerse && titleVerse.verse.unicode) || '',
    titleEnglish: (titleVerse && titleVerse.translation && titleVerse.translation.en &&
      (titleVerse.translation.en.bdb || titleVerse.translation.en.ssk)) || '',
    verseGurmukhi: (previewVerse && previewVerse.verse.unicode) || '',
    verseTranslation: (previewVerse && previewVerse.translation && previewVerse.translation.en &&
      (previewVerse.translation.en.bdb || previewVerse.translation.en.ssk)) || '',
    verses: verses,
    updated: new Date().toISOString()
  };
  return out;
}

/* Writes the day's Hukamnama card straight into index.html, so the Gurbani
   (the homepage's largest element) is in the HTML itself and shows without
   waiting for js/hukamnama.js. The markup comes from that same file, so the
   two always match; the script then only wires up the audio player. */
const INDEX = path.join(__dirname, '..', 'index.html');
const MOUNT_RE = /(<div id="todayHukamnama">)(?:<!-- hukamnama:start -->[\s\S]*?<!-- hukamnama:end -->)?(<\/div>)/;

function writeHomepage(out) {
  let html = fs.readFileSync(INDEX, 'utf8');
  // Homepage layout with the "Daily Sikh Inspiration" band: the Hukamnama card
  // there carries a short preview (Ang, opening line, translation).
  const DSI_RE = /<!-- dsi-hukamnama:start -->[\s\S]*?<!-- dsi-hukamnama:end -->/;
  if (DSI_RE.test(html)) {
    const { hukamnamaHtml } = require('../js/daily-inspiration.js');
    const next = html.replace(DSI_RE, () => '<!-- dsi-hukamnama:start -->' + hukamnamaHtml(out) + '<!-- dsi-hukamnama:end -->');
    if (next !== html) fs.writeFileSync(INDEX, next, 'utf8');
    console.log('Wrote the Hukamnama preview into', INDEX);
    return;
  }
  const { cardHtml, TODAY } = require('../js/hukamnama.js');
  if (!MOUNT_RE.test(html)) throw new Error('index.html: <div id="todayHukamnama"> not found');
  const next = html.replace(MOUNT_RE, (m, open, close) =>
    open + '<!-- hukamnama:start -->' + cardHtml(out, TODAY) + '<!-- hukamnama:end -->' + close);
  if (next !== html) fs.writeFileSync(INDEX, next, 'utf8');
  console.log('Wrote the Hukamnama card into', INDEX);
}

// --homepage-only: rebuild the homepage card from the saved data (no API call).
// --backfill N:   save archive pages for the N days before today.
const bf = process.argv.indexOf('--backfill');
const run = process.argv.includes('--homepage-only')
  ? async () => writeHomepage(JSON.parse(fs.readFileSync(OUT_JSON, 'utf8')))
  : bf > -1 ? () => backfill(parseInt(process.argv[bf + 1], 10) || 30)
  : main;

run().catch(function (err) {
  console.error('update-hukamnama failed:', err.message);
  process.exit(1);
});
