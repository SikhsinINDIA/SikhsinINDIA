/* One-off, READ-ONLY: lists Jan 2027 Calendar events and all saved Mass Mailer
   templates (mass_mailer_templates) so we can see which events have a format. */
const admin = require('firebase-admin');
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)) });
const db = admin.firestore();
(async () => {
  const from = new Date(Date.UTC(2026, 11, 31, 18, 30)), to = new Date(Date.UTC(2027, 0, 31, 18, 30));
  const cal = await db.collection('Calendar').where('Date', '>=', from).where('Date', '<', to).get();
  console.log(`=== CALENDAR Jan 2027: ${cal.size} events ===`);
  cal.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.Date.toMillis() - b.Date.toMillis()).forEach(e => {
    const { Date: dt, ...rest } = e;
    console.log(JSON.stringify({ date: dt.toDate().toISOString(), ...rest }));
  });
  const t = await db.collection('mass_mailer_templates').get();
  console.log(`=== TEMPLATES: ${t.size} ===`);
  t.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.template_number ?? 1e9) - (b.template_number ?? 1e9)).forEach(x => {
    console.log(JSON.stringify({ id: x.id, template_number: x.template_number ?? null, name: x.name, subject: x.subject,
      bodyLen: (x.bodyHtml || '').length, attachments: (x.attachments || []).length, keys: Object.keys(x).join(',') }));
  });
  // Dump one full template that looks like an event greeting, as a style reference
  const ref = t.docs.find(d => d.data().template_number != null);
  if (ref) { console.log('=== SAMPLE TEMPLATE BODY (' + ref.data().name + ') ==='); console.log(ref.data().bodyHtml); }
})().catch(e => { console.error(e); process.exit(1); });
