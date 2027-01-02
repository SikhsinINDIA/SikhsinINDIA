/*
 * Cloudflare Worker for the SikhsinIndia static site. Four jobs:
 *
 * 1. Send email via the Brevo API, falling back to Resend (see sendEmail
 *    for which goes first). Exists because none of the client-side
 *    form backends tried (EmailJS free tier, SnapitForms, FormSubmit,
 *    Formspree) can send to an arbitrary, dynamically-chosen recipient for
 *    free — this Worker is a thin authenticated proxy that can, since the
 *    Resend API key lives here server-side and is never exposed to the
 *    browser. Default action (no `action` field in the request body).
 *    Optional `attachments: [{filename, content}]` (content pre-encoded as
 *    base64 by the caller) or `[{filename, url}]` (fetched and base64-encoded
 *    here instead — used by 100-misc/01-mass-mailers, whose attachments live
 *    in Drive; a browser can't fetch() a Drive URL's bytes itself due to
 *    CORS, but a Worker isn't subject to CORS and can).
 *
 * 2. Force-reset an Akhand Path participant's Firebase Auth password
 *    (action: "reset_password"). Needed because Firebase's client SDK has
 *    no way to overwrite an EXISTING user's password without already
 *    knowing it — only the Admin SDK can, and that requires a real
 *    server with real credentials, which this Worker now is. Used when a
 *    sponsor/invitee's email already had an unrelated account on the site
 *    from before Akhand Path touched it, so the shared "123456" password
 *    the invite/approval emails promise doesn't actually apply to them.
 *
 * 3. Send a WhatsApp template message via the Meta WhatsApp Business
 *    Cloud API (action: "send_whatsapp"). Business-initiated WhatsApp
 *    messages (as opposed to a reply within 24h of the user messaging
 *    first) can only ever be a pre-approved message *template* — never
 *    free-form text — so the caller sends a template name + an ordered
 *    list of body variables, not a message string. Optional
 *    headerImageUrl fills an IMAGE header for templates that have one
 *    (public https JPEG/PNG, max 5 MB); optional headerDocument
 *    { link, filename } fills a DOCUMENT header (public https PDF). See
 *    03-nitnem/03-06-akhand-path/firebase.js's WHATSAPP_* constants for
 *    the exact template names/wording this site currently has approved.
 *
 * 4. Search YouTube for shabad kirtan (action: "youtube_search", fields
 *    q, mode: "lyrics" | "kirtaniya", optional pageToken) for
 *    03-nitnem/03-07-shabad-search.html, so the YouTube Data API key stays
 *    here instead of in the page. Public — no sign-in needed.
 *
 * 4b. Find the video a Gurdwara channel is broadcasting live right now
 *    (action: "youtube_live", field channel) for the live kirtan player on
 *    03-nitnem/03-07-shabad-search.html. Public — no sign-in needed.
 *
 * 5. Guess the Gurmukhi of a Gurbani line typed in English letters
 *    (action: "gurbani_guess", field q) for the "Words of the line" search
 *    on 03-nitnem/03-08-sri-guru-granth-sahib.html. Uses Cloudflare Workers
 *    AI through the AI binding in wrangler.toml, so no API key is needed.
 *    The page only calls it when its own spelling matching finds nothing,
 *    and checks every guess against BaniDB, so only real lines are shown.
 *    Public — no sign-in needed. Answers are cached for 30 days.
 *
 * Deploy: see cloudflare-worker's own docs / wrangler.toml comments.
 * Requires these secrets, set via `wrangler secret put <NAME>`:
 *   SENDER_API_KEY        — from Sender.net: Account settings → API access
 *                            tokens (validity "Forever"). Optional; tried
 *                            first when set (see deliverEmail).
 *   BREVO_API_KEY         — from Brevo: SMTP & API → API keys, Restricted,
 *                            "Transactional email: All". Optional; without
 *                            it all mail goes via Resend.
 *   RESEND_API_KEY        — from the Resend dashboard
 *   APP_SHARED_SECRET     — random string used ONLY by the server-side
 *                            GitHub Actions scripts in scripts/ (stored there
 *                            as the APP_SHARED_SECRET Actions secret), sent
 *                            as the X-App-Secret header. Never put it in
 *                            browser code — see AUTH below.
 *   GOOGLE_SA_EMAIL        — the service account's client_email (from its
 *                            downloaded JSON key)
 *   GOOGLE_SA_PRIVATE_KEY  — the service account's private_key (same JSON
 *                            key; keep the literal "\n" sequences as-is,
 *                            wrangler secret put handles it as one string)
 *   WHATSAPP_ACCESS_TOKEN  — a permanent (System User) access token from
 *                            Meta for Developers, for the WhatsApp Business
 *                            app that owns the sending phone number
 *   WHATSAPP_PHONE_NUMBER_ID — that WhatsApp Business phone number's
 *                            numeric Phone Number ID (not the phone number
 *                            itself), from the same app's API Setup page
 *   YOUTUBE_API_KEY        — a Google Cloud API key with the YouTube Data
 *                            API v3 enabled, used only for shabad search
 *   WHATSAPP_APP_SECRET    — the Meta app's App Secret (App settings >
 *                            Basic), used to verify delivery-status webhooks
 *   WHATSAPP_WEBHOOK_VERIFY_TOKEN — any random string, also typed into the
 *                            Meta app's WhatsApp > Configuration > Webhook
 * Optional KV binding WA_STATUS (wrangler.toml) stores per-message delivery
 * status; POST /whatsapp-webhook receives Meta's status updates and the
 * admin-only action "whatsapp_statuses" lists them. The same namespace also
 * logs every email this Worker sends or fails to send ("mail:" keys), which
 * the admin-only action "email_log" lists for the messaging dashboard.
 *
 * AUTH. Every request is one of three callers:
 *   - "server": a scripts/ job presenting X-App-Secret. Full access.
 *   - "admin": a browser sending `Authorization: Bearer <Firebase ID token>`
 *     (auth.currentUser.getIdToken()) for a VERIFIED email listed in the
 *     ADMIN_EMAILS var (wrangler.toml). Full access.
 *   - anyone else (no/invalid token, or a non-admin account — anyone can
 *     create a Firebase account on this site, so "signed in" alone proves
 *     nothing): may only notify the site admin — email to ADMIN_NOTIFY_EMAIL
 *     or WhatsApp to ADMIN_NOTIFY_WHATSAPP — which is what the public
 *     03-06-01-request-akhand-path.html form does. Everything else
 *     (send_whatsapp to anyone else, reset_password, email to anyone else,
 *     i.e. invites/approvals/mass mail) is rejected with 403.
 * email_verified is required because Firebase lets anyone register an
 * address nobody has claimed yet without proving they own it.
 *
 * The service account needs the "Firebase Authentication Admin" IAM role
 * on the sikhsinindia-67a6b Google Cloud project — nothing broader. This
 * key can reset ANY user's password in the whole Firebase project, not
 * just Akhand Path ones, so treat it as sensitive as the Firebase project
 * itself.
 */

import { makePathMembers, PATH_ACTIONS } from "./path-members.js";

const IDENTITY_TOOLKIT_BASE = "https://identitytoolkit.googleapis.com/v1";
const FIREBASE_PROJECT_ID = "sikhsinindia-67a6b";
const FIREBASE_JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

function base64urlDecode(str) {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(str.length / 4) * 4, "=");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

// Google rotates these signing keys every few hours; cache them per isolate
// for as long as Google's Cache-Control says they're valid.
let jwksCache = { keys: null, expiresAt: 0 };
async function getFirebaseSigningKeys() {
  if (jwksCache.keys && Date.now() < jwksCache.expiresAt) return jwksCache.keys;
  const res = await fetch(FIREBASE_JWKS_URL);
  if (!res.ok) throw new Error(`Could not fetch Firebase signing keys: HTTP ${res.status}`);
  const { keys } = await res.json();
  const maxAge = Number((/max-age=(\d+)/.exec(res.headers.get("Cache-Control") || "") || [])[1]) || 3600;
  jwksCache = { keys, expiresAt: Date.now() + maxAge * 1000 };
  return keys;
}

