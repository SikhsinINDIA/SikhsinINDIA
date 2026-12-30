/* Attendance without a login. Each sponsor/invitee has a personal link:
     index.html?session=<id>&me=<code>
   The code is a hash of the program id and their email, so no address ever
   appears in the link; index.html finds the person by working out the same
   code for everyone on the program's roster. The Worker's reminders build the
   same link (cloudflare-worker/src/index.js, personalCode) - keep both alike.
   This only says whose listening time to record. It is not a login and gives
   no access to anything. Kept free of imports so any page can use it. */
const SAVED_KEY = "akhandPathListener";

export const listenerKey = (email) => (email || "").trim().toLowerCase().replace(/[^a-z0-9@._-]/g, "_");

export async function personalCode(sessionId, email) {
  const bytes = new TextEncoder().encode(`${sessionId}:${listenerKey(email)}`);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The program link for one person; the plain link when there is no email. */
export async function personalLink(sessionId, email) {
  const dir = window.location.pathname.replace(/[^/]+$/, "");
  const base = `${window.location.origin}${dir}index.html?session=${encodeURIComponent(sessionId)}`;
  return (email || "").trim() ? `${base}&me=${await personalCode(sessionId, email)}` : base;
}

/** Finds who a personal link's code belongs to in a roster of {uid, name, email}. */
export async function personFromCode(sessionId, code, roster) {
  if (!code) return null;
  for (const p of roster) if ((await personalCode(sessionId, p.email)) === code) return p;
  return null;
}

/* The listener chosen on this device (email only), so they are asked once. */
export function savedListener() {
  try { return localStorage.getItem(SAVED_KEY) || ""; } catch (_) { return ""; }
}
export function saveListener(email) {
  try { email ? localStorage.setItem(SAVED_KEY, email) : localStorage.removeItem(SAVED_KEY); } catch (_) { /* private mode */ }
}
