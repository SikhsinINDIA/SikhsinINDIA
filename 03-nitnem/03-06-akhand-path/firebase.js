import { personalLink } from "./personal-link.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.4/firebase-app.js";

import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.4/firebase-auth.js";

import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  collection,
  collectionGroup,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  increment
} from "https://www.gstatic.com/firebasejs/10.12.4/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDq35pvLrPM_HwfJq6TEBbKVJqBapaweEU",
  authDomain: "sikhsinindia-67a6b.firebaseapp.com",
  databaseURL: "https://sikhsinindia-67a6b-default-rtdb.firebaseio.com",
  projectId: "sikhsinindia-67a6b",
  storageBucket: "sikhsinindia-67a6b.firebasestorage.app",
  messagingSenderId: "622603668882",
  appId: "1:622603668882:web:953c6a07864b235fdd054b",
  measurementId: "G-LHNTFNW14H"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

/* Secondary Firebase App instance — used ONLY for creating invitee Auth
   accounts from the admin page. Firebase signs the caller in as whichever
   user was just created via createUserWithEmailAndPassword(); running that
   call against a SEPARATE app instance keeps the admin's own session on
   the primary `auth` instance untouched. */
const provisioningApp = initializeApp(firebaseConfig, "akhand-path-provisioning");
export const provisioningAuth = getAuth(provisioningApp);

export {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  doc,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  collection,
  collectionGroup,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  increment
};

export const ADMIN_EMAIL = "sikhsinindia@gmail.com";
/* Every new sponsor/invitee account starts with its own random password that
   is never shown or stored; the owner sets a real one from login.html. */