// Verifies a Firebase Auth ID token per
// https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
// and returns its claims, or throws.
async function verifyFirebaseIdToken(token) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed token");
  const header = JSON.parse(new TextDecoder().decode(base64urlDecode(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(base64urlDecode(parts[1])));
  if (header.alg !== "RS256") throw new Error("Unexpected token algorithm");

  const jwk = (await getFirebaseSigningKeys()).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("Unknown token signing key");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5", key, base64urlDecode(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  if (!valid) throw new Error("Bad token signature");

  const now = Math.floor(Date.now() / 1000);
  const skew = 60;
  if (claims.aud !== FIREBASE_PROJECT_ID) throw new Error("Token audience mismatch");
  if (claims.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) throw new Error("Token issuer mismatch");
  if (!claims.sub) throw new Error("Token has no subject");
  if (!(claims.exp > now - skew)) throw new Error("Token expired");
  if (!(claims.iat <= now + skew) || !(claims.auth_time <= now + skew)) throw new Error("Token issued in the future");
  return claims;
}

function listVar(value) {
  return String(value || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

// Length-independent-timing compare so the shared secret can't be guessed
// byte-by-byte from response times.
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Returns { role: "server" | "admin" | "public", ... } — see AUTH above.
async function identifyCaller(request, env) {
  const secret = request.headers.get("X-App-Secret");
  if (secret && env.APP_SHARED_SECRET && safeEqual(secret, env.APP_SHARED_SECRET)) return { role: "server" };

  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("Authorization") || "");
  if (!match) return { role: "public", reason: "not signed in" };
  try {
    const claims = await verifyFirebaseIdToken(match[1].trim());
    const email = String(claims.email || "").toLowerCase();
    if (!listVar(env.ADMIN_EMAILS).includes(email)) return { role: "public", reason: `${email || "this account"} is not an admin` };
    if (claims.email_verified !== true) return { role: "public", reason: `${email} has not verified its email address` };
    return { role: "admin", email };
  } catch (err) {
    return { role: "public", reason: "invalid sign-in token: " + (err.message || err) };
  }
}

function base64url(bytes) {
  let binary = "";
  const view = new Uint8Array(bytes);
  for (let i = 0; i < view.length; i++) binary += String.fromCharCode(view[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64urlFromString(str) {
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Signs a short-lived JWT with the service account's private key and
// exchanges it with Google for an OAuth access token — the standard
// "JWT bearer" flow for server-to-server auth with no interactive login.
async function getGoogleAccessToken(env) {
  const now = Math.floor(Date.now() / 1000);
  const jwt = await signServiceAccountJwt(env, {
    iss: env.GOOGLE_SA_EMAIL,
    scope: "https://www.googleapis.com/auth/identitytoolkit",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  });

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    })
  });
  const tokenJson = await tokenRes.json();
  if (!tokenRes.ok) throw new Error("Could not get Google access token: " + JSON.stringify(tokenJson));
  return tokenJson.access_token;
}

/* The Worker's own Firebase sign-in, for reading Akhand Path records the
   Firestore rules keep private (isWorker() there checks this uid). The service
   account signs a custom token, which needs no extra Google Cloud role, and
   Firebase swaps it for an ID token that lasts an hour. */
const WORKER_UID = "akhand-path-worker";
let workerSignIn = { token: null, expiresAt: 0 };
async function firestoreHeaders(env) {
  if (!workerSignIn.token || Date.now() > workerSignIn.expiresAt) {
    if (!env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_PRIVATE_KEY) throw new Error("GOOGLE_SA_EMAIL / GOOGLE_SA_PRIVATE_KEY are not set");
    const now = Math.floor(Date.now() / 1000);
    const custom = await signServiceAccountJwt(env, {
      iss: env.GOOGLE_SA_EMAIL,
      sub: env.GOOGLE_SA_EMAIL,
      aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
      iat: now,
      exp: now + 3600,
      uid: WORKER_UID
    });
    const res = await fetch(`${IDENTITY_TOOLKIT_BASE}/accounts:signInWithCustomToken?key=${FIREBASE_WEB_API_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: custom, returnSecureToken: true })
    });
    const j = await res.json();
    if (!res.ok) throw new Error(`Worker sign-in failed: ${(j.error && j.error.message) || res.status}`);
    workerSignIn = { token: j.idToken, expiresAt: Date.now() + 50 * 60 * 1000 };
  }
  return { Authorization: `Bearer ${workerSignIn.token}` };
}

async function signServiceAccountJwt(env, claimSet) {
  const header = { alg: "RS256", typ: "JWT" };
  const signingInput = `${base64urlFromString(JSON.stringify(header))}.${base64urlFromString(JSON.stringify(claimSet))}`;

  const pemContents = env.GOOGLE_SA_PRIVATE_KEY
    .replace(/\\n/g, "\n")
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s/g, "");
  const binaryDer = Uint8Array.from(atob(pemContents), (c) => c.charCodeAt(0));

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    binaryDer.buffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );

  return `${signingInput}.${base64url(signature)}`;
}

async function resetFirebasePassword(env, email, newPassword) {
  const accessToken = await getGoogleAccessToken(env);

  const lookupRes = await fetch(`${IDENTITY_TOOLKIT_BASE}/accounts:lookup`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email: [email] })
  });
  const lookupJson = await lookupRes.json();
  if (!lookupRes.ok) throw new Error("Account lookup failed: " + JSON.stringify(lookupJson));
  const user = lookupJson.users && lookupJson.users[0];
  if (!user) throw new Error(`No account exists for ${email}`);

  const updateRes = await fetch(`${IDENTITY_TOOLKIT_BASE}/accounts:update`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ localId: user.localId, password: newPassword })
  });
  const updateJson = await updateRes.json();
  if (!updateRes.ok) throw new Error("Password update failed: " + JSON.stringify(updateJson));
  return { email, localId: user.localId };
}

// Meta requires E.164 (leading "+", country code, no spaces/dashes/parens).
// Sponsors/invitees have typed numbers in all sorts of local formats, so
// this is a best-effort cleanup, not real validation — a malformed number
// just gets rejected by the WhatsApp API itself with a clear error.
function normalizePhone(raw) {
  const digits = String(raw || "").replace(/[^0-9+]/g, "");
  if (!digits) return digits;
  return digits.startsWith("+") ? digits : "+" + digits;
}

async function sendWhatsAppTemplate(env, { to, templateName, languageCode, params, headerImageUrl, headerDocument, marketing }) {
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) {
    throw new Error("WhatsApp is not configured yet (missing WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID secrets).");
  }

  const template = {
    name: templateName,
    language: { code: languageCode || "en_US" }
  };
  const components = [];
  if (headerImageUrl) {
    if (!/^https:\/\//i.test(headerImageUrl)) throw new Error("headerImageUrl must be a public https:// link.");
    components.push({ type: "header", parameters: [{ type: "image", image: { link: headerImageUrl } }] });
  } else if (headerDocument && headerDocument.link) {
    // For templates created with a Document header: Meta downloads the PDF
    // from this public link at send time and shows it under filename.
    if (!/^https:\/\//i.test(headerDocument.link)) throw new Error("headerDocument.link must be a public https:// link.");
    const document = { link: headerDocument.link };
    if (headerDocument.filename) document.filename = String(headerDocument.filename).slice(0, 240);
    components.push({ type: "header", parameters: [{ type: "document", document }] });
  }
  if (Array.isArray(params) && params.length) {
    components.push({
      type: "body",
      parameters: params.map((p) => ({ type: "text", text: String(p == null ? "" : p) }))
    });
  }
  if (components.length) template.components = components;

  const body = JSON.stringify({
    messaging_product: "whatsapp",
    to: normalizePhone(to),
    type: "template",
    template
  });
  const post = (path, version) => fetch(`https://graph.facebook.com/${version}/${env.WHATSAPP_PHONE_NUMBER_ID}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, "Content-Type": "application/json" },
    body
  });

  // Marketing templates sent through the normal /messages endpoint were
  // accepted but never delivered (1 Nov 2026: nov_events and
  // sikhsinindia_introduction stuck at "accepted"; Utility templates
  // arrived). Callers sending a Marketing template pass marketing: true to
  // use Meta's Marketing Messages API (/marketing_messages, needs the one-time
  // opt-in in WhatsApp Manager) instead. If it refuses - not opted in yet,
  // or the template isn't Marketing - nothing was sent, so the same message
  // goes through /messages as before.
  let res = null, marketingErr = "";
  if (marketing) {
    res = await post("marketing_messages", "v23.0");
    if (!res.ok) { marketingErr = await res.text(); res = null; }
  }
  if (!res) res = await post("messages", "v21.0");
  const resBody = await res.text();
  if (!res.ok) throw new Error("WhatsApp API error: " + resBody + (marketingErr ? " | Marketing Messages API: " + marketingErr : ""));
  await recordWhatsAppSend(env, { to, templateName }, resBody);
  return resBody;
}

/* ---------------- WHATSAPP DELIVERY TRACKING ----------------
   Meta's send API only says a message was *accepted*; whether it reached
   the phone arrives later as a webhook status (sent / delivered / read /
   failed + reason). Each sent message is kept in the WA_STATUS KV
   namespace as an empty value whose metadata holds the status, so one
   list() call returns everything the broadcast page's Delivery Report
   needs without a read per key. Optional: if WA_STATUS isn't bound,
   sending works exactly as before, just untracked. */
const WA_STATUS_TTL_SECONDS = 45 * 24 * 3600;
const WA_STATUS_RANK = { accepted: 0, sent: 1, delivered: 2, read: 3, failed: 4 };

async function recordWhatsAppSend(env, { to, templateName }, resBody) {
  if (!env.WA_STATUS) return;
  try {
    const id = JSON.parse(resBody).messages[0].id;
    await env.WA_STATUS.put(`msg:${id}`, "", {
      expirationTtl: WA_STATUS_TTL_SECONDS,
      metadata: { to: normalizePhone(to), t: templateName, at: Date.now(), s: "accepted" }
    });
  } catch (_) { /* tracking must never fail a send */ }
}

function hexFromBuffer(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Meta signs every webhook POST with the app secret (X-Hub-Signature-256),
// which is what stops anyone else from posting fake statuses here.
async function isValidMetaSignature(env, rawBody, header) {
  if (!env.WHATSAPP_APP_SECRET || !header || !header.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.WHATSAPP_APP_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hexFromBuffer(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const given = header.slice("sha256=".length).toLowerCase();
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

async function handleWhatsAppWebhook(request, env) {
  const url = new URL(request.url);
  // One-time subscription check from Meta's app dashboard.
  if (request.method === "GET") {
    const ok = url.searchParams.get("hub.mode") === "subscribe"
      && env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
      && url.searchParams.get("hub.verify_token") === env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    return ok ? new Response(url.searchParams.get("hub.challenge") || "", { status: 200 }) : new Response("Forbidden", { status: 403 });
  }
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const rawBody = await request.text();
  if (!(await isValidMetaSignature(env, rawBody, request.headers.get("X-Hub-Signature-256")))) {
    return new Response("Invalid signature", { status: 401 });
  }
  if (!env.WA_STATUS) return new Response("OK", { status: 200 });

  let body;
  try { body = JSON.parse(rawBody); } catch (_) { return new Response("OK", { status: 200 }); }
  const statuses = [];
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      for (const st of (change.value && change.value.statuses) || []) statuses.push(st);
    }
  }
  for (const st of statuses) {
    if (!st.id || !(st.status in WA_STATUS_RANK)) continue;
    // "sent" (reached WhatsApp's servers) is skipped to save a KV write per
    // message (free tier: 1,000 writes a day); "delivered", "read" and
    // "failed" still update the Delivery Report.
    if (st.status === "sent") continue;
    const key = `msg:${st.id}`;
    const existing = await env.WA_STATUS.getWithMetadata(key);
    const meta = (existing && existing.metadata) || { to: normalizePhone(st.recipient_id), t: "", at: Number(st.timestamp) * 1000 || Date.now(), s: "accepted" };
    // Statuses can arrive out of order (read before delivered) — never step back.
    if (WA_STATUS_RANK[st.status] < (WA_STATUS_RANK[meta.s] || 0)) continue;
    meta.s = st.status;
    meta.u = Number(st.timestamp) * 1000 || Date.now();
    if (st.status === "failed" && Array.isArray(st.errors) && st.errors[0]) {
      const e = st.errors[0];
      const detail = (e.error_data && e.error_data.details) || e.message || e.title || "";
      meta.e = `${e.code || ""} ${e.title || ""}${detail && detail !== e.title ? " — " + detail : ""}`.trim().slice(0, 300);
    }
    await env.WA_STATUS.put(key, "", { expirationTtl: WA_STATUS_TTL_SECONDS, metadata: meta });
  }
  return new Response("OK", { status: 200 });
}

// Admin-only: every tracked message (optionally one template's, sent
// after `since` ms), for the broadcast page's Delivery Report.
async function listWhatsAppStatuses(env, { templateName, since }) {
  if (!env.WA_STATUS) throw new Error("Delivery tracking isn't set up yet (no WA_STATUS KV namespace bound to the Worker).");
  const rows = [];
  let cursor;
  do {
    const page = await env.WA_STATUS.list({ prefix: "msg:", cursor });
    for (const k of page.keys) {
      const m = k.metadata || {};
      if (templateName && m.t !== templateName) continue;
      if (since && (m.at || 0) < since) continue;
      rows.push({ id: k.name.slice(4), ...m });
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor && rows.length < 20000);
  return rows;
}

// Turns a Uint8Array into a base64 string without blowing the call stack on
// large files (String.fromCharCode(...bytes) spreads the whole array as
// arguments, which throws for anything more than ~100KB in most engines).
function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

// Resend's `attachments` field wants { filename, content: <base64, no data-URI
// prefix> } per file. The mass mailer (and anything else attaching a file
// already sitting in Drive rather than freshly picked in the browser) sends
// { filename, url } instead — fetched and base64-encoded here, server-side,
// specifically because a browser's own fetch() would be blocked by Drive's
// CORS policy for reading the response body (an <img src="drive .../thumbnail">
// tag or a plain top-level download link both work from a browser; the same
// URL read via fetch() typically doesn't, since that requires the server to
// send permissive CORS headers, which Drive doesn't). A Worker isn't a
// browser and isn't subject to CORS, so it can just fetch it directly.
async function resolveAttachment(att) {
  if (att.content) return { filename: att.filename, content: att.content };
  if (!att.url) throw new Error(`Attachment "${att.filename || "(unnamed)"}" has neither content nor url`);
  const res = await fetch(att.url);
  if (!res.ok) throw new Error(`Could not fetch attachment "${att.filename}" from ${att.url}: HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { filename: att.filename, content: bytesToBase64(bytes) };
}

// Pictures inserted into a Mass Mailer body are Google Drive links
// (drive.google.com/thumbnail?id=..., which 302-redirects to
// lh3.googleusercontent.com). They show in a browser, but mail apps fetch
// remote images through their own proxies, and those often get nothing back
// from Drive - so the reader saw the logo (hosted on sikhsinindia.com) but
// not the picture. Each Drive image is therefore fetched here and sent INSIDE
// the email as an inline (cid:) attachment, so nothing is fetched from Drive
// when the mail is opened. An image that can't be fetched keeps its original
// link rather than failing the send.
const DRIVE_IMG_RE = /(<img\b[^>]*?\bsrc=)(["'])(https:\/\/(?:drive\.google\.com|lh3\.googleusercontent\.com|docs\.google\.com)\/[^"']+)\2/gi;
const IMAGE_EXT = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp" };

// Encoded pictures kept by this Worker instance, keyed by URL. A bulk send
// (one request per member) mails the same pictures hundreds of times;
// encoding them again for every email took more than the free plan's 10 ms
// of CPU per request, and Cloudflare stopped 954 of 986 sends on 24 Nov 2026.
const b64Cache = new Map();
async function cachedBase64(src, res) {
  const hit = b64Cache.get(src);
  if (hit && Date.now() - hit.at < 1800000) return hit.v;
  const v = bytesToBase64(new Uint8Array(await res.arrayBuffer()));
  if (b64Cache.size >= 20) b64Cache.delete(b64Cache.keys().next().value);
  b64Cache.set(src, { v, at: Date.now() });
  return v;
}

async function inlineDriveImages(html) {
  if (!html) return { html, inline: [] };
  const urls = [...new Set([...html.matchAll(DRIVE_IMG_RE)].map((m) => m[3]))];
  const cids = new Map();
  const inline = [];
  for (const [i, src] of urls.entries()) {
    try {
      const res = await fetch(src.replace(/&amp;/g, "&"), { redirect: "follow" });
      const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!res.ok || !type.startsWith("image/")) continue;
      const cid = `img${i + 1}@sikhsinindia.com`;
      inline.push({
        filename: `image-${i + 1}.${IMAGE_EXT[type] || "jpg"}`,
        content: await cachedBase64(src, res),
        content_type: type,
        content_id: cid
      });
      cids.set(src, cid);
    } catch (_) { /* leave this image as a remote link */ }
  }
  return {
    html: html.replace(DRIVE_IMG_RE, (m, pre, q, src) => (cids.has(src) ? `${pre}${q}cid:${cids.get(src)}${q}` : m)),
    inline
  };
}

// Three free providers, tried in order until one takes the mail: Sender.net
// (15,000/month, no daily cap), Brevo (300/day) and Resend (100/day). Sender
// comes first because Brevo doesn't refuse mail over its daily cap - it
// accepts it and holds it until the next day (3 Nov 2026: 831 emails, the
// third greeting arrived on 4 Nov). Mail with Drive pictures sent inline
// goes via Resend first, because only Resend supports inline (cid:) images -
// but only up to RESEND_DAILY_SOFT_LIMIT a day; after that the others send
// it with the pictures as ordinary links. A provider without its API key
// secret (SENDER_API_KEY, BREVO_API_KEY) is skipped.
/* ---------------- EMAIL LOG ----------------
   One "mail:" key per email (sent or failed), kept 45 days like the
   WhatsApp statuses, so the messaging dashboard
   (100-misc/01-mass-mailers/03-messaging-dashboard.html) can show every
   email from every page and scripts/ job, whichever provider sent it.
   Everything lives in metadata (max 1024 bytes), so subject and error are
   trimmed. Logging must never fail or delay a send beyond one KV write. */
async function recordEmail(env, { to, subject }, via, error) {
  if (!env.WA_STATUS) return;
  try {
    const at = Date.now();
    const meta = { to: String(to).slice(0, 120), sub: String(subject || "").slice(0, 150), at, via: via || "" };
    if (error) meta.err = String(error).slice(0, 300);
    await env.WA_STATUS.put(`mail:${at}-${Math.random().toString(36).slice(2, 8)}`, "", {
      expirationTtl: WA_STATUS_TTL_SECONDS,
      metadata: meta
    });
  } catch (_) { /* logging must never fail a send */ }
}

async function listEmailLog(env, { since }) {
  if (!env.WA_STATUS) throw new Error("Email logging isn't set up (no WA_STATUS KV namespace bound to the Worker).");
  const rows = [];
  let cursor;
  do {
    const page = await env.WA_STATUS.list({ prefix: "mail:", cursor });
    for (const k of page.keys) {
      const m = k.metadata || {};
      if (since && (m.at || 0) < since) continue;
      rows.push(m);
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor && rows.length < 20000);
  return rows;
}

async function sendEmail(env, mail) {
  try {
    const { body, via } = await deliverEmail(env, mail);
    await recordEmail(env, mail, via);
    return body;
  } catch (err) {
    await recordEmail(env, mail, "", err.message || err);
    throw err;
  }
}

// The site logo (sikhsinindia.png, 1244x1122) was sent with only a height
// (style="height:80px"). Mail apps and the sending services' own wrappers
// add width rules such as width:100% to images, which stretched it wide and
// flat. Every logo <img> is rewritten here with a fixed width AND height in
// the logo's own proportions (89x80), as attributes and as inline !important
// styles, so no outside rule can reshape it - in saved templates too.
const LOGO_IMG_RE = /<img\b[^>]*?\bsrc=(["'])[^"']*\/sikhsinindia\.png(?:\?[^"']*)?\1[^>]*>/gi;
function fixLogoSize(html) {
  if (!html) return html;
  return html.replace(LOGO_IMG_RE, (tag) => {
    const src = tag.match(/\bsrc=(["'])([^"']*)\1/i)[2];
    const alt = (tag.match(/\balt=(["'])([^"']*)\1/i) || [])[2] || "Sikhs In India";
    return `<img src="${src}" alt="${alt}" width="89" height="80" style="display:inline-block;width:89px !important;height:80px !important;max-width:89px !important;min-width:89px;max-height:80px !important;object-fit:contain;border:0;outline:none;text-decoration:none;">`;
  });
}

async function deliverEmail(env, { to, subject, text, html: rawHtml, attachments }) {
  const html = fixLogoSize(rawHtml);
  // Pictures are embedded only while Resend (the only provider that shows
  // them) still has room today; Sender and Brevo get the plain links.
  const inlined = (await resendSentToday(env)) < RESEND_DAILY_SOFT_LIMIT ? await inlineDriveImages(html) : { html, inline: [] };
  const files = Array.isArray(attachments) && attachments.length
    ? await Promise.all(attachments.map(resolveAttachment))
    : [];
  const mail = { to, subject, text, files };
  const resend = { name: "Resend", send: async () => {
    const sent = await sendViaResend(env, { ...mail, html: inlined.html, inline: inlined.inline });
    await countResendSend(env);
    return sent;
  } };
  const brevo = { name: "Brevo", send: () => sendViaBrevo(env, { ...mail, html }) };
  // Sender takes attachments only as links, so mail carrying file content skips it.
  const sender = { name: "Sender", send: () => sendViaSender(env, { ...mail, html }) };
  const chain = [];
  if (env.SENDER_API_KEY && !files.length) chain.push(sender);
  if (env.BREVO_API_KEY) chain.push(brevo);
  chain.push(resend);
  // Resend first only for inline pictures, and only while today's Resend
  // count is under RESEND_DAILY_SOFT_LIMIT - after that the others take them.
  if (inlined.inline.length && chain.length > 1 && (await resendSentToday(env)) < RESEND_DAILY_SOFT_LIMIT) {
    chain.unshift(chain.pop());
  }
  // Logged so `wrangler tail` shows which provider sent each mail.
  const errors = [];
  for (const p of chain) {
    try {
      const sent = await p.send();
      console.log(`email to ${to}: sent via ${p.name}`);
      return { body: sent, via: p.name };
    } catch (err) {
      console.log(`email to ${to}: ${err.message}`);
      errors.push(err.message);
    }
  }
  throw new Error(errors.join(" | "));
}

// Resend's free plan allows 100 emails a day (UTC) and emails warnings at 80%,
// so it is used for at most 75; the count lives in the WA_STATUS KV namespace
// under "resend-count:<UTC date>" (kept two days). KV is eventually
// consistent, so the count can lag by a send or two - hence the margin.
const RESEND_DAILY_SOFT_LIMIT = 75;
const resendCountKey = () => "resend-count:" + new Date().toISOString().slice(0, 10);

async function resendSentToday(env) {
  if (!env.WA_STATUS) return 0;
  return parseInt((await env.WA_STATUS.get(resendCountKey())) || "0", 10) || 0;
}

async function countResendSend(env) {
  if (!env.WA_STATUS) return;
  const key = resendCountKey();
  const n = (parseInt((await env.WA_STATUS.get(key)) || "0", 10) || 0) + 1;
  await env.WA_STATUS.put(key, String(n), { expirationTtl: 2 * 86400 });
}

const fromAddress = (env) => env.FROM_ADDRESS || "SikhsinIndia <onboarding@resend.dev>";

async function sendViaResend(env, { to, subject, text, html, files, inline }) {
  const body = { from: fromAddress(env), to: [to], subject, text, html };
  if (env.REPLY_TO) body.reply_to = env.REPLY_TO;
  if (files.length || inline.length) body.attachments = [...files, ...inline];
  const resendRes = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  const resendBody = await resendRes.text();
  if (!resendRes.ok) throw new Error("Resend API error: " + resendBody);
  return resendBody;
}

async function sendViaBrevo(env, { to, subject, text, html, files }) {
  // "SikhsinIndia <noreply@sikhsinindia.com>" -> { name, email }
  const m = fromAddress(env).match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  const body = {
    sender: m ? { name: m[1], email: m[2] } : { email: fromAddress(env) },
    to: [{ email: to }],
    subject
  };
  if (html) body.htmlContent = html;
  if (text) body.textContent = text;
  if (env.REPLY_TO) body.replyTo = { email: env.REPLY_TO };
  if (files.length) body.attachment = files.map((f) => ({ name: f.filename, content: f.content }));
  const brevoRes = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": env.BREVO_API_KEY,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify(body)
  });
  const brevoBody = await brevoRes.text();
  if (!brevoRes.ok) throw new Error("Brevo API error: " + brevoBody);
  return brevoBody;
}

// Sender.net transactional API (api.sender.net/v2/message/send). The from
// address's domain must be verified in the Sender account.
async function sendViaSender(env, { to, subject, text, html }) {
  const m = fromAddress(env).match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  const body = {
    from: m ? { name: m[1], email: m[2] } : { email: fromAddress(env), name: "SikhsinIndia" },
    to: { email: to },
    subject
  };
  if (html) body.html = html;
  if (text) body.text = text;
  if (env.REPLY_TO) body.headers = { "Reply-To": env.REPLY_TO };
  const senderRes = await fetch("https://api.sender.net/v2/message/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.SENDER_API_KEY}`,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify(body)
  });
  const senderBody = await senderRes.text();
  let ok = senderRes.ok;
  try { if (JSON.parse(senderBody).success === false) ok = false; } catch (_) { /* non-JSON: go by status */ }
  if (!ok) throw new Error("Sender API error: " + senderBody);
  return senderBody;
}

// YouTube's search.list costs 100 of the default 10,000 daily quota units,
// i.e. ~100 uncached searches a day, so identical searches are served from
// Cloudflare's edge cache for a few hours instead of hitting the API again.
const YT_SEARCH_CACHE_SECONDS = 6 * 3600;
const YT_SEARCH_SUFFIX = { lyrics: "shabad kirtan", kirtaniya: "kirtan", both: "kirtan" };

// "PT7M32S" → "7:32", "PT1H2M15S" → "1:02:15", "P1DT2H" → "26:00:00".
// Live streams report "P0D", which gives "" (no badge).
function formatIsoDuration(iso) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(iso || ""));
  if (!m) return "";
  const total = (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
  if (!total) return "";
  const h = Math.floor(total / 3600), min = Math.floor((total % 3600) / 60), s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(min)}:${pad(s)}` : `${min}:${pad(s)}`;
}

const GURBANI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

async function guessGurbani(env, { q }) {
  q = String(q || "").replace(/\s+/g, " ").trim().slice(0, 150);
  if (!q) throw Object.assign(new Error("Missing q"), { status: 400 });
  if (!env.AI) throw Object.assign(new Error("Workers AI binding (AI) is not set up"), { status: 503 });

  const cache = caches.default;
  const cacheKey = new Request("https://cache.sikhsinindia.com/gurbani_guess/" + encodeURIComponent(q.toLowerCase()));
  const hit = await cache.match(cacheKey);
  if (hit) return hit.json();

  const prompt = [
    "A user typed a line (or part of a line) from Sri Guru Granth Sahib Ji in English letters (romanized Punjabi).",
    "The spelling is informal and may contain typos or a wrong first letter (for example \"Ha\" typed for \"Ja\").",
    "Work out which Gurbani line they most likely mean and write it in Gurmukhi script (Unicode), spelt as in the Guru Granth Sahib, including lagan matras.",
    "Give up to 3 different guesses, most likely first. Only write the words the user typed (in order), not the rest of the line.",
    "Reply with JSON only, no other text: {\"lines\": [\"...\", \"...\"]}",
    "",
    "Typed: " + q
  ].join("\n");

  const out = await env.AI.run(GURBANI_MODEL, {
    messages: [{ role: "user", content: prompt }],
    max_tokens: 300,
    temperature: 0.2
  });
  const text = typeof out === "string" ? out : (out && (out.response ?? "")) || "";
  let lines = [];
  try {
    const raw = typeof text === "string" ? text : JSON.stringify(text);
    const m = raw.match(/\{[\s\S]*\}/);
    const parsed = m ? JSON.parse(m[0]) : (typeof text === "object" ? text : {});
    lines = Array.isArray(parsed.lines) ? parsed.lines : [];
  } catch (err) {
    lines = [];
  }
  lines = lines
    .map((l) => String(l).replace(/[^\u0A00-\u0A7F\s]/g, " ").replace(/\s+/g, " ").trim())
    .filter((l) => l.split(" ").length >= 2)
    .slice(0, 3);

  const result = { lines };
  await cache.put(cacheKey, new Response(JSON.stringify(result), {
    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=2592000" }
  }));
  return result;
}

async function searchYouTube(env, { q, mode, pageToken, kirtaniya }) {
  let query = String(q || "").trim().slice(0, 120);
  if (!query) throw Object.assign(new Error("Missing search text"), { status: 400 });
  // "both": shabad words plus the kirtaniya's name as an exact phrase, so
  // e.g. Harbans Singh + Thir Ghar Baiso finds his rendition specifically.
  if (mode === "both") {
    const name = String(kirtaniya || "").replace(/"/g, "").trim().slice(0, 60);
    if (!name) throw Object.assign(new Error("Missing kirtaniya name"), { status: 400 });
    query = `${query} "${name}"`;
  }
  if (!env.YOUTUBE_API_KEY) throw new Error("Shabad search is not configured yet (missing YOUTUBE_API_KEY secret).");

  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    // Only videos that are allowed to play embedded on another site, since
    // the shabad search page never sends visitors to youtube.com.
    videoEmbeddable: "true",
    videoSyndicated: "true",
    safeSearch: "strict",
    maxResults: "12",
    q: `${query} ${YT_SEARCH_SUFFIX[mode] || YT_SEARCH_SUFFIX.lyrics}`
  });
  if (pageToken) params.set("pageToken", String(pageToken).slice(0, 100));

  // The cache key must not contain the API key.
  const cacheKey = new Request(`https://yt-search.cache/?${params}`);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached.json();

  params.set("key", env.YOUTUBE_API_KEY);
  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`);
  const body = await res.json();
  if (!res.ok) throw new Error("YouTube API error: " + ((body.error && body.error.message) || res.status));

  const items = (body.items || []).filter((it) => it.id && it.id.videoId);

  // search.list has no durations; one videos.list call (1 quota unit, up to
  // 50 IDs) fills them in. A failure here just leaves durations blank.
  const durations = {};
  if (items.length) {
    const vParams = new URLSearchParams({ part: "contentDetails", id: items.map((it) => it.id.videoId).join(","), key: env.YOUTUBE_API_KEY });
    const vRes = await fetch(`https://www.googleapis.com/youtube/v3/videos?${vParams}`);
    if (vRes.ok) {
      for (const v of (await vRes.json()).items || []) durations[v.id] = formatIsoDuration(v.contentDetails && v.contentDetails.duration);
    }
  }

  const result = {
    nextPageToken: body.nextPageToken || null,
    items: items.map((it) => ({
      videoId: it.id.videoId,
      title: it.snippet.title,
      channel: it.snippet.channelTitle,
      publishedAt: it.snippet.publishedAt,
      duration: durations[it.id.videoId] || "",
      thumbnail: ((it.snippet.thumbnails || {}).medium || (it.snippet.thumbnails || {}).default || {}).url || ""
    }))
  };
  await cache.put(cacheKey, new Response(JSON.stringify(result), {
    headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${YT_SEARCH_CACHE_SECONDS}` }
  }));
  return result;
}

// Live kirtan player (03-nitnem/03-07-shabad-search.html). YouTube's
// "embed/live_stream?channel=..." shortcut stopped working (it shows "This
// video is unavailable"), so the page asks here for the video that is live
// right now and embeds it by its own ID. SGPC starts a new video for each
// broadcast and also runs a separate audio-only stream at the same time, so
// the newest uploads are checked and the video stream is preferred.
// Costs 2 YouTube quota units per lookup; answers are cached for 2 minutes.
const LIVE_CHANNELS = new Set([
  "UCYn6UEtQ771a_OWSiNBoG8w", // SGPC, Sri Amritsar (Sri Harmandir Sahib)
  "UCxWx-MPft_7mKrFtN6uOaAA"  // Gurdwara Shaheed Ganj Baba Deep Singh Ji Official
]);
const YT_LIVE_CACHE_SECONDS = 120;

async function youtubeLive(env, { channel }) {
  channel = String(channel || "");
  if (!LIVE_CHANNELS.has(channel)) throw Object.assign(new Error("Unknown channel"), { status: 400 });
  if (!env.YOUTUBE_API_KEY) throw new Error("Live kirtan is not configured yet (missing YOUTUBE_API_KEY secret).");

  const cacheKey = new Request(`https://yt-live.cache/?channel=${channel}`);
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached.json();

  // The channel's uploads playlist ("UU" + the channel ID without "UC")
  // lists live and upcoming broadcasts too, newest first.
  const pParams = new URLSearchParams({ part: "contentDetails", playlistId: "UU" + channel.slice(2), maxResults: "15", key: env.YOUTUBE_API_KEY });
  const pRes = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?${pParams}`);
  const pBody = await pRes.json();
  if (!pRes.ok) throw new Error("YouTube API error: " + ((pBody.error && pBody.error.message) || pRes.status));
  const ids = (pBody.items || []).map((it) => it.contentDetails && it.contentDetails.videoId).filter(Boolean);

  let videos = [];
  if (ids.length) {
    const vParams = new URLSearchParams({ part: "snippet,liveStreamingDetails,status", id: ids.join(","), key: env.YOUTUBE_API_KEY });
    const vRes = await fetch(`https://www.googleapis.com/youtube/v3/videos?${vParams}`);
    const vBody = await vRes.json();
    if (!vRes.ok) throw new Error("YouTube API error: " + ((vBody.error && vBody.error.message) || vRes.status));
    videos = (vBody.items || [])
      .filter((v) => !v.status || v.status.embeddable !== false)
      .map((v) => ({
        videoId: v.id,
        title: v.snippet.title,
        state: v.snippet.liveBroadcastContent, // "live" | "upcoming" | "none"
        started: (v.liveStreamingDetails && v.liveStreamingDetails.actualStartTime) || "",
        scheduled: (v.liveStreamingDetails && v.liveStreamingDetails.scheduledStartTime) || ""
      }));
  }

  const isAudio = (v) => /\baudio\b/i.test(v.title);
  const live = videos.filter((v) => v.state === "live")
    .sort((a, b) => isAudio(a) - isAudio(b) || b.started.localeCompare(a.started));
  const upcoming = videos.filter((v) => v.state === "upcoming" && !isAudio(v))
    .sort((a, b) => a.scheduled.localeCompare(b.scheduled));

  const result = {
    videoId: live.length ? live[0].videoId : null,
    title: live.length ? live[0].title : null,
    upcoming: upcoming.length ? { videoId: upcoming[0].videoId, title: upcoming[0].title, scheduledStart: upcoming[0].scheduled } : null
  };
  await cache.put(cacheKey, new Response(JSON.stringify(result), {
    headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${YT_LIVE_CACHE_SECONDS}` }
  }));
  return result;
}


/* ---------------- Akhand Path request acknowledgement ----------------
   action "request_ack", field requestId. PUBLIC (the sponsor filling in
   03-06-01-request-akhand-path.html isn't signed in), so it is fenced in
   tightly to stop anyone using it to send mail to arbitrary people:
   - the wording is fixed here; nothing typed by the caller is sent except
     the program's own short fields (name, purpose, sponsor), trimmed and
     with links removed;
   - the recipient is read from Firestore (akhand_path/<requestId>), never
     taken from the request body, and the doc must still be
     "pending_approval" and created in the last 30 minutes;
   - one acknowledgement per request, at most 3 per recipient a day and
     ACK_DAILY_LIMIT in total a day (counted in the WA_STATUS KV). */
const FIREBASE_WEB_API_KEY = "AIzaSyDq35pvLrPM_HwfJq6TEBbKVJqBapaweEU"; // public web key, same as firebase.js
const ACK_DAILY_LIMIT = 30;
const ACK_MAX_AGE_MS = 30 * 60 * 1000;

function firestoreValue(v) {
  if (!v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("timestampValue" in v) return new Date(v.timestampValue);
  if ("booleanValue" in v) return v.booleanValue;
  return null;
}

// Closing Shabad Kirtan and Ardas lengths as played (1.5x); keep in step with
// CLOSING_KIRTAN_SECONDS / CLOSING_ARDAS_SECONDS in the site's
// 03-nitnem/03-06-akhand-path/firebase.js.
const ACK_KIRTAN_SECONDS = 253;
const ACK_ARDAS_SECONDS = 231;
function ackSpan(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m} min`;
}

function ackFormatTime(d, otherTimeZone) {
  const opts = { weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
  const ist = d.toLocaleString("en-IN", { ...opts, timeZone: "Asia/Kolkata" }) + " IST";
  if (!otherTimeZone || otherTimeZone === "Asia/Kolkata" || otherTimeZone === "Asia/Calcutta") return ist;
  try {
    return `${ist} (${d.toLocaleString("en-US", { ...opts, timeZone: otherTimeZone, timeZoneName: "short" })})`;
  } catch (_) {
    return ist;
  }
}

function ackCleanText(value, max) {
  return String(value || "")
    .replace(/https?:\/\/\S+|www\.\S+/gi, "")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function ackEscapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function sendRequestAck(env, { requestId }) {
  const id = String(requestId || "");
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw Object.assign(new Error("Invalid requestId"), { status: 400 });
  if (!env.WA_STATUS) throw new Error("Acknowledgements need the WA_STATUS KV namespace.");

  const sentKey = `ack:req:${id}`;
  if (await env.WA_STATUS.get(sentKey)) return { sent: false, reason: "already acknowledged" };

  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/akhand_path/${encodeURIComponent(id)}?key=${FIREBASE_WEB_API_KEY}`;
  const res = await fetch(url, { headers: await fsHeaders(env) });
  if (!res.ok) throw Object.assign(new Error("Request not found"), { status: 404 });
  const docJson = await res.json();
  const f = docJson.fields || {};
  const get = (k) => firestoreValue(f[k]);

  if (get("status") !== "pending_approval") throw Object.assign(new Error("Request is not awaiting approval"), { status: 409 });
  const created = new Date(docJson.createTime || 0).getTime();
  if (!created || Date.now() - created > ACK_MAX_AGE_MS) throw Object.assign(new Error("Request is too old to acknowledge"), { status: 409 });

  const to = String(get("email") || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 120) throw Object.assign(new Error("Request has no valid email"), { status: 400 });

  const day = new Date().toISOString().slice(0, 10);
  const dayKey = `ack:day:${day}`;
  const toKey = `ack:to:${day}:${to}`;
  const dayCount = parseInt((await env.WA_STATUS.get(dayKey)) || "0", 10) || 0;
  const toCount = parseInt((await env.WA_STATUS.get(toKey)) || "0", 10) || 0;
  if (dayCount >= ACK_DAILY_LIMIT || toCount >= 3) throw Object.assign(new Error("Acknowledgement limit reached for today"), { status: 429 });

  // Claim it before sending, so a quick double-submit can't send twice.
  await env.WA_STATUS.put(sentKey, "1", { expirationTtl: 30 * 86400 });
  await env.WA_STATUS.put(dayKey, String(dayCount + 1), { expirationTtl: 2 * 86400 });
  await env.WA_STATUS.put(toKey, String(toCount + 1), { expirationTtl: 2 * 86400 });

  const sponsor = ackCleanText(get("sponsor"), 60);
  const name = ackCleanText(get("name"), 80);
  const purpose = ackCleanText(get("purpose"), 100);
  const tz = ackCleanText(get("requester_timezone"), 50);
  const start = get("start_at");
  const hours = Number(get("duration_hours")) || 54.47;
  const startLine = start instanceof Date && !isNaN(start) ? ackFormatTime(start, tz) : "to be confirmed";
  const endLine = start instanceof Date && !isNaN(start) ? ackFormatTime(new Date(start.getTime() + hours * 3600 * 1000), tz) : "to be confirmed";

  const lines = [
    `Dear ${sponsor || "Sangat Ji"},`,
    "",
    "Sat Sri Akaal!",
    "Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh!",
    "",
    "Thank you. We have received your request for an Akhand Path Sahib Ji on SikhsinIndia.com.",
    "",
    `Path in the name of: ${name}${purpose ? " — " + purpose : ""}`,
    `Samapti / Completion (as requested): ${endLine}`,
    `Aarambh / Start: ${startLine}`,
    `Request number: AP-${id}`,
    "",
    `The start time has been worked back from your Samapti, allowing about ${ackSpan(hours * 3600 - ACK_KIRTAN_SECONDS - ACK_ARDAS_SECONDS)} for the Akhand Path, followed by Shabad Kirtan (${ackSpan(ACK_KIRTAN_SECONDS)}) and Ardas (${ackSpan(ACK_ARDAS_SECONDS)}).`,
    "",
    "Our team will review your request and send you a confirmation, with your program link and login details, once it is approved. The timings may be adjusted slightly when it is confirmed.",
    "",
    "If you have any questions, simply reply to this email.",
    "",
    "Best regards,",
    "Team – SikhsinIndia.com"
  ];
  const text = lines.join("\n");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.7;color:#222;">${
    text.split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px;">${ackEscapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("")
  }</div>`;
  await sendEmail(env, { to, subject: `We have received your Akhand Path request — ${name || "SikhsinIndia"}`, text, html });
  return { sent: true };
}

/* ---------------- Akhand Path reminders (Cloudflare cron) ----------------
   Runs every 5 minutes from the Worker's cron trigger (wrangler.toml
   [triggers]). GitHub's own schedule for scripts/send-akhand-path-reminders.js
   proved unreliable (in Dec 2026 it ran only 3 times in 38 hours and missed
   program #17's start reminder), so the reminders moved here.

   For every "scheduled" program it sends a reminder about 24 hours before the
   start (kind "day"), and again about 1 hour before the
   start, the Madh (Ang 705) and the Samapti to the admin, the sponsor and
   every invitee, by email and WhatsApp, exactly like the old script.
   Firestore is read as the Worker's own user (see firestoreHeaders); the rules
   keep the akhand_path docs and their invitees private. "Sent" marks live in the WA_STATUS KV as
   rem:<id>:<kind>; a session already marked start_reminder_sent /
   madh_reminder_sent / end_reminder_sent in Firestore by the old script is
   never sent again either. The "day" mark also carries the start time
   (rem:<id>:day:<start ms>), so a program moved to a new date gets a fresh
   24-hour reminder. A program approved less than 23.5 hours before its start
   gets no "day" reminder; its approval message has just gone out.
   WhatsApp for "day" uses akhand_path_reminder_day; until Meta approves that
   template the booking-details template (akhand_path_invite_v7) goes instead. */
const REM_ADMIN_EMAIL = "sikhsinindia@gmail.com";
const REM_ADMIN_WHATSAPP = "+971521821108";
const REM_DEFAULT_DURATION_HOURS = 54.47;
// The Madh (Ang 705) is 1:21 into Video 43: (150840 + 81) / 1.5 s after the start.
const REM_MADH_OFFSET_MS = ((150840 + 81) / 1.5) * 1000;
const REM_MADH_VIDEO_LINK = "https://youtu.be/rhFmz9Iw2N4?t=81";
const REM_KINDS = {
  day: { label: "Start", happens: "begins", template: "akhand_path_reminder_day" },
  start: { flag: "start_reminder_sent", label: "Start", happens: "begins", subject: "begins in about 1 hour", template: "akhand_path_reminder_start" },
  madh: { flag: "madh_reminder_sent", label: "Madh (Ang 705)", happens: "reaches the Madh (Ang 705)", subject: "reaches the Madh (Ang 705) in about 1 hour", template: "akhand_path_reminder_madh" },
  end: { flag: "end_reminder_sent", label: "Samapti", happens: "concludes (Samapti)", subject: "concludes in about 1 hour", template: "akhand_path_reminder_end" }
};
// Send when the event is between 40 and 65 minutes away (the cron runs
// every 5 minutes, so every reminder gets several chances).
const REM_EARLIEST_MS = 65 * 60 * 1000;
const REM_LATEST_MS = 40 * 60 * 1000;
// The day-before reminder: between 23.5 hours and 24 hours 5 minutes away.
const REM_DAY_EARLIEST_MS = (24 * 60 + 5) * 60 * 1000;
const REM_DAY_LATEST_MS = (23 * 60 + 30) * 60 * 1000;
// One-time exception asked for on 29 Dec 2026: program #18 (starts 30 Dec 2026,
// 6:00 AM IST) gets its day-before reminder late, about 18 hours ahead. Tied to
// that exact start time, so it does nothing afterwards and can be removed.
const REM_DAY_LATE = { id: "18", start: Date.parse("2026-12-30T00:30:00Z"), latest: 12 * 3600 * 1000 };
const REM_DAY_FALLBACK_TEMPLATE = "akhand_path_invite_v7";
const remKey = (id, kind, startMs) => kind === "day" ? `rem:${id}:day:${startMs}` : `rem:${id}:${kind}`;
const FS_BASE = () => `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;

function fsFields(fields) {
  const o = {};
  for (const [k, v] of Object.entries(fields || {})) o[k] = firestoreValue(v);
  return o;
}

// Falls back to an anonymous read, which the rules then allow or refuse.
async function fsHeaders(env) {
  try { return await firestoreHeaders(env); } catch (err) { console.error("Worker sign-in:", err); return {}; }
}

async function fsSessions(env, query) {
  const res = await fetch(`${FS_BASE()}:runQuery?key=${FIREBASE_WEB_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await fsHeaders(env)) },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: "akhand_path" }], ...query } })
  });
  if (!res.ok) throw new Error(`Firestore query failed (HTTP ${res.status})`);
  const rows = await res.json();
  return rows.filter((r) => r.document).map((r) => ({ id: r.document.name.split("/").pop(), ...fsFields(r.document.fields) }));
}

