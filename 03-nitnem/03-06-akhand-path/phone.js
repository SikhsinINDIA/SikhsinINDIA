/* Turns a phone number as people type it into the +countrycode form WhatsApp
   needs, or throws an Error saying what is wrong with it.
   A bare 10-digit Indian mobile gets +91, but only when `timeZone` is India
   or unknown: a US or UK number can look the same, and guessing would send
   the message to a stranger.
   scripts/send-akhand-path-reminders.js holds a copy: change both together. */
export function toWhatsAppNumber(raw, timeZone) {
  const typed = String(raw || "").trim();
  const bad = (why) => new Error(`The mobile number "${typed}" ${why}. Please write it with the country code, for example +91 98765 43210.`);
  const first = typed.split(/[,;\/\n]|\bor\b|\band\b/i).map((s) => s.trim()).find((s) => /\d/.test(s));
  if (!first) throw bad("has no digits");
  let d = first.replace(/\(0\)/g, "").replace(/[^0-9+]/g, "");
  const international = /^(\+|00)/.test(d);
  d = d.replace(/\+/g, "");
  if (international) d = d.replace(/^00/, "");
  const inIndia = !timeZone || /^Asia\/(Kolkata|Calcutta)$/.test(timeZone);
  if (!international) {
    if (/^0?[6-9]\d{9}$/.test(d)) {
      if (!inIndia) throw bad("has no country code");
      d = "91" + d.replace(/^0/, "");
    } else if (d.length <= 10 || d.startsWith("0")) {
      throw bad("has no country code");
    }
  }
  d = d.replace(/^910(?=[6-9]\d{9}$)/, "91");
  if (d.startsWith("0") || d.length < 8 || d.length > 15) throw bad("is not complete");
  if (d.startsWith("91") && !/^91[6-9]\d{9}$/.test(d)) throw bad("is not a valid Indian mobile number");
  return "+" + d;
}
