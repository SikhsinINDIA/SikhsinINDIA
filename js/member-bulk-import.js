/* ──────────────────────────────────────────────────────────────
   Bulk member import rules for the sikhdatabaseindia directory,
   used by 00-index/01f-bulk-upload-members.html.

   Kept free of Firebase and the page itself so the rules can be read
   (and tested with Node) on their own.

   Each spreadsheet row has the seven Quick Field Editor fields:
     Name, GName, Email, Email_Correct, Country_Code, Mobile, Mobile_Correct

   Rules:
   - A blank Email gets a random placeholder address
     (noemail.<random>@sikhsinindia.invalid) and Email_Correct is forced to
     false, whatever the sheet says. ".invalid" is a reserved domain that can
     never receive mail, and the mailers only send to Email_Correct = true.
   - A blank Mobile gets a random 10-digit placeholder starting with 1 (no
     real Indian mobile starts with 1) and Mobile_Correct is forced to false.
   - Email_Correct / Mobile_Correct accept Yes/No, Y/N, True/False, 1/0;
     a blank cell means No.
   - Country_Code: blank means +91; digits get a leading "+".
   - GName blank → Name is used; Name blank → GName is used; both blank is
     an error.
   - Placeholders never clash with an existing member or another row.
   ────────────────────────────────────────────────────────────── */
