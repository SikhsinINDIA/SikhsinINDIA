/* Who the Attendance Report should list: the sponsor plus the program's
   current invitees (the "invitees" subcollection, which the admin can add to
   and edit). Until a request is approved it has no invitee records yet, so
   the names typed into the request form are used instead. */
import { emailKey, buildExpectedRoster } from "./firebase.js";

export function currentRoster(session, invitees) {
  const requested = session ? buildExpectedRoster(session) : [];
  if (!invitees || !invitees.length) return requested;
  const sponsorKey = session && session.email ? emailKey(session.email.trim()) : null;
  return requested.filter((p) => p.uid === sponsorKey).slice(0, 1).concat(invitees
    .filter((inv) => inv.mail)
    .map((inv) => ({ uid: emailKey(inv.mail), name: inv.name || inv.gname || inv.mail, email: inv.mail })));
}
