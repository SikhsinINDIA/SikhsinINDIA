/* One-off: Baisakhi -> Vaisakhi (and बैसाखी -> वैसाखी, ਵਿਸਾਖੀ -> ਵੈਸਾਖੀ) in Firestore text.
   MODE=dry lists matches only; MODE=apply writes. Member records are never touched or printed.
   File names / URLs (e.g. ...-Baisakhi-E1.html, /baisakhi/ image paths) are left as they are. */
const admin = require('firebase-admin');
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)) });
const db = admin.firestore();
const MODE = process.env.MODE || 'dry';
const ONLY = 'mass_mailer_templates';
const SKIP = new Set(['sikhdatabaseindia']);            // member records
const PAT = /(?<![\/\-_.A-Za-z0-9|#`$])(Baisakhi|BAISAKHI|baisakhi)(?![A-Za-z0-9_|])(?!-[A-Za-z0-9])(?!\.(?:html|jpg|jpeg|png|webp)\b)/g;
const R = { Baisakhi: 'Vaisakhi', BAISAKHI: 'VAISAKHI', baisakhi: 'vaisakhi' };
const fix = (s) => s.replace(PAT, (m) => R[m]).split('बैसाखी').join('वैसाखी').split('ਵਿਸਾਖੀ').join('ਵੈਸਾਖੀ');
function walk(v, path, hits) {
  if (typeof v === 'string') { const n = fix(v); if (n !== v) { hits.push(path); return n; } return v; }
  if (Array.isArray(v)) return v.map((x, i) => walk(x, `${path}[${i}]`, hits));
  if (v && typeof v === 'object' && !(v instanceof admin.firestore.Timestamp) && !(v instanceof admin.firestore.DocumentReference) && !(v instanceof admin.firestore.GeoPoint)) {
    const o = {}; for (const k of Object.keys(v)) o[k] = walk(v[k], path ? `${path}.${k}` : k, hits); return o;
  }
  return v;
}
(async () => {
  const cols = await db.listCollections();
  let docs = 0;
  for (const c of cols) {
    if (SKIP.has(c.id)) { console.log(`skip ${c.id} (members)`); continue; }
    const snap = await c.get(); let n = 0;
    for (const d of snap.docs) {
      const hits = []; const data = d.data(); const out = walk(data, '', hits);
      if (!hits.length) continue;
      n++; docs++;
      const label = data.Description || data.name || data.subject || data.title || '';
      console.log(`${c.id}/${d.id} [${String(label).slice(0, 70)}] fields: ${hits.join(', ')}`);
      if (c.id === 'whatsapp_mailer_templates') { const meta = {}; for (const k of Object.keys(data)) if (k !== 'body') meta[k] = typeof data[k] === 'string' ? data[k].slice(0, 80) : (data[k] && data[k].toDate ? data[k].toDate().toISOString() : data[k]); console.log('  META', JSON.stringify(meta)); const b = String(data.body || ''); let i = -1; while ((i = b.search(/Baisakhi|BAISAKHI|baisakhi|बैसाखी|ਵਿਸਾਖੀ/)) >= 0 && i < b.length) { console.log('  CTX', JSON.stringify(b.slice(Math.max(0, i - 60), i + 60))); break; } }
      if (MODE === 'apply' && (c.id === ONLY || c.id === 'whatsapp_mailer_templates')) { const upd = {}; for (const h of hits) { const top = h.split(/[.\[]/)[0]; upd[top] = out[top]; } await d.ref.update(upd); }
    }
    console.log(`== ${c.id}: ${snap.size} docs, ${n} with old spelling`);
  }
  console.log(`${MODE.toUpperCase()} done: ${docs} documents ${MODE === 'apply' ? 'updated' : 'would change'}`);
})().catch((e) => { console.error(e); process.exit(1); });