(function (root) {
  'use strict';

  var FIELDS = ['Name', 'GName', 'Email', 'Email_Correct', 'Country_Code', 'Mobile', 'Mobile_Correct'];

  // Header text (lower-cased, letters and digits only) → field.
  var HEADER_ALIASES = {
    name: 'Name', fullname: 'Name', membername: 'Name',
    gname: 'GName', greetingname: 'GName', greeting: 'GName',
    email: 'Email', emailid: 'Email', emailaddress: 'Email', mail: 'Email',
    emailcorrect: 'Email_Correct', emailverified: 'Email_Correct', emailok: 'Email_Correct',
    countrycode: 'Country_Code', isd: 'Country_Code', isdcode: 'Country_Code',
    mobile: 'Mobile', mobileno: 'Mobile', mobilenumber: 'Mobile', phone: 'Mobile', phoneno: 'Mobile', phonenumber: 'Mobile', whatsapp: 'Mobile',
    mobilecorrect: 'Mobile_Correct', mobileverified: 'Mobile_Correct', mobileok: 'Mobile_Correct'
  };

  var PLACEHOLDER_EMAIL_DOMAIN = 'sikhsinindia.invalid';
  var DEFAULT_COUNTRY_CODE = '+91';

  function headerKey(h) {
    return String(h == null ? '' : h).toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  /* Maps each sheet column header to one of FIELDS. Returns
     { map: {originalHeader: field}, missing: [fields with no column] }. */
  function mapHeaders(headers) {
    var map = {};
    var found = {};
    (headers || []).forEach(function (h) {
      var field = HEADER_ALIASES[headerKey(h)];
      if (field && !found[field]) { map[h] = field; found[field] = true; }
    });
    var missing = FIELDS.filter(function (f) { return !found[f]; });
    return { map: map, missing: missing };
  }

  function cellText(v) {
    if (v == null) return '';
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
    return String(v).trim();
  }

  function parseBool(v) {
    if (v === true) return true;
    if (v === false || v == null) return false;
    if (typeof v === 'number') return v === 1;
    var s = String(v).trim().toLowerCase();
    return s === 'yes' || s === 'y' || s === 'true' || s === '1' || s === 't' || s === '✓' || s === '✔';
  }

  function normalizeEmail(v) { return String(v || '').trim().toLowerCase(); }
  function normalizeMobile(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }
  function isValidEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e); }

  function normalizeCountryCode(v) {
    var s = cellText(v).replace(/\s+/g, '');
    if (!s) return DEFAULT_COUNTRY_CODE;
    var digits = s.replace(/\D/g, '');
    return digits ? '+' + digits : DEFAULT_COUNTRY_CODE;
  }

  function randomString(len, alphabet, rng) {
    var out = '';
    for (var i = 0; i < len; i++) out += alphabet.charAt(Math.floor(rng() * alphabet.length));
    return out;
  }

  function makePlaceholderEmail(taken, rng) {
    for (;;) {
      var e = 'noemail.' + randomString(10, 'abcdefghijklmnopqrstuvwxyz0123456789', rng) + '@' + PLACEHOLDER_EMAIL_DOMAIN;
      if (!taken.has(e)) { taken.add(e); return e; }
    }
  }

  function makePlaceholderMobile(taken, rng) {
    for (;;) {
      var m = '1' + randomString(9, '0123456789', rng);
      if (!taken.has(m)) { taken.add(m); return m; }
    }
  }

  function isPlaceholderEmail(e) {
    return normalizeEmail(e).slice(-('@' + PLACEHOLDER_EMAIL_DOMAIN).length) === '@' + PLACEHOLDER_EMAIL_DOMAIN;
  }

  /* Builds the import plan.
     rows:     array of objects keyed by the sheet's own headers (SheetJS sheet_to_json)
     existing: array of {docId, Email, Mobile} for every member already stored
     options:  { updateExisting: bool, rng: function returning [0,1) }
     Returns an array, one entry per row:
       { rowNumber, action: 'new'|'update'|'skip'|'error', docId, data, notes: [], source }
     data holds exactly the seven fields (Mobile as a Number). */
  function buildPlan(rows, existing, options) {
    options = options || {};
    var rng = options.rng || Math.random;
    var headerInfo = mapHeaders(rows.length ? Object.keys(rows.reduce(function (acc, r) { return Object.assign(acc, r); }, {})) : []);
    var map = headerInfo.map;

    var existingByEmail = new Map();   // normalized email → docId
    var existingByMobile = new Map();  // digits → docId
    var existingMobileOf = new Map();  // docId → digits
    (existing || []).forEach(function (m) {
      var e = normalizeEmail(m.Email || m.docId);
      if (e) existingByEmail.set(e, m.docId);
      var idLower = normalizeEmail(m.docId);
      if (idLower && !existingByEmail.has(idLower)) existingByEmail.set(idLower, m.docId);
      var mob = normalizeMobile(m.Mobile);
      if (mob) { existingByMobile.set(mob, m.docId); existingMobileOf.set(m.docId, mob); }
    });

    var takenEmails = new Set(existingByEmail.keys());
    var takenMobiles = new Set(existingByMobile.keys());
    // Reserve every real email/mobile in the file first, so a placeholder
    // generated for an early row can never equal a real value in a later row.
    rows.forEach(function (r) {
      var rec = pick(r, map);
      var e = normalizeEmail(rec.Email);
      if (e) takenEmails.add(e);
      var mob = normalizeMobile(rec.Mobile);
      if (mob) takenMobiles.add(mob);
    });

    var seenEmails = new Map();   // email → first row number using it in this file
    var seenMobiles = new Map();

    return rows.map(function (r, i) {
      var rowNumber = i + 2; // row 1 is the header row
      var rec = pick(r, map);
      var notes = [];
      var name = cellText(rec.Name);
      var gname = cellText(rec.GName);
      var emailRaw = cellText(rec.Email);
      var mobileRaw = cellText(rec.Mobile);
      var emailCorrect = parseBool(rec.Email_Correct);
      var mobileCorrect = parseBool(rec.Mobile_Correct);
      var countryCode = normalizeCountryCode(rec.Country_Code);

      var entry = { rowNumber: rowNumber, action: 'new', docId: null, data: null, notes: notes, source: r };

      if (!name && !gname && !emailRaw && !mobileRaw) {
        entry.action = 'skip';
        notes.push('Empty row');
        return entry;
      }
      if (!name && !gname) {
        entry.action = 'error';
        notes.push('Name and GName are both blank');
        return entry;
      }
      if (!name) { name = gname; notes.push('Name blank — GName used'); }
      if (!gname) { gname = name; notes.push('GName blank — Name used'); }

      var email = normalizeEmail(emailRaw);
      if (!email) {
        email = makePlaceholderEmail(takenEmails, rng);
        emailCorrect = false;
        notes.push('Email blank — random email generated, Email_Correct = No');
      } else if (!isValidEmail(email)) {
        entry.action = 'error';
        notes.push('Email "' + emailRaw + '" is not a valid address');
        return entry;
      }

      var mobile = normalizeMobile(mobileRaw);
      var mobileWasBlank = !mobile;
      if (!mobile) {
        mobile = makePlaceholderMobile(takenMobiles, rng);
        mobileCorrect = false;
        notes.push('Mobile blank — random mobile generated, Mobile_Correct = No');
      } else if (mobile.length < 8) {
        entry.action = 'error';
        notes.push('Mobile "' + mobileRaw + '" has fewer than 8 digits');
        return entry;
      }

      if (seenEmails.has(email)) {
        entry.action = 'error';
        notes.push('Same email as row ' + seenEmails.get(email) + ' of this file');
        return entry;
      }
      if (seenMobiles.has(mobile)) {
        entry.action = 'error';
        notes.push('Same mobile as row ' + seenMobiles.get(mobile) + ' of this file');
        return entry;
      }

      var existingDocId = existingByEmail.get(email) || null;
      var mobileOwner = existingByMobile.get(mobile) || null;
      if (mobileOwner && mobileOwner !== existingDocId) {
        entry.action = 'error';
        notes.push('Mobile already belongs to member ' + mobileOwner);
        return entry;
      }

      seenEmails.set(email, rowNumber);
      seenMobiles.set(mobile, rowNumber);

      if (existingDocId) {
        entry.docId = existingDocId;
        if (options.updateExisting) {
          entry.action = 'update';
          notes.unshift('Already a member — these 7 fields will be updated');
        } else {
          entry.action = 'skip';
          notes.length = 0;
          notes.push('Already a member — skipped (tick "update" above to update instead)');
          return entry;
        }
      } else {
        entry.docId = email;
        entry.action = 'new';
      }

      entry.data = {
        Name: name,
        GName: gname,
        Email: email,
        Email_Correct: emailCorrect,
        Country_Code: countryCode,
        Mobile: Number(mobile),
        Mobile_Correct: mobileCorrect
      };
      // Updating a member who already has a mobile stored: a blank Mobile
      // cell must not replace their real number with a random one.
      if (entry.action === 'update' && mobileWasBlank && existingMobileOf.has(existingDocId)) {
        delete entry.data.Mobile;
        delete entry.data.Mobile_Correct;
        notes.splice(notes.indexOf('Mobile blank — random mobile generated, Mobile_Correct = No'), 1,
          'Mobile blank — stored mobile kept unchanged');
      }
      return entry;
    });
  }

  function pick(row, map) {
    var rec = {};
    Object.keys(row || {}).forEach(function (h) {
      var field = map[h];
      if (field && rec[field] === undefined) rec[field] = row[h];
    });
    return rec;
  }

  var api = {
    FIELDS: FIELDS,
    PLACEHOLDER_EMAIL_DOMAIN: PLACEHOLDER_EMAIL_DOMAIN,
    DEFAULT_COUNTRY_CODE: DEFAULT_COUNTRY_CODE,
    mapHeaders: mapHeaders,
    parseBool: parseBool,
    normalizeCountryCode: normalizeCountryCode,
    isPlaceholderEmail: isPlaceholderEmail,
    buildPlan: buildPlan
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MemberBulkImport = api;
})(this);
