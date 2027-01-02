/* Member accounts for Sehaj Path and Sukhmani Sahib (self paced).

   Passwords live only in Firebase Authentication. This module looks a member
   up by login name, email or mobile number, has Firebase check the password,
   and hands the browser a sign-in token. Firestore keeps the listening
   progress (sehaj_path, sukhmani_sahib) and the login names
   (path_login_names/<name>, readable by the Worker and admins only).

   Public actions: path_signup, path_login, path_forgot.
   Signed-in member: path_open, path_login_name.
   Server or admin:  path_migrate (moves old plain-text passwords out).     */

const PATHS = {
  sehaj: { collection: "sehaj_path", firstVideo: "PlRXmCN9xUM", page: "03-nitnem/03-04-Sehaj-Path/Sehaj-Path.html", title: "Sehaj Path" },
  sukhmani: { collection: "sukhmani_sahib", firstVideo: "-OI4X__krvU", page: "03-nitnem/03-05-Sukhmani-Sahib/sukhmani-sahib.html", title: "Sukhmani Sahib" }
};
const NAMES = "path_login_names";
const SITE = "https://sikhsinindia.com/";
const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
const NAME_RE = /^[a-z][a-z0-9._-]{3,19}$/;
const RESERVED = ["admin", "administrator", "support", "sikhsinindia", "sikhsinworld", "sikhsinuae", "webmaster"];
const MIN_PASSWORD = 8;
const WRONG = "The login name, email, mobile number or password is not correct. Please try again, or choose Forgot password.";

export const PATH_ACTIONS = ["path_signup", "path_login", "path_forgot", "path_open", "path_login_name"];

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const digitsOf = (v) => String(v == null ? "" : v).replace(/\D/g, "").replace(/^00/, "");
// The last nine digits are the same with or without a country code or a
// leading 0, in India and the UAE alike. The password decides the rest.
export const mobileKey = (v) => { const d = digitsOf(v); return d.length >= 7 ? d.slice(-9) : ""; };

