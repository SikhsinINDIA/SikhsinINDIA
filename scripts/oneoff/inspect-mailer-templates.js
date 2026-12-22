/* One-off, READ-ONLY: prints the bodies of selected Mass Mailer templates. */
const admin = require('firebase-admin');
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)) });
const db = admin.firestore();
const fs = require('fs');
(async () => {
  fs.mkdirSync('out', { recursive: true });
  for (const n of [1, 8, 16, 34, 35, 38, 52, 73, 95]) {
    const s = await db.collection('mass_mailer_templates').where('template_number', '==', n).get();
    s.docs.forEach(d => fs.writeFileSync(`out/t${n}.json`, JSON.stringify({ id: d.id, ...d.data() }, null, 1)));
  }
  const ev = await db.collection('Calendar').limit(1).get();
  ev.docs.forEach(d => fs.writeFileSync('out/calendar-sample.json', JSON.stringify({ id: d.id, ...d.data() }, null, 1)));
})().catch(e => { console.error(e); process.exit(1); });