export function randomPassword() {
  return [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* Emails that get admin-level treatment when signed in via the normal
   Firebase login (e.g. index.html's session picker, restricted to admin —
   see isAdminSession in index.html). Separate from the shared password
   gate on 03-06a-password-akhand-path.html, which protects the admin
   *dashboard* itself; this instead recognizes admins by who they're
   actually logged in as, so it works from any device/browser without
   needing to re-enter that password there too. */
export const ADMIN_EMAILS = ["tpsarora@gmail.com", "sikhsinindia@gmail.com"];
export function isAdminEmail(email) {
  return ADMIN_EMAILS.includes((email || "").trim().toLowerCase());
}
export const DEFAULT_TRACK_DURATION_SECONDS = 900; // 15 min fallback estimate until a track's real length is measured
/* One full pass of the index.html VIDEO_SEQUENCE (81 Path videos + shabad
   + Ardas 1-3 = 294102s of content) at PLAYBACK_SPEED 1.5 is 54.46h; every
   new program defaults to this, and any program saved without a duration
   is treated as this, so the closing kirtan and Ardas always play. Update
   it whenever tracks are added or removed. */
export const DEFAULT_DURATION_HOURS = 54.47;
/* How that total splits, as played at PLAYBACK_SPEED 1.5: the closing Shabad
   Kirtan (video82, 379s) and Ardas (video83-85, 347s). The Akhand Path itself
   is whatever is left of the program's duration_hours. The request form
   (03-06-01-request-akhand-path.html) asks the sponsor for the Samapti time
   and works the Aarambh / start time back from these. Update both whenever
   the closing tracks in index.html's VIDEO_SEQUENCE change. */
export const CLOSING_KIRTAN_SECONDS = 253;
export const CLOSING_ARDAS_SECONDS = 231;
export function akhandPathSchedule(samaptiAt, durationHours = DEFAULT_DURATION_HOURS) {
  const end = samaptiAt.getTime();
  const ardasStart = new Date(end - CLOSING_ARDAS_SECONDS * 1000);
  const kirtanStart = new Date(ardasStart.getTime() - CLOSING_KIRTAN_SECONDS * 1000);
  const startAt = new Date(end - durationHours * 3600 * 1000);
  return {
    startAt, kirtanStart, ardasStart, samaptiAt: new Date(end),
    pathSeconds: Math.max(0, Math.round((kirtanStart.getTime() - startAt.getTime()) / 1000)),
    kirtanSeconds: CLOSING_KIRTAN_SECONDS, ardasSeconds: CLOSING_ARDAS_SECONDS,
    totalSeconds: Math.round(durationHours * 3600)
  };
}

/* Firestore doc IDs for invitees/attendance are keyed by a sanitized email
   rather than the Firebase Auth UID. Reason: the admin has no Admin SDK
   access from a static site, so if the same person is invited to a second
   Akhand Path later, createUserWithEmailAndPassword() will fail with
   auth/email-already-in-use and there'd be no client-side way to look up
   their existing UID. Keying by email sidesteps that entirely. */
export function emailKey(email) {
  return (email || "").trim().toLowerCase().replace(/[^a-z0-9@._-]/g, "_");
}

function deriveInviteeFromEmail(mail) {
  const local = (mail || "").split("@")[0] || mail || "";
  const derived = local.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return { name: derived, gname: derived, mail: (mail || "").trim().toLowerCase(), phone: "" };
}

/* Parses the sponsor request form's free-text invitee field into
   {name, gname, mail, phone} objects, shared by 03-06-01-request-akhand-path.html
   (building the admin notification) and 03-06-03-admin-akhand-path.html
   (building the sponsor email + creating invitee accounts on approval) so
   both read the exact same data the same way. Supports three formats,
   detected automatically:
     - "Name; Greeting Name; Email; Phone" one per line (current form format,
       phone optional — added later for WhatsApp sending, so older records
       and the 3-part form below still parse fine with phone: "")
     - "Name; Greeting Name; Email" one per line (format before phone existed)
     - bare emails, one per line or comma-separated (older submissions, from
       before the form collected names) — greeting name is derived from the
       email's local part since there's no name to use. */
export function parseInviteeList(rawText) {
  const text = (rawText || "").trim();
  if (!text) return [];
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (lines.some((l) => l.includes(";"))) {
    return lines.map((line) => {
      const parts = line.split(";").map((s) => s.trim()).filter(Boolean);
      if (parts.length >= 4) return { name: parts[0], gname: parts[1], mail: (parts[2] || "").toLowerCase(), phone: parts[3] || "" };
      if (parts.length === 3) return { name: parts[0], gname: parts[1], mail: (parts[2] || "").toLowerCase(), phone: "" };
      if (parts.length === 2) return { name: parts[0], gname: parts[0], mail: (parts[1] || "").toLowerCase(), phone: "" };
      return deriveInviteeFromEmail(parts[0]);
    });
  }
  return text.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean).map(deriveInviteeFromEmail);
}

/* Builds the full list of people who are SUPPOSED to be part of a program —
   the sponsor plus every requested invitee — each keyed by the same
   emailKey() used for their real attendance/invitee doc IDs. Used to fill
   out the Attendance Report with everyone expected, not just whoever has
   actually logged in and started listening so far (see
   mergeAttendanceRoster in attendance.js), since otherwise someone who
   simply hasn't joined yet was silently missing from the report entirely
   rather than showing as not having joined. */
export function buildExpectedRoster(session) {
  const roster = [];
  const sponsorEmail = (session?.email || "").trim();
  if (sponsorEmail) {
    roster.push({ uid: emailKey(sponsorEmail), name: session.sponsor || sponsorEmail, email: sponsorEmail });
  }
  parseInviteeList(session?.invitee_emails_raw).forEach((inv) => {
    if (!inv.mail) return;
    roster.push({ uid: emailKey(inv.mail), name: inv.name || inv.gname || inv.mail, email: inv.mail });
  });
  return roster;
}

/* The Apps Script Drive upload (used for honoree photos) returns a file's
   normal "view" URL — https://drive.google.com/file/d/ID/view?usp=drivesdk —
   which works fine as a link a person clicks, but NOT as an <img src>: it's
   an HTML viewer page, not the raw image bytes, so the browser just shows a
   broken-image icon. Drive's /thumbnail endpoint serves the actual image
   data and is what every photo_url needs to go through before being put in
   an <img> tag. Non-Drive URLs (or already-thumbnail ones) pass through
   unchanged, so this is safe to call on anything. Applied both when storing
   a newly uploaded photo_url and again at every display site, so it also
   self-heals any already-stored "view"-format URLs from before this fix. */
export function driveImageUrl(url) {
  if (!url) return url;
  const match = url.match(/drive\.google\.com\/file\/d\/([^/]+)/);
  if (!match) return url;
  return `https://drive.google.com/thumbnail?id=${match[1]}&sz=w1000`;
}

/* All emails from this app (approval, invite, admin notification) are built
   as plain text and sent to the Cloudflare Worker's `text` field. Several
   email clients — Outlook in particular — don't reliably render single line
   breaks in plain text, so lines that were typed on separate lines in the
   template arrive collapsed into one dense paragraph. Sending an `html`
   version alongside `text` (most clients prefer html when both are present)
   fixes that: blank-line-separated blocks become real paragraphs with
   spacing, single newlines become <br>, and bare URLs stay clickable links
   instead of being escaped into plain text. */
export function textToEmailHtml(text) {
  const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const paragraphs = String(text)
    .split(/\n{2,}/)
    .map((para) => {
      const withLinks = escape(para).replace(
        /(https?:\/\/[^\s<]+)/g,
        (url) => `<a href="${url}" style="color:#0d1b3e;">${url}</a>`
      );
      return `<p style="margin:0 0 16px;">${withLinks.replace(/\n/g, "<br>")}</p>`;
    })
    .join("");
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.7;color:#222;">${paragraphs}</div>`;
}

/* The video sequence itself is hardcoded in index.html (not stored per-session
   in Firestore) — every program plays the same fixed playlist, so there's
   nothing session-specific to configure. See VIDEO_SEQUENCE in index.html. */

/* Suggestions only (purpose is stored as free text, e.g. "salana yaad") */
export const PURPOSE_SUGGESTIONS = [
  "Birthday",
  "Wedding Anniversary",
  "Death Anniversary",
  "Barsi",
  "Salana Yaad",
  "Bhog Ceremony",
  "Thanksgiving"
];

export const EMAILJS_PUBLIC_KEY = "K78OA7rLhPrvdRITV";
/* EmailJS "Strict Mode" is enabled on this account — sends fail with HTTP 412
   unless the private key is also passed at init. Strict Mode is EmailJS's own
   intended way to use this key client-side (paired with the dashboard's
   allowed-origins list), not a workaround of their security model. */
export const EMAILJS_PRIVATE_KEY = "8aSZFwaDi1iveGhPwPE_Q";
export const EMAILJS_SERVICE_ID = "service_02r0ak5";
export const EMAILJS_TEMPLATE_ID = "template_gzwnh1j";

/* Cloudflare Worker (cloudflare-worker/src/index.js in the repo root) — used
   for the "sponsor request approved" notification
   (03-06-03-admin-akhand-path.html's approveRequest). None of
   SnapitForms/FormSubmit/Formspree's free tiers
   support a dynamic per-submission recipient, and EmailJS's free plan is
   capped at 2 templates (both already used elsewhere). The Worker proxies to
   the Resend API with the API key kept server-side, so it can send to any
   recipient with no template or per-provider cap.
   SEND_EMAIL_ENDPOINT is blank until the Worker is deployed — fill it in
   with the `*.workers.dev` URL `wrangler deploy` prints.
   No secret ships to the browser: workerFetch() sends the signed-in user's
   Firebase ID token, and the Worker only allows invites/approvals/WhatsApp/
   password resets for a verified ADMIN_EMAILS account. Anyone else
   (including a signed-out visitor) can only notify the admin. */
export const SEND_EMAIL_ENDPOINT = "https://sikhsinindia-email.sikhsinindia.workers.dev";

export async function workerFetch(body) {
  if (!SEND_EMAIL_ENDPOINT) throw new Error("SEND_EMAIL_ENDPOINT is not configured.");
  const headers = { "Content-Type": "application/json" };
  if (auth.currentUser) headers.Authorization = `Bearer ${await auth.currentUser.getIdToken()}`;
  return fetch(SEND_EMAIL_ENDPOINT, { method: "POST", headers, body: JSON.stringify(body) });
}

/* WhatsApp Business Cloud API, sent through the same Worker as email (see
   cloudflare-worker/src/index.js's "send_whatsapp" action). Business-
   initiated WhatsApp messages can ONLY ever be a pre-approved message
   *template* — never free-form text — so these are template NAMES, and
   sendWhatsAppTemplate() below takes an ordered list of {{1}}, {{2}}, ...
   body variables, not a message string. The name/param order here must
   exactly match what's actually approved in Meta's WhatsApp Manager; if
   Meta's review changes the wording, that approved version is the source
   of truth, not this file — update these to match it, not the other way
   around.

   All six templates below (invite_v5, approved, invite_v6, rejected,
   reminder_start, reminder_end) were submitted for review on 11 Oct 2026,
   all Utility, all plain "English" = en. They were created directly in
   WhatsApp Manager (none existed before that date, despite this file
   having referenced their names for a while — the account genuinely had
   no akhand_path_* templates until this submission). Each is "In review"
   as of submission; swap the status note below once Meta actually
   approves or rejects each one.

   Two submission quirks worth knowing if you ever recreate these:
   - Meta rejects a body where the LAST variable is also the literal last
     character(s) of the template ("Variables can't be at the start or end
     of the template") — every body below ends in static text after its
     final {{n}} for exactly this reason, even where that reads a little
     redundantly (e.g. reminder_start/end's "With blessings from {{5}} —
     Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh!" instead of ending on the
     sender-name variable).
   - Meta also rejects a body with too many variables relative to its
     length ("too many variables for its length") — invite_v6's original
     10-variable draft (187 chars) failed this; it was expanded with
     fuller field labels and a closing line until it passed at 341 chars.
   - invite_v5's "You're invited..." wording tripped Meta's category
     classifier (it suggested Marketing instead of Utility) — submitted as
     Utility anyway, matching every sibling template here and the
     account's own stated approach; if Meta's human review disagrees, it
     will come back rejected rather than silently miscategorized.
     Superseded by akhand_path_invite_v7 (below), reworded as a factual
     booking notice so it qualifies as Utility; v5 is kept in
     WHATSAPP_TEMPLATE_LANGUAGES only so old references still resolve.

   akhand_path_invite_v6 carries the admin new-request notification (wired
   as WHATSAPP_NEW_REQUEST_TEMPLATE despite the "invite" name — Meta
   approves whatever name you submit, and this one was deliberately named
   to match a pre-existing reference to it elsewhere in this file's
   history). If Meta's review changes the wording, that approved version is
   the source of truth, not this file — update these to match it, not the
   other way around. If the admin's WhatsApp notification on a new request
   comes through garbled or Meta rejects the param count, check WhatsApp
   Manager's Message templates > akhand_path_invite_v6 for the actual
   approved wording and update the body/params in
   notifyAdminOfNewRequestWhatsApp() (03-06-01-request-akhand-path.html) to
   match it.

     Body submitted (10 variables — the same facts the admin email already
     carries, condensed to fit WhatsApp's per-message length):
     "New Akhand Path Sahib Ji request submitted on SikhsinIndia.com.
Sponsor name: {{1}} ({{2}})
Dedicated to: {{3}}
Occasion: {{4}}
Location: {{5}}
Requested start time: {{6}}
Requested Samapti time: {{7}}
Invitees listed: {{8}}
Sponsor note: {{9}}
Please review and approve this request here: {{10}}
Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh."

     Sample values, in order:
     Gurpreet Singh / gurpreet@example.com, +919876543210 /
     Sardar Harbhajan Singh / Birthday / Delhi, India /
     12 Oct 2026, 6:00 AM / 14 Oct 2026, 6:00 AM /
     3 invited: Amrit Kaur, Jasbir Singh, Manpreet Kaur /
     Please confirm timing with the family. /
     https://sikhsinindia.com/03-nitnem/03-06-akhand-path/03-06-03-admin-akhand-path.html

   A mismatched language code makes Meta reply "template not found" — check
   WhatsApp Manager's Language column again before changing any of these.

   akhand_path_invite_v7 (Utility, English — must be submitted and APPROVED
   in WhatsApp Manager before this code is deployed, or invitee sends fail
   with "template not found") — sendInviteeWhatsApp() /
   sendInviteeWhatsAppFromEditor() deliver this. Same 6 variables in the
   same order as v5, so no caller changes. Param order: invitee's GName
   (falls back to Name), honoree name, purpose, start, samapti, session
   link — matches those two functions' params arrays exactly; keep all
   three in sync if any changes.
   Body (6 variables):
   "Akhand Path Sahib Ji booking details for {{1}}.
Dedicated to: {{2}}
Occasion: {{3}}
Start: {{4}}
Samapti: {{5}}
Session link: {{6}}
Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh!"
   Sample values: Amrit Kaur / Sardar Harbhajan Singh / Birthday /
   12 Oct 2026, 6:00 AM / 14 Oct 2026, 6:00 AM /
   https://sikhsinindia.com/03-nitnem/03-06-akhand-path/index.html?session=7

   akhand_path_approved — sendSponsorApprovalWhatsApp() in
   03-06-03-admin-akhand-path.html delivers this. Param order: sponsor
   name, honoree name, purpose, start, samapti, session link.
   Body (6 variables):
   "Your Akhand Path Sahib Ji request has been approved.
Dear {{1}},
Dedicated to: {{2}}
Occasion: {{3}}
Start: {{4}}
Samapti: {{5}}
View details here: {{6}}
Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh!"
   Sample values: Gurpreet Singh / Sardar Harbhajan Singh / Birthday /
   12 Oct 2026, 6:00 AM / 14 Oct 2026, 6:00 AM /
   https://sikhsinindia.com/03-nitnem/03-06-akhand-path/index.html?session=7 */
export const WHATSAPP_INVITE_TEMPLATE = "akhand_path_invite_v7";
export const WHATSAPP_APPROVAL_TEMPLATE = "akhand_path_approved";
export const WHATSAPP_NEW_REQUEST_TEMPLATE = "akhand_path_invite_v6";

/* Submitted 11 Oct 2026 (Utility, English) — sendRejectionWhatsApp() in
   03-06-03-admin-akhand-path.html delivers this.
   Body (3 variables):
   "Update on your Akhand Path Sahib Ji request.
Dedicated to: {{1}}
Unfortunately, this request could not be approved at this time.{{2}}
For questions, please contact us: {{3}}
Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh."
   Sample values: Sardar Harbhajan Singh / " Reason: Requested dates are
   already booked for another program." (empty string if no reason given) /
   sikhsinindia@gmail.com */
export const WHATSAPP_REJECTED_TEMPLATE = "akhand_path_rejected";

/* Submitted 11 Oct 2026 (Utility, English) — see akhand-path-reminders.yml
   (GitHub Actions) for where this is actually sent from. Body (5 variables):
   "Reminder: Akhand Path Sahib Ji begins in about 1 hour.
Dedicated to: {{1}}
Occasion: {{2}}
Start: {{3}}
Venue/Session link: {{4}}
With blessings from {{5}} — Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh!"
   Sample values: Sardar Harbhajan Singh / Birthday / 12 Oct 2026, 6:00 AM /
   https://sikhsinindia.com/03-nitnem/03-06-akhand-path/index.html?session=7 /
   Sikhs In India */
export const WHATSAPP_REMINDER_START_TEMPLATE = "akhand_path_reminder_start";

/* To be submitted in WhatsApp Manager (Utility, English) — sent by the
   Cloudflare Worker (cloudflare-worker/src/index.js) ~24 hours before the
   start. Until Meta approves it the Worker sends akhand_path_invite_v7
   instead. Body (5 variables):
   "Reminder: Akhand Path Sahib Ji begins in about 24 hours.
Dedicated to: {{1}}
Occasion: {{2}}
Start: {{3}}
Venue/Session link: {{4}}
With blessings from {{5}} — Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh!"
   Sample values: as the 1-hour start reminder above. */
export const WHATSAPP_REMINDER_DAY_TEMPLATE = "akhand_path_reminder_day";

/* Submitted 11 Oct 2026 (Utility, English) — see akhand-path-reminders.yml
   (GitHub Actions) for where this is actually sent from. Body (5 variables):
   "Reminder: Akhand Path Sahib Ji concludes (Samapti) in about 1 hour.
Dedicated to: {{1}}
Occasion: {{2}}
Samapti: {{3}}
Venue/Session link: {{4}}
With blessings from {{5}} — Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh!"
   Sample values: same shape as the start-reminder template above (14 Oct
   2026, 6:00 AM for the Samapti sample instead). */
export const WHATSAPP_REMINDER_END_TEMPLATE = "akhand_path_reminder_end";

/* Approved 24 Oct 2026 (Utility, English) — sent by
   scripts/send-akhand-path-reminders.js ~1 hour before the Madh (Ang 705,
   27h 56m 54s after the start). Body (6 variables):
   "Reminder: Akhand Path Sahib Ji reaches the Madh (Ang 705) in about 1 hour.
Dedicated to: {{1}}
Occasion: {{2}}
Madh: {{3}}
Venue/Session link: {{4}}
Watch Ang 705: {{5}}
With blessings from {{6}} — Waheguru Ji Ka Khalsa, Waheguru Ji Ki Fateh!"
   Sample values: as the start reminder, plus
   https://youtu.be/rhFmz9Iw2N4?t=81 for {{5}}. */
export const WHATSAPP_REMINDER_MADH_TEMPLATE = "akhand_path_reminder_madh";

export const WHATSAPP_TEMPLATE_LANGUAGES = {
  akhand_path_invite_v5: "en",
  akhand_path_invite_v7: "en",
  akhand_path_approved: "en",
  akhand_path_invite_v6: "en",
  akhand_path_rejected: "en",
  akhand_path_reminder_day: "en",
  akhand_path_reminder_start: "en",
  akhand_path_reminder_end: "en",
  akhand_path_reminder_madh: "en"
};
export const WHATSAPP_LANGUAGE_CODE = "en"; // fallback for any template not listed above

/* Admin's own WhatsApp number, notified whenever a sponsor submits a new
   Akhand Path request (see notifyAdminOfNewRequest() in
   03-06-01-request-akhand-path.html). Kept alongside ADMIN_EMAIL below so
   there is one place to update if it ever changes. */
export const ADMIN_WHATSAPP_NUMBER = "+971521821108";

/* WhatsApp only allows business-initiated messages to people who have opted in.
   Every invitee doc therefore carries wa_consent (+ who confirmed it and when),
   and the WhatsApp send buttons refuse to send unless it is true. Invitees
   without consent are still invited by email, which needs no such opt-in. */
export const WA_CONSENT_LABEL = "This person has agreed to receive WhatsApp messages about this Akhand Path (I confirm)";
export function waConsentFields(hasConsent) {
  if (!hasConsent) return { wa_consent: false, wa_consent_by: "", wa_consent_at: null };
  return {
    wa_consent: true,
    wa_consent_by: (auth.currentUser && auth.currentUser.email) || "admin",
    wa_consent_at: serverTimestamp()
  };
}
export function assertWhatsAppConsent(invitee) {
  if (!invitee || !invitee.wa_consent) {
    throw new Error("No WhatsApp consent recorded for this invitee, so no WhatsApp message was sent (they are reached by email only). Tick the consent box once they have agreed to receive WhatsApp messages.");
  }
}

/* Sends one WhatsApp template message through the Cloudflare Worker proxy
   (which holds the real Meta access token server-side). `params` must be
   in the exact order the approved template's body variables expect.
   Throws on failure so callers can show their own status message, same
   pattern as the email-sending calls elsewhere in this file. */
export async function sendWhatsAppTemplate(to, templateName, params) {
  const res = await workerFetch({ action: "send_whatsapp", to, templateName, languageCode: WHATSAPP_TEMPLATE_LANGUAGES[templateName] || WHATSAPP_LANGUAGE_CODE, params });
  const bodyText = await res.text();
  if (!res.ok) {
    let detail = bodyText;
    try { detail = JSON.parse(bodyText).error || bodyText; } catch (_) { /* keep raw text */ }
    throw new Error(`WhatsApp send failed (HTTP ${res.status}): ${detail}`);
  }
  return bodyText;
}

/* Firestore collection: one flat document per Akhand Path program, matching
   the "akhand_path" schema already seeded (name, email, mobie, purpose,
   sponsor, akhand_path_id). Invitees/attendance live in subcollections
   underneath each program doc so the invitee count is unbounded, rather
   than fixed name_1..5/mail_1..5 slots. */
export const SESSIONS_COLLECTION = "akhand_path";

/* Builds an absolute URL to another page in this same folder, from whatever
   page is currently running — e.g. siteFilePath("index.html") or
   siteFilePath("login.html", "?session=" + id). Several pages need to link
   to index.html/login.html/admin.html regardless of their own filename
   (approval emails, "session link" fields, invitee emails); the old pattern
   of `location.pathname.replace(/admin\.html$/, "index.html")` silently
   breaks the moment the CURRENT page's own filename changes (as happened
   when the site moved to the numbered 03-06-01../03-06-02../03-06-03..
   filenames) — it just returns the path unchanged instead of erroring, so
   the bug is invisible until someone clicks a wrong link. Deriving the
   folder path instead of assuming the current filename fixes that for good. */
export function siteFilePath(filename, suffix) {
  const dir = window.location.pathname.replace(/[^/]+$/, "");
  return `${window.location.origin}${dir}${filename}${suffix || ""}`;
}

// Always IST and labelled (plus the sponsor's own zone when it differs), so the
// time never depends on where the admin's device happens to be.
function formatFullDateTimeForEmail(d, otherTimeZone) {
  const opts = { weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" };
  const ist = d.toLocaleString("en-IN", { ...opts, timeZone: "Asia/Kolkata" }) + " IST";
  if (!otherTimeZone || otherTimeZone === "Asia/Kolkata" || otherTimeZone === "Asia/Calcutta") return ist;
  try {
    return `${ist} (${d.toLocaleString("en-US", { ...opts, timeZone: otherTimeZone, timeZoneName: "short" })})`;
  } catch (_) {
    return ist;
  }
}

/* How to log in, for the invite and approval emails. No password is ever
   emailed: accounts are created with a random one nobody knows, and each
   person sets their own through the "Set my password" button on login.html. */
export function loginInstructions(mail, sessionId) {
  return `Your link above records your own listening time, so please do not forward it. If you open the Akhand Path any other way, type ${mail} under the video to be counted.

You can also log in with ${mail} here: ${siteFilePath("login.html", sessionId ? `?session=${sessionId}` : "")}
First time, or forgot your password? Type your email there and press "Set my password", and we will email you a link to choose one.`;
}

/* The one invite email, used at approval, on resend and by Add Invitee. */
export async function sendInviteeInviteEmail(sessionId, session, { gname, mail }) {
  const start = session.start_at && session.start_at.toDate ? session.start_at.toDate() : new Date();
  const durationHours = session.duration_hours || DEFAULT_DURATION_HOURS;
  const samapti = new Date(start.getTime() + durationHours * 3600 * 1000);

  const text = `Dear ${gname},

Sat Sri Akaal!
Waheguru ji ka Khalsa, Waheguru ji ki Fateh!

You have been invited for Akhand Path. Please find below the details:

Path in the name of: ${session.name || ""} on occasion of ${session.purpose || ""}, sponsored by: ${session.sponsor || ""}

Aaramb / Start Date and Time: ${formatFullDateTimeForEmail(start, session.requester_timezone)}

Samapti / Planned Completion Date and Time: ${formatFullDateTimeForEmail(samapti, session.requester_timezone)}

Your personal link (no login needed): ${await personalLink(sessionId, mail)}

${loginInstructions(mail, sessionId)}

Akhand Paath is a deeply meaningful practice in Sikhism, far surpassing a mere religious ritual; it represents a profound spiritual journey, demonstrating their spiritual dedication.

Looking forward for your active participation in the Akhand Path.

Best regards,
${session.sponsor || ""}
Team – SikhsinIndia.com
Email: ${ADMIN_EMAIL}`;

  const res = await workerFetch({
    to: mail,
    subject: `You're invited — Akhand Path for ${session.name || ""}`,
    text,
    html: textToEmailHtml(text)
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Email send failed (HTTP ${res.status}) ${detail}`);
  }
}

/* Creates (or ensures) an invitee's Firebase Auth login, writes/updates their
   invitees/{emailKey} doc, and emails them the program details + login link.
   This is the ONE place that logic lives: both the "Approve" button on
   03-06-03-admin-akhand-path.html (auto-provisioning a sponsor's requested
   invitees) and the raw data editor's "Send Invites" action (re-running it
   later — e.g. for a program whose status/approved_at were set directly
   through the raw editor rather than by clicking Approve, which silently
   skips this step entirely and leaves it with zero real invitee accounts)
   call this same function, so there's exactly one invite email template and
   one account-creation path instead of two copies that can drift apart.
   Returns one {mail, ok, error?} result per invitee. */
export async function provisionInvitees(sessionId, session, invitees) {
  const results = [];
  for (const invitee of invitees) {
    const mail = (invitee.mail || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
      results.push({ mail, ok: false, error: "invalid email address" });
      continue;
    }
    const inviteeRef = doc(db, SESSIONS_COLLECTION, sessionId, "invitees", emailKey(mail));
    try {
      try {
        await createUserWithEmailAndPassword(provisioningAuth, mail, randomPassword());
      } catch (authErr) {
        if (authErr.code !== "auth/email-already-in-use") throw authErr;
      }

      const gname = invitee.gname || invitee.name || mail;
      await setDoc(inviteeRef, {
        name: invitee.name || gname, gname, mail, phone: invitee.phone || "",
        invited_at: serverTimestamp(), email_sent: false
      }, { merge: true });

      await sendInviteeInviteEmail(sessionId, session, { gname, mail });

      await updateDoc(inviteeRef, { email_sent: true });
      results.push({ mail, ok: true });
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      results.push({ mail, ok: false, error: message });
      try { await setDoc(inviteeRef, { email_error: message }, { merge: true }); } catch (_) { /* best effort */ }
    }
  }
  return results;
}

/** Returns the next sequential integer ID for a new program doc. */
export async function nextAkhandPathId() {
  const q = query(collection(db, SESSIONS_COLLECTION), orderBy("akhand_path_id", "desc"), limit(1));
  const snap = await getDocs(q);
  if (snap.empty) return 1;
  const top = snap.docs[0].data();
  return (Number(top.akhand_path_id) || 0) + 1;
}

/* A program's phase (scheduled/live/completed) is always COMPUTED live from
   start_at + duration_hours (see sync.js's computePosition) — the stored
   `status` field is never touched automatically, only by the admin's
   "End This Session Now" button. That leaves `status` reading "scheduled"
   forever on a program that's long since finished, which looks broken if
   you're looking at the raw Firestore data rather than a page that computes
   the phase itself. This lets any page that's already looking at a session
   opportunistically self-heal that field once it notices the program is
   over — safe to call repeatedly or from multiple viewers at once, since
   it's a no-op once status is already "ended". */
export async function markEndedIfComplete(sessionId, session, phase) {
  if (phase !== "completed" || !session) return;
  if (session.status === "ended" || session.status === "pending_approval" || session.status === "rejected") return;
  try {
    await updateDoc(doc(db, SESSIONS_COLLECTION, sessionId), { status: "ended", ended_at: serverTimestamp() });
  } catch (err) {
    console.error("Could not auto-mark session as ended:", err);
  }
}

/* Finds every program a given email is connected to — either as the sponsor
   (session.email) or as an invitee (a doc in that session's invitees
   subcollection, matched on its `mail` field since sponsor/invitee email
   casing isn't consistently normalized before being stored). Used by the
   "My Akhand Path" page so a logged-in sponsor/invitee only ever sees the
   program(s) they actually belong to — never the full public list, and
   never programs scheduled in parallel by someone else.
   Fetches the whole sessions collection and the whole "invitees" collection
   group and filters client-side, rather than a Firestore `where` query —
   deliberately, since a collection-group query with a filter needs a
   composite index Firestore won't create until you click a link in a
   console error the first time it runs, and both collections are small. */
export async function findMyPrograms(email) {
  const normalized = (email || "").trim().toLowerCase();
  if (!normalized) return [];

  const results = new Map();

  const sponsorSnap = await getDocs(collection(db, SESSIONS_COLLECTION));

  // Admins aren't necessarily a sponsor/invitee on every program, but should
  // still see all of them here (matching the admin session picker on
  // index.html), not just the ones they happen to be personally tied to.
  if (isAdminEmail(normalized)) {
    sponsorSnap.forEach((d) => {
      results.set(d.id, { id: d.id, data: d.data(), role: "admin" });
    });
    return Array.from(results.values());
  }

  sponsorSnap.forEach((d) => {
    if ((d.data().email || "").trim().toLowerCase() === normalized) {
      results.set(d.id, { id: d.id, data: d.data(), role: "sponsor" });
    }
  });

  const inviteeSnap = await getDocs(collectionGroup(db, "invitees"));
  for (const d of inviteeSnap.docs) {
    if ((d.data().mail || "").trim().toLowerCase() !== normalized) continue;
    const sessionId = d.ref.parent.parent.id;
    if (results.has(sessionId)) continue; // already matched as sponsor
    const sessionSnap = await getDoc(doc(db, SESSIONS_COLLECTION, sessionId));
    if (sessionSnap.exists()) {
      results.set(sessionId, { id: sessionId, data: sessionSnap.data(), role: "invitee" });
    }
  }

  return Array.from(results.values());
}