export function makePathMembers(d) {
  const S = (v) => ({ stringValue: String(v) });
  const I = (v) => ({ integerValue: String(Math.round(v)) });

  async function find(env, collection, field, value, limit = 10) {
    const res = await fetch(`${d.fsBase()}:runQuery?key=${d.webKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await d.firestoreHeaders(env)) },
      body: JSON.stringify({ structuredQuery: { from: [{ collectionId: collection }], limit, ...(field ? { where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value } } } : {}) } })
    });
    if (!res.ok) throw new Error(`Member lookup failed (HTTP ${res.status})`);
    return (await res.json()).filter((r) => r.document)
      .map((r) => ({ ...d.fsFields(r.document.fields), id: r.document.name.split("/").pop() }));
  }

  // Writes `fields`; a name listed in `remove` is deleted. Returns false when
  // `mustBeNew` is set and the document is already there.
  async function write(env, path, fields, { remove = [], mustBeNew = false } = {}) {
    const q = new URLSearchParams({ key: d.webKey });
    if (mustBeNew) q.set("currentDocument.exists", "false");
    else for (const f of [...Object.keys(fields), ...remove]) q.append("updateMask.fieldPaths", f);
    const res = await fetch(`${d.fsBase()}/${path}?${q}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(await d.firestoreHeaders(env)) },
      body: JSON.stringify({ fields })
    });
    if (mustBeNew && res.status === 409) return false;
    if (!res.ok) throw new Error(`Member save failed (HTTP ${res.status})`);
    return true;
  }

  let access = { token: null, until: 0 };
  async function adminAuth(env, path, body) {
    if (!access.token || Date.now() > access.until) access = { token: await d.getGoogleAccessToken(env), until: Date.now() + 50 * 60 * 1000 };
    const res = await fetch(`${d.identityBase}/projects/${d.projectId}/accounts${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${access.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error((j.error && j.error.message) || `HTTP ${res.status}`), { auth: true });
    return j;
  }
  const authUser = async (env, email) => ((await adminAuth(env, ":lookup", { email: [email] })).users || [])[0] || null;
  const createUser = (env, email, password) => adminAuth(env, "", { email, password });

  // The account's uid when the password is right, otherwise null.
  async function checkPassword(email, password) {
    const res = await fetch(`${d.identityBase}/accounts:signInWithPassword?key=${d.webKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok && j.localId && j.idToken) return j.localId;
    const code = String((j.error && j.error.message) || "");
    if (code.startsWith("TOO_MANY_ATTEMPTS")) throw fail("Too many wrong passwords. Please wait a few minutes, or choose Forgot password.", 429);
    if (code.startsWith("USER_DISABLED")) throw fail("This account has been switched off. Please write to sikhsinindia@gmail.com.", 403);
    if (/INVALID|NOT_FOUND|MISSING/.test(code)) return null;
    throw new Error("Sign-in is not available just now. Please try again.");
  }

  async function signInToken(env, uid) {
    const now = Math.floor(Date.now() / 1000);
    return d.signServiceAccountJwt(env, {
      iss: env.GOOGLE_SA_EMAIL, sub: env.GOOGLE_SA_EMAIL, iat: now, exp: now + 3600, uid,
      aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit"
    });
  }

  async function limit(env, request, what, id) {
    if (!env.PATH_LIMIT) return;
    const ip = request.headers.get("CF-Connecting-IP") || "?";
    for (const key of [`${what}:ip:${ip}`, `${what}:id:${id}`]) {
      const { success } = await env.PATH_LIMIT.limit({ key });
      if (!success) throw fail("Too many tries. Please wait one minute and try again.", 429);
    }
  }

  // An old record still holding a plain-text password: give the member a
  // Firebase account with that password, then erase it from the record. An
  // existing Firebase account always keeps its own password.
  async function moveRecord(env, kind, rec) {
    const email = String(rec.email_login || "").trim().toLowerCase();
    const fields = {}; let outcome = "no_email";
    if (EMAIL_RE.test(email)) {
      const old = String(rec.password == null ? "" : rec.password);
      let user = await authUser(env, email);
      if (user) outcome = old && (await checkPassword(email, old).catch(() => null)) ? "same_account" : "needs_reset";
      else {
        const usable = old.length >= 6;
        user = await createUser(env, email, usable ? old : crypto.randomUUID() + "aA1");
        outcome = usable ? "moved" : "needs_reset";
      }
      fields.uid = S(user.localId);
      fields.email_login = S(email);
    }
    const key = mobileKey(rec.mobile);
    if (key) fields.mobile_key = S(key);
    if (kind === "sukhmani" && rec.last_video_id === PATHS.sehaj.firstVideo) fields.last_video_id = S(PATHS.sukhmani.firstVideo);
    await write(env, `${PATHS[kind].collection}/${encodeURIComponent(rec.id)}`, fields, { remove: ["password"] });
    return outcome;
  }

  async function records(env, field, value) {
    const out = [];
    for (const kind of Object.keys(PATHS)) for (const r of await find(env, PATHS[kind].collection, field, value)) out.push({ kind, ...r });
    return out;
  }
  async function moveIfOld(env, recs) {
    for (const r of recs) if (r.password != null) await moveRecord(env, r.kind, r);
  }

  // Emails of the accounts a login name, email or mobile number may mean.
  async function emailsFor(env, identifier) {
    const id = String(identifier || "").trim().toLowerCase();
    if (!id || id.length > 120) throw fail("Please enter your login name, email or mobile number.");
    if (id.includes("@")) {
      if (!EMAIL_RE.test(id)) throw fail("Please check the email address.");
      await moveIfOld(env, await records(env, "email_login", S(id)));
      return [id];
    }
    if (/^[+\d\s().-]+$/.test(id)) {
      const key = mobileKey(id);
      if (!key) throw fail("Please check the mobile number.");
      let recs = await records(env, "mobile_key", S(key));
      if (!recs.length) {
        const n = digitsOf(id);
        recs = [...await records(env, "mobile", S(n)), ...(n.length < 16 ? await records(env, "mobile", I(Number(n))) : [])];
      }
      await moveIfOld(env, recs);
      return [...new Set(recs.map((r) => String(r.email_login || "").trim().toLowerCase()).filter((e) => EMAIL_RE.test(e)))].slice(0, 5);
    }
    if (!NAME_RE.test(id)) return [];
    const n = await d.fsDoc(env, `${NAMES}/${id}`);
    return n && n.email ? [n.email] : [];
  }

  // The member's progress record for one Path, made on the first visit.
  async function open(env, kind, { uid, email, mobile, loginName }) {
    const P = PATHS[kind];
    let mine = await find(env, P.collection, "uid", S(uid));
    if (!mine.length && email) {
      const byEmail = await find(env, P.collection, "email_login", S(email));
      await moveIfOld(env, byEmail.map((r) => ({ kind, ...r })));
      mine = byEmail;
      if (mine.length) await write(env, `${P.collection}/${encodeURIComponent(mine[0].id)}`, { uid: S(uid) });
    }
    mine.sort((a, b) => (+b.last_updated || 0) - (+a.last_updated || 0));
    let rec = mine[0];
    const other = (!rec || !rec.login_name) ? (await find(env, PATHS[kind === "sehaj" ? "sukhmani" : "sehaj"].collection, "uid", S(uid)))[0] : null;
    const name = loginName || (rec && rec.login_name) || (other && other.login_name) || "";
    if (!rec) {
      const phone = mobile || (other && other.mobile ? String(other.mobile) : "");
      const fields = {
        date_time: S(new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ")),
        uid: S(uid), email_login: S(email || ""), last_track: I(1), last_time: I(0), last_video_id: S(P.firstVideo),
        last_updated: { timestampValue: new Date().toISOString() }
      };
      if (phone) { fields.mobile = S(phone); fields.mobile_key = S(mobileKey(phone)); }
      if (name) fields.login_name = S(name);
      await write(env, `${P.collection}/${uid}`, fields, { mustBeNew: true });
      rec = { id: uid };
    } else if (name && rec.login_name !== name) {
      await write(env, `${P.collection}/${encodeURIComponent(rec.id)}`, { login_name: S(name) });
    }
    return { docId: rec.id, email: email || "", loginName: name };
  }

  const cleanName = (v) => {
    const n = String(v || "").trim().toLowerCase();
    if (!NAME_RE.test(n)) throw fail("Login name: 4 to 20 characters, starting with a letter. Use only letters, numbers, dot, dash or underscore.");
    if (RESERVED.includes(n)) throw fail("This login name is not available. Please choose another.", 409);
    return n;
  };
  const takenBy = (env, n) => d.fsDoc(env, `${NAMES}/${n}`);

  async function claimName(env, name, uid, email) {
    if (await write(env, `${NAMES}/${name}`, { uid: S(uid), email: S(email) }, { mustBeNew: true })) return;
    const t = await takenBy(env, name);
    if (!t || t.uid !== uid) throw fail("This login name is already taken. Please choose another.", 409);
  }

  async function signup(env, p, request) {
    const kind = pathOf(p);
    const email = String(p.email || "").trim().toLowerCase();
    const mobile = digitsOf(p.mobile), password = String(p.password || "");
    if (!EMAIL_RE.test(email) || email.length > 120) throw fail("Please check the email address.");
    if (mobile.length < 8 || mobile.length > 15) throw fail("Please check the mobile number and country code.");
    if (password.length < MIN_PASSWORD || password.length > 128) throw fail(`Please choose a password of at least ${MIN_PASSWORD} characters.`);
    const name = cleanName(p.loginName);
    await limit(env, request, "signup", email);
    await moveIfOld(env, await records(env, "email_login", S(email)));
    const holder = await takenBy(env, name);
    let uid;
    if (await authUser(env, email)) {
      uid = await checkPassword(email, password);
      if (!uid) throw fail("This email already has a SikhsInIndia.com account. Please log in with its password, or choose Forgot password.", 409);
      if (holder && holder.uid !== uid) throw fail("This login name is already taken. Please choose another.", 409);
      const had = (await records(env, "uid", S(uid))).find((r) => r.login_name);
      if (had) { const s = await open(env, kind, { uid, email }); return { ...s, token: await signInToken(env, uid) }; }
    } else {
      if (holder) throw fail("This login name is already taken. Please choose another.", 409);
      uid = (await createUser(env, email, password)).localId;
    }
    await claimName(env, name, uid, email);
    const s = await open(env, kind, { uid, email, mobile: "+" + mobile, loginName: name });
    return { ...s, token: await signInToken(env, uid) };
  }

  async function login(env, p, request) {
    const kind = pathOf(p), password = String(p.password || "");
    if (!password || password.length > 128) throw fail("Please enter your password.");
    await limit(env, request, "login", String(p.identifier || "").trim().toLowerCase().slice(0, 120));
    for (const email of await emailsFor(env, p.identifier)) {
      const uid = await checkPassword(email, password);
      if (uid) return { ...(await open(env, kind, { uid, email })), token: await signInToken(env, uid) };
    }
    throw fail(WRONG, 401);
  }

  // Always answers the same, so it can't be used to find out who is a member.
  async function forgot(env, p, request) {
    const kind = pathOf(p);
    await limit(env, request, "forgot", String(p.identifier || "").trim().toLowerCase().slice(0, 120));
    for (const email of (await emailsFor(env, p.identifier)).slice(0, 3)) {
      if (!(await authUser(env, email)) || !(await underDailyLimit(env, email))) continue;
      const { oobLink } = await adminAuth(env, ":sendOobCode", { requestType: "PASSWORD_RESET", email, returnOobLink: true });
      const code = new URL(oobLink).searchParams.get("oobCode");
      const names = (await records(env, "email_login", S(email))).map((r) => r.login_name).filter(Boolean);
      await sendResetEmail(env, kind, email, names[0] || "", `${SITE}03-nitnem/path-password.html#path=${kind}&code=${encodeURIComponent(code)}`);
    }
    return { ok: true };
  }

  async function underDailyLimit(env, email) {
    if (!env.WA_STATUS) return true;
    const day = new Date().toISOString().slice(0, 10), keys = [`pathpw:to:${day}:${email}`, `pathpw:day:${day}`];
    const [a, b] = await Promise.all(keys.map(async (k) => parseInt((await env.WA_STATUS.get(k)) || "0", 10) || 0));
    if (a >= 5 || b >= 100) return false;
    await env.WA_STATUS.put(keys[0], String(a + 1), { expirationTtl: 2 * 86400 });
    await env.WA_STATUS.put(keys[1], String(b + 1), { expirationTtl: 2 * 86400 });
    return true;
  }

  function sendResetEmail(env, kind, to, name, link) {
    const who = name ? `Your login name is: ${name}` : `Your login email is: ${to}`;
    const text = ["Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh!", "We received a request to set a new password for your SikhsInIndia.com Path account.", who,
      `Open this link to choose a new password:\n${link}`, "The link works once, for about one hour. The same password is used for both Sehaj Path and Sukhmani Sahib, whether you log in with your login name, email or mobile number.",
      "If you did not ask for this, please ignore this email. Your password stays the same.", "Team – SikhsInIndia.com"].join("\n\n");
    const esc = d.escapeHtml, para = (t) => `<p style="margin:0 0 16px;">${t}</p>`;
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.7;color:#222;">${[
      "Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh!", "We received a request to set a new password for your SikhsInIndia.com Path account.", `<b>${esc(who)}</b>`,
      `<a href="${esc(link)}" style="display:inline-block;background:#0d1b3e;color:#fff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:6px;">Set a new password</a>`,
      "The link works once, for about one hour. The same password is used for both Sehaj Path and Sukhmani Sahib, whether you log in with your login name, email or mobile number.",
      "If you did not ask for this, please ignore this email. Your password stays the same.", "Team – SikhsInIndia.com"].map(para).join("")}</div>`;
    return d.sendEmail(env, { to, subject: `Set a new password for ${PATHS[kind].title}`, text, html });
  }

  const pathOf = (p) => { if (!Object.hasOwn(PATHS, p.path)) throw fail("Unknown Path"); return p.path; };
  async function member(request) {
    const m = /^Bearer\s+(.+)$/i.exec(request.headers.get("Authorization") || "");
    try { const c = await d.verifyFirebaseIdToken(m[1].trim()); return { uid: c.sub, email: String(c.email || "").toLowerCase() }; }
    catch (_) { throw fail("Please log in again.", 401); }
  }

  async function setLoginName(env, p, request) {
    const me = await member(request), kind = pathOf(p), name = cleanName(p.loginName);
    await limit(env, request, "name", me.uid);
    const now = await open(env, kind, me);
    if (now.loginName) throw fail(`Your login name is already ${now.loginName}.`, 409);
    if (!me.email) throw fail("This account has no email address.");
    await claimName(env, name, me.uid, me.email);
    return open(env, kind, { ...me, loginName: name });
  }

  async function handle(env, p, request) {
    if (p.action === "path_signup") return signup(env, p, request);
    if (p.action === "path_login") return login(env, p, request);
    if (p.action === "path_forgot") return forgot(env, p, request);
    if (p.action === "path_login_name") return setLoginName(env, p, request);
    return open(env, pathOf(p), await member(request));
  }

  // Counts only: the GitHub log that shows them is public. Small batches keep
  // one call within the Worker's request limit; call until `left` is 0.
  async function migrate(env, { batch = 6 } = {}) {
    const out = { done: {}, left: 0, total: {} };
    let room = batch;
    for (const kind of Object.keys(PATHS)) {
      const all = await find(env, PATHS[kind].collection, null, null, 2000);
      out.total[kind] = all.length;
      for (const r of all.filter((x) => x.password != null || (x.email_login && !x.uid))) {
        if (room-- > 0) { const o = await moveRecord(env, kind, r); out.done[o] = (out.done[o] || 0) + 1; }
        else out.left++;
      }
    }
    return out;
  }

  return { handle, migrate };
}
