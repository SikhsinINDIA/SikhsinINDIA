/* One-off: adds the Lohri Mass Mailer template (#106). Refuses to run if a
   template with that number or name already exists, so a re-run never duplicates. */
const admin = require('firebase-admin');
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)) });
const db = admin.firestore();
const tpl = require('./lohri-template.json');
(async () => {
  const col = db.collection('mass_mailer_templates');
  const byNum = await col.where('template_number', '==', tpl.template_number).get();
  const byName = await col.where('name', '==', tpl.name).get();
  if (!byNum.empty || !byName.empty) { console.log('Already exists - nothing written.'); return; }
  const ref = await col.add({ ...tpl, created_at: admin.firestore.FieldValue.serverTimestamp(), updated_at: admin.firestore.FieldValue.serverTimestamp() });
  console.log('CREATED template #' + tpl.template_number + ' id=' + ref.id);
})().catch(e => { console.error(e); process.exit(1); });
