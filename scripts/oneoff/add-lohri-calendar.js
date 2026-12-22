/* One-off: adds Lohri (13 Jan 2027) to the Calendar, linked to Mass Mailer
   template #106. Does nothing if a Lohri entry already exists that month. */
const admin = require('firebase-admin');
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)) });
const db = admin.firestore();
(async () => {
  const from = new Date(Date.UTC(2026, 11, 31, 18, 30)), to = new Date(Date.UTC(2027, 0, 31, 18, 30));
  const snap = await db.collection('Calendar').where('Date', '>=', from).where('Date', '<', to).get();
  if (snap.docs.some(d => /lohri/i.test(d.data().Description || ''))) { console.log('Lohri already in Calendar - nothing written.'); return; }
  const tpl = await db.collection('mass_mailer_templates').where('template_number', '==', 106).get();
  if (tpl.empty) throw new Error('Template #106 not found');
  const ref = await db.collection('Calendar').add({
    Category: 'Festival', Description: 'Lohri',
    Date: admin.firestore.Timestamp.fromDate(new Date('2027-01-13T13:27:00Z')), // 13 Jan, 6:57 PM IST, like the other Jan entries
    TemplateNumber: 106, WhatsAppTemplateName: null
  });
  console.log('ADDED Calendar id=' + ref.id);
  const after = await db.collection('Calendar').where('Date', '>=', from).where('Date', '<', to).get();
  after.docs.map(d => d.data()).sort((a, b) => a.Date.toMillis() - b.Date.toMillis())
    .forEach(e => console.log('JAN: ' + e.Date.toDate().toISOString().slice(0, 10) + ' | ' + e.Category + ' | ' + e.Description + ' | #' + e.TemplateNumber));
})().catch(e => { console.error(e); process.exit(1); });