const fsScheduledSessions = (env) => fsSessions(env, { where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "scheduled" } } } });

// One document's fields, or null when it doesn't exist.
async function fsDoc(env, path) {
  const res = await fetch(`${FS_BASE()}/${path}?key=${FIREBASE_WEB_API_KEY}`, { headers: await fsHeaders(env) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Firestore read failed (HTTP ${res.status})`);
  return fsFields((await res.json()).fields);
}

async function fsInvitees(env, sessionId) {
  const out = [];
  let pageToken = "";
  do {
    const res = await fetch(`${FS_BASE()}/akhand_path/${encodeURIComponent(sessionId)}/invitees?key=${FIREBASE_WEB_API_KEY}&pageSize=300${pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : ""}`, { headers: await fsHeaders(env) });
    if (!res.ok) throw new Error(`Invitee list failed (HTTP ${res.status})`);
    const j = await res.json();
    for (const d of j.documents || []) out.push({ id: d.name.split("/").pop(), ...fsFields(d.fields) });
    pageToken = j.nextPageToken || "";
  } while (pageToken);
  return out;
}

async function remSafe(label, fn, log) {
  try { await fn(); log.push("OK " + label); } catch (err) { log.push("FAILED " + label + ": " + (err.message || err)); }
}

/* ---------------- Akhand Path lookups for the public pages ----------------
   Sponsor and invitee names, emails and phone numbers are private in
   Firestore, so the player (index.html) and request form ask here instead:
     akhand_program      {session}              what the player shows
     akhand_listener     {session, code|email}  who is listening, only for
                         someone who already has that personal link or email
     akhand_my_programs  (Firebase ID token)    the caller's own programs
     akhand_next_id      {}                     number for a new request */
const AKHAND_ACTIONS = ["akhand_program", "akhand_listener", "akhand_my_programs", "akhand_next_id"];
const PROGRAM_FIELDS = ["akhand_path_id", "name", "purpose", "photo_url", "photo_offset_x", "photo_offset_y", "photo_zoom", "start_at", "duration_hours", "status"];
const listenerKey = (email) => String(email || "").trim().toLowerCase().replace(/[^a-z0-9@._-]/g, "_");

function publicProgram(id, s) {
  const out = { id };
  for (const k of PROGRAM_FIELDS) if (s[k] != null) out[k] = s[k] instanceof Date ? s[k].getTime() : s[k];
  return out;
}
const isPublicProgram = (s) => s.status !== "pending_approval" && s.status !== "rejected";

// The names typed into the request form: "Name; Greeting; Email; Phone" lines
// or bare emails (parseInviteeList() in the site's firebase.js).
function requestedInvitees(s) {
  return String(s.invitee_emails_raw || "").split(/\n+/).flatMap((line) => line.includes(";") ? [line] : line.split(",")).map((line) => {
    const parts = line.split(";").map((p) => p.trim()).filter(Boolean);
    const mail = parts.find((p) => p.includes("@"));
    return mail ? { mail, name: parts[0] === mail ? mail.split("@")[0] : parts[0] } : null;
  }).filter(Boolean);
}

// Same people as currentRoster() in the site's roster.js.
async function programRoster(env, id, s) {
  const invited = (await fsInvitees(env, id)).filter((i) => i.mail);
  const people = invited.length ? invited.map((i) => ({ mail: i.mail, name: i.name || i.gname || i.mail })) : requestedInvitees(s);
  if (s.email) people.unshift({ mail: s.email, name: s.sponsor || s.email });
  return people.map((p) => ({ uid: listenerKey(p.mail), name: p.name, email: String(p.mail).trim() }));
}

async function akhandLookup(env, payload, request) {
  const fail = (message, status) => { throw Object.assign(new Error(message), { status }); };
  if (payload.action === "akhand_next_id") {
    const [top] = await fsSessions(env, { orderBy: [{ field: { fieldPath: "akhand_path_id" }, direction: "DESCENDING" }], limit: 1 });
    return { id: (Number(top && top.akhand_path_id) || 0) + 1 };
  }

  if (payload.action === "akhand_my_programs") {
    const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("Authorization") || "");
    if (!match) fail("Please log in", 401);
    let claims;
    try { claims = await verifyFirebaseIdToken(match[1].trim()); } catch (_) { fail("Please log in again", 401); }
    const me = listenerKey(claims.email);
    if (!me) return { programs: [] };
    const sessions = (await fsSessions(env, { orderBy: [{ field: { fieldPath: "start_at" }, direction: "DESCENDING" }], limit: 100 })).filter(isPublicProgram);
    const programs = [];
    let lookups = 0;
    for (const s of sessions) {
      let role = null;
      if (listenerKey(s.email) === me || listenerKey(s.created_by) === me) role = "sponsor";
      else if (requestedInvitees(s).some((i) => listenerKey(i.mail) === me)) role = "invitee";
      // Invitees the admin added later are only in the subcollection. Capped:
      // a Worker may make 50 requests per call.
      else if (lookups++ < 30 && await fsDoc(env, `akhand_path/${encodeURIComponent(s.id)}/invitees/${encodeURIComponent(me)}`)) role = "invitee";
      if (role) programs.push({ ...publicProgram(s.id, s), role });
    }
    return { programs };
  }

  const id = String(payload.session || "");
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) fail("Unknown program", 404);
  const s = await fsDoc(env, `akhand_path/${encodeURIComponent(id)}`);
  if (!s) fail("Unknown program", 404);
  // A request still awaiting approval, or refused, shows nothing but that.
  if (payload.action === "akhand_program") return { program: isPublicProgram(s) ? publicProgram(id, s) : { id, status: s.status } };

  if (!isPublicProgram(s)) return { person: null };
  const roster = await programRoster(env, id, s);
  const code = String(payload.code || ""), key = listenerKey(payload.email);
  for (const p of roster) {
    if (code ? (await personalCode(id, p.email)) === code : key && p.uid === key) return { person: p };
  }
  return { person: null };
}

/* Same code as personalCode() in 03-nitnem/03-06-akhand-path/personal-link.js:
   opening a link with it records that person's attendance without a login. */
async function personalCode(sessionId, email) {
  const key = (email || "").trim().toLowerCase().replace(/[^a-z0-9@._-]/g, "_");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${sessionId}:${key}`));
  return [...new Uint8Array(hash)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sendAkhandPathReminder(env, session, kind, eventTime, log) {
  const k = { ...REM_KINDS[kind] };
  if (kind === "day") {
    k.lead = `${Math.round((eventTime.getTime() - Date.now()) / 3600000)} hours`;
    k.subject = `begins in about ${k.lead}`;
  }
  const plainLink = `https://sikhsinindia.com/03-nitnem/03-06-akhand-path/index.html?session=${session.id}`;
  // The sponsor and invitees each get their own link, which counts them.
  const linkFor = async (email) => (email || "").trim() ? `${plainLink}&me=${await personalCode(session.id, email)}` : plainLink;
  const when = ackFormatTime(eventTime, session.requester_timezone);
  // The day-before email also gives the Samapti time.
  const samapti = kind === "day"
    ? ackFormatTime(new Date(eventTime.getTime() + (Number(session.duration_hours) || REM_DEFAULT_DURATION_HOURS) * 3600 * 1000), session.requester_timezone)
    : "";
  const subject = `Reminder: Akhand Path ${k.subject} — ${session.name || ""}`;
  const body = (greeting, link) => `Dear ${greeting},

Sat Sri Akaal!
Waheguru ji ka Khalsa, Waheguru ji ki Fateh!

This is a reminder that the Akhand Path Sahib Ji dedicated to ${session.name || ""}${session.purpose ? " on occasion of " + session.purpose : ""}, sponsored by ${session.sponsor || ""}, ${k.happens} in about ${k.lead || "1 hour"}:

${k.label}: ${when}
${samapti ? `Samapti: ${samapti}
` : ""}
Session Link: ${link}
${link === plainLink ? "" : `This is your personal link: it records your listening time without a login, so please do not forward it.
`}${kind === "madh" ? `Watch Ang 705: ${REM_MADH_VIDEO_LINK}
` : ""}
Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh!
Team – SikhsinIndia.com
Email: ${REM_ADMIN_EMAIL}`;
  const paramsFor = (link) => kind === "madh"
    ? [session.name || "", session.purpose || "", when, link, REM_MADH_VIDEO_LINK, "Sikhs In India"]
    : [session.name || "", session.purpose || "", when, link, "Sikhs In India"];
  const wa = async (to, greeting, email) => {
    const link = await linkFor(email);
    const params = paramsFor(link);
    try {
      return await sendWhatsAppTemplate(env, { to, templateName: k.template, languageCode: "en", params });
    } catch (err) {
      // 132001 = template missing or not approved yet, 132015 = paused,
      // 132016 = disabled. Nothing was sent, so the fallback can't double up.
      if (kind !== "day" || !/"code"\s*:\s*(132001|132015|132016)\b/.test(String(err.message || err))) throw err;
      return sendWhatsAppTemplate(env, {
        to, templateName: REM_DAY_FALLBACK_TEMPLATE, languageCode: "en",
        params: [greeting, session.name || "-", session.purpose || "-", when, samapti, link]
      });
    }
  };
  const mail = async (to, greeting, email) => sendEmail(env, { to, subject, text: body(greeting, await linkFor(email)) });

  log.push(`Sending ${kind} reminder for #${session.id} (${session.name || "untitled"})`);
  await remSafe("admin email", () => mail(REM_ADMIN_EMAIL, "Admin"), log);
  await remSafe("admin WhatsApp", () => wa(REM_ADMIN_WHATSAPP, "Admin"), log);
  if (session.email) await remSafe("sponsor email", () => mail(session.email, session.sponsor || "Sponsor", session.email), log);
  if (session.mobie) await remSafe("sponsor WhatsApp", () => wa(session.mobie, session.sponsor || "Sponsor", session.email), log);
  let invitees = [];
  await remSafe("invitee list", async () => { invitees = await fsInvitees(env, session.id); }, log);
  for (const inv of invitees) {
    if (inv.mail) await remSafe(`invitee email (${inv.mail})`, () => mail(inv.mail, inv.gname || inv.name || "Sangat Ji", inv.mail), log);
    if (inv.phone && inv.wa_consent) await remSafe(`invitee WhatsApp (${inv.mail || inv.id})`, () => wa(inv.phone, inv.gname || inv.name || "Sangat Ji", inv.mail), log);
  }
}

async function runAkhandPathReminders(env) {
  const log = [];
  if (!env.WA_STATUS) return ["WA_STATUS KV missing — reminders skipped"];
  const now = Date.now();
  // Heartbeat, read back by the public "reminder_status" action. Written
  // once an hour, not on every 5-minute run: 288 writes a day was about a
  // third of the Workers KV free tier's 1,000 daily writes on its own.
  if (new Date(now).getUTCMinutes() < 5) await env.WA_STATUS.put("rem:lastrun", new Date(now).toISOString());
  const sessions = await fsScheduledSessions(env);
  for (const s of sessions) {
    const start = s.start_at instanceof Date ? s.start_at.getTime() : NaN;
    if (!isFinite(start)) continue;
    const end = start + (Number(s.duration_hours) || REM_DEFAULT_DURATION_HOURS) * 3600 * 1000;
    const times = { day: start, start, madh: start + REM_MADH_OFFSET_MS, end };
    for (const kind of ["day", "start", "madh", "end"]) {
      if (kind === "madh" && times.madh >= times.end) continue;
      const lead = times[kind] - now;
      const [earliest, latest] = kind === "day" ? [REM_DAY_EARLIEST_MS, s.id === REM_DAY_LATE.id && start === REM_DAY_LATE.start ? REM_DAY_LATE.latest : REM_DAY_LATEST_MS] : [REM_EARLIEST_MS, REM_LATEST_MS];
      if (lead > earliest || lead <= latest) continue;
      const key = remKey(s.id, kind, start);
      if (s[REM_KINDS[kind].flag] || (await env.WA_STATUS.get(key))) continue;
      await env.WA_STATUS.put(key, new Date(now).toISOString(), { expirationTtl: 30 * 86400 });
      const from = log.length;
      await sendAkhandPathReminder(env, s, kind, new Date(times[kind]), log);
      // Counts only (no names or addresses), shown by "reminder_status".
      const count = (re) => log.slice(from).filter((l) => re.test(l)).length;
      const tally = `email ${count(/^OK (admin|sponsor|invitee) email/)} ok, ${count(/^FAILED (admin|sponsor|invitee) email/)} failed; WhatsApp ${count(/^OK (admin|sponsor|invitee) WhatsApp/)} ok, ${count(/^FAILED (admin|sponsor|invitee) WhatsApp/)} failed${count(/^FAILED invitee list/) ? "; invitee list failed" : ""}`;
      try { await env.WA_STATUS.put(key, `${new Date(now).toISOString()} (${tally})`, { expirationTtl: 30 * 86400 }); } catch (_) { /* the plain mark above stands */ }
    }
  }
  return log;
}

/* Public, read-only health check for the reminders (action "reminder_status"):
   when the cron last ran, and for each scheduled program its start, Madh and
   Samapti times and which reminders have gone out. No names, emails or
   phone numbers. */
async function akhandPathReminderStatus(env) {
  const lastRun = env.WA_STATUS ? await env.WA_STATUS.get("rem:lastrun") : null;
  const sessions = await fsScheduledSessions(env);
  const out = [];
  for (const s of sessions) {
    const start = s.start_at instanceof Date ? s.start_at.getTime() : NaN;
    if (!isFinite(start)) continue;
    const end = start + (Number(s.duration_hours) || REM_DEFAULT_DURATION_HOURS) * 3600 * 1000;
    const times = { day: start, start, madh: start + REM_MADH_OFFSET_MS, end };
    const row = { id: s.id };
    for (const kind of ["day", "start", "madh", "end"]) {
      const sentAt = env.WA_STATUS ? await env.WA_STATUS.get(remKey(s.id, kind, start)) : null;
      row[kind] = { at: new Date(times[kind]).toISOString(), reminder_sent: sentAt || (s[REM_KINDS[kind].flag] ? "yes (old GitHub job)" : null) };
    }
    out.push(row);
  }
  let privateRead = "ok";
  try { await firestoreHeaders(env); } catch (err) { privateRead = String(err.message || err).slice(0, 200); }
  return { now: new Date().toISOString(), cron_last_run: lastRun, private_read: privateRead, sessions: out };
}

// Sehaj Path / Sukhmani Sahib member accounts — see path-members.js.
const pathMembers = makePathMembers({
  webKey: FIREBASE_WEB_API_KEY, projectId: FIREBASE_PROJECT_ID, identityBase: IDENTITY_TOOLKIT_BASE,
  fsBase: FS_BASE, fsFields, fsDoc, firestoreHeaders, getGoogleAccessToken, signServiceAccountJwt,
  verifyFirebaseIdToken, sendEmail, escapeHtml: ackEscapeHtml
});

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runAkhandPathReminders(env).then((log) => { if (log.length) console.log(log.join("\n")); }).catch((err) => console.error("Akhand Path reminders failed:", err)));
  },
  async fetch(request, env) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-App-Secret"
    };
    const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    // Meta's delivery-status webhook (its own path; authenticated by Meta's
    // signature rather than the caller check below).
    if (new URL(request.url).pathname === "/whatsapp-webhook") return handleWhatsAppWebhook(request, env);

    if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

    let payload;
    try {
      payload = await request.json();
    } catch (err) {
      return json({ error: "Invalid JSON body" }, 400);
    }

    // Public and read-only, so it skips the caller check below entirely.
    if (payload.action === "youtube_search") {
      try {
        return json(await searchYouTube(env, payload), 200);
      } catch (err) {
        return json({ error: String(err.message || err) }, err.status || 502);
      }
    }

    // Public and read-only too: the video a channel is broadcasting live now.
    if (payload.action === "youtube_live") {
      try {
        return json(await youtubeLive(env, payload), 200);
      } catch (err) {
        return json({ error: String(err.message || err) }, err.status || 502);
      }
    }

    // Public and read-only too: AI guess for the Gurbani line search.
    if (payload.action === "gurbani_guess") {
      try {
        return json(await guessGurbani(env, payload), 200);
      } catch (err) {
        return json({ error: String(err.message || err) }, err.status || 502);
      }
    }

    // Self-paced Path members: each action does its own checks.
    if (PATH_ACTIONS.includes(payload.action)) {
      try {
        return json(await pathMembers.handle(env, payload, request), 200);
      } catch (err) {
        if (!err.status) console.error(payload.action, err);
        return json({ error: err.status ? err.message : "Something went wrong. Please try again in a minute." }, err.status || 502);
      }
    }

    if (AKHAND_ACTIONS.includes(payload.action)) {
      try {
        return json(await akhandLookup(env, payload, request), 200);
      } catch (err) {
        return json({ error: String(err.message || err) }, err.status || 502);
      }
    }

    // Public: acknowledgement to the sponsor of a just-submitted Akhand
    // Path request. Recipient and wording come from Firestore and this
    // file, never from the caller — see sendRequestAck.
    if (payload.action === "reminder_status") {
      try {
        return json(await akhandPathReminderStatus(env), 200);
      } catch (err) {
        return json({ error: String(err.message || err) }, 502);
      }
    }

    if (payload.action === "request_ack") {
      try {
        return json(await sendRequestAck(env, payload), 200);
      } catch (err) {
        return json({ error: String(err.message || err) }, err.status || 502);
      }
    }

    const caller = await identifyCaller(request, env);
    if (caller.role === "public") {
      // The only thing an unprivileged caller may do is notify the admin.
      const toAdminEmail = !payload.action
        && listVar(env.ADMIN_NOTIFY_EMAIL).includes(String(payload.to || "").trim().toLowerCase())
        && !(Array.isArray(payload.attachments) && payload.attachments.length);
      const toAdminWhatsApp = payload.action === "send_whatsapp" && !!env.ADMIN_NOTIFY_WHATSAPP
        && normalizePhone(payload.to) === normalizePhone(env.ADMIN_NOTIFY_WHATSAPP);
      if (!toAdminEmail && !toAdminWhatsApp) {
        return json({ error: `Forbidden: this needs a signed-in admin account (${caller.reason}).` }, 403);
      }
    }

    if (payload.action === "send_whatsapp") {
      if (!payload.to || !payload.templateName) {
        return json({ error: "Missing required fields: to, templateName" }, 400);
      }
      try {
        const result = await sendWhatsAppTemplate(env, payload);
        return new Response(result, { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      } catch (err) {
        return json({ error: String(err.message || err) }, 502);
      }
    }

    if (payload.action === "whatsapp_statuses") {
      try {
        return json({ rows: await listWhatsAppStatuses(env, payload) }, 200);
      } catch (err) {
        return json({ error: String(err.message || err) }, 502);
      }
    }

    if (payload.action === "email_log") {
      try {
        return json({ rows: await listEmailLog(env, payload) }, 200);
      } catch (err) {
        return json({ error: String(err.message || err) }, 502);
      }
    }

    if (payload.action === "path_migrate") {
      try {
        return json(await pathMembers.migrate(env, { batch: 6 }), 200);
      } catch (err) {
        return json({ error: String(err.message || err) }, 502);
      }
    }

    if (payload.action === "reset_password") {
      if (!payload.email || !payload.newPassword) {
        return json({ error: "Missing required fields: email, newPassword" }, 400);
      }
      try {
        const result = await resetFirebasePassword(env, payload.email, payload.newPassword);
        return json({ success: true, ...result }, 200);
      } catch (err) {
        return json({ error: String(err.message || err) }, 502);
      }
    }

    const { to, subject, text, html, attachments } = payload;
    if (!to || !subject || (!text && !html)) {
      return json({ error: "Missing required fields: to, subject, and text or html" }, 400);
    }
    try {
      const resendBody = await sendEmail(env, { to, subject, text, html, attachments });
      return new Response(resendBody, { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    } catch (err) {
      return json({ error: String(err.message || err) }, 502);
    }
  }
};
