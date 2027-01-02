/* Member login for Sehaj Path and Sukhmani Sahib (self paced).
   Needs firebase-app-compat and firebase-auth-compat, and initializeApp().
   Passwords are checked by the Worker (cloudflare-worker/src/path-members.js)
   and Firebase; this page never sees or stores anyone's record but the
   member's own. */
(function () {
  var API = 'https://sikhsinindia-email.sikhsinindia.workers.dev';
  var PASSWORD_PAGE = '/03-nitnem/path-password.html';
  var CODES = [['91', 'India'], ['971', 'UAE'], ['44', 'United Kingdom'], ['1', 'USA / Canada'], ['61', 'Australia'], ['64', 'New Zealand'],
    ['65', 'Singapore'], ['60', 'Malaysia'], ['966', 'Saudi Arabia'], ['965', 'Kuwait'], ['974', 'Qatar'], ['968', 'Oman'], ['973', 'Bahrain'],
    ['39', 'Italy'], ['49', 'Germany'], ['33', 'France'], ['34', 'Spain'], ['31', 'Netherlands'], ['32', 'Belgium'], ['351', 'Portugal'], ['43', 'Austria'],
    ['41', 'Switzerland'], ['46', 'Sweden'], ['47', 'Norway'], ['45', 'Denmark'], ['353', 'Ireland'], ['30', 'Greece'], ['254', 'Kenya'], ['27', 'South Africa'],
    ['66', 'Thailand'], ['852', 'Hong Kong'], ['63', 'Philippines'], ['92', 'Pakistan'], ['977', 'Nepal'], ['81', 'Japan'], ['', 'Other country']];

  var css = document.createElement('style');
  css.textContent =
    '.pm-hint{font-size:13px;line-height:1.5;color:#555;margin:5px 2px 0}.pm-hint b{color:#0d1b3e}' +
    '.pm-msg{display:none;border-radius:6px;padding:12px 14px;font-size:15px;line-height:1.5;background:#fdecea;color:#8c1d13;border:1px solid #f2b8b2}' +
    '.pm-msg.on{display:block}.pm-msg.ok{background:#e9f7ee;color:#14532d;border-color:#a9dcbc}' +
    '.pm-field label{display:block;font-weight:700;color:#0d1b3e;font-size:14px;margin-bottom:5px}' +
    '.pm-phone{display:flex;gap:8px}.pm-phone select{flex:0 0 46%;min-width:0;padding:12px 8px;font-size:15px;border:1px solid rgba(0,0,0,.15);border-radius:6px;background:#fff;color:#0d1b3e;font-family:inherit}.pm-phone input{flex:1;min-width:0}' +
    '.pm-link{background:none;border:0;padding:0;font:inherit;font-weight:700;text-decoration:underline;color:inherit;cursor:pointer}' +
    '.pm-session{display:inline-flex;gap:6px 14px;flex-wrap:wrap;justify-content:center;align-items:center;margin-left:10px;font-size:14px}' +
    '.pm-name{display:flex;gap:8px;flex-wrap:wrap;justify-content:center;width:100%}.pm-name input{width:210px;padding:8px 10px;border:1px solid #0d1b3e;border-radius:6px;font-size:15px}.pm-name button{padding:8px 14px;border:0;border-radius:6px;background:#0d1b3e;color:#fff;font-weight:700;cursor:pointer}' +
    '.btn-action[disabled]{opacity:.6;cursor:wait}';
  document.head.appendChild(css);

  function $(id) { return document.getElementById(id); }
  function call(action, body, token) {
    var headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    body = Object.assign({ action: action }, body);
    return fetch(API, { method: 'POST', headers: headers, body: JSON.stringify(body) }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again in a minute.');
        return j;
      });
    }, function () { throw new Error('Could not connect. Please check your internet connection and try again.'); });
  }
  function say(el, text, ok) { el.textContent = text || ''; el.className = 'pm-msg' + (text ? ' on' : '') + (ok ? ' ok' : ''); if (text && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); }
  function busy(btn, on, label) { if (!btn.dataset.label) btn.dataset.label = btn.textContent; btn.disabled = on; btn.textContent = on ? label : btn.dataset.label; }
  function ready() { return new Promise(function (ok) { var off = firebase.auth().onAuthStateChanged(function (u) { off(); ok(u); }); }); }
  function enter(s) { return firebase.auth().signInWithCustomToken(s.token); }
  function clearOld() { ['loggedInDocId', 'loggedInUserEmail', 'userMobile'].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} }); }

  // o: { path, next } — next is the player page.
  function loginPage(o) {
    var form = $('loginForm'), msg = $('pmMsg'), btn = form.querySelector('button[type=submit]');
    clearOld();
    $('pmForgot').href = PASSWORD_PAGE + '?path=' + o.path;
    ready().then(function (u) {
      if (!u || !u.email) return;
      var box = $('pmContinue'); box.className = 'pm-msg on ok';
      box.textContent = 'You are already logged in as ' + u.email + '. ';
      var a = document.createElement('a'); a.href = o.next; a.textContent = 'Continue your Path'; a.style.cssText = 'font-weight:700;color:inherit';
      box.appendChild(a);
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var id = $('identifier').value.trim(), pw = $('password').value;
      if (!id || !pw) { say(msg, 'Please enter your login name, email or mobile number, and your password.'); return; }
      say(msg); busy(btn, true, 'Logging in…');
      call('path_login', { path: o.path, identifier: id, password: pw }).then(enter).then(function () { location.href = o.next; })
        .catch(function (err) { busy(btn, false); say(msg, err.message); });
    });
  }

  function signupPage(o) {
    var form = $('signupForm'), msg = $('pmMsg'), btn = form.querySelector('button[type=submit]'), cc = $('country');
    CODES.forEach(function (c) { var op = document.createElement('option'); op.value = c[0]; op.textContent = c[0] ? c[1] + ' (+' + c[0] + ')' : c[1]; cc.appendChild(op); });
    try { if (/Dubai/.test(Intl.DateTimeFormat().resolvedOptions().timeZone)) cc.value = '971'; } catch (e) {}
    function hint() {
      $('phone').placeholder = cc.value ? 'Number without country code' : '+ country code and number';
      $('phoneHint').textContent = cc.value ? 'Choose your country, then type the number without the country code and without the first 0.' : 'Type the full number, starting with + and the country code. Example: +255 712345678';
    }
    cc.addEventListener('change', hint); hint();
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = $('loginName').value.trim().toLowerCase(), email = $('email').value.trim(), raw = $('phone').value.trim(), pw = $('password').value;
      var digits = raw.replace(/\D/g, ''), mobile;
      if (!/^[a-z][a-z0-9._-]{3,19}$/.test(name)) return say(msg, 'Login name: 4 to 20 characters, starting with a letter. Use only letters, numbers, dot, dash or underscore, with no spaces.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return say(msg, 'Please check your email address.');
      if (raw.charAt(0) === '+' || /^00/.test(digits)) mobile = digits.replace(/^00/, '');
      else if (!cc.value) return say(msg, 'Please type your mobile number starting with + and the country code.');
      else {
        digits = digits.replace(/^0+/, '');
        if (cc.value === '91' && digits.length === 12 && digits.indexOf('91') === 0) digits = digits.slice(2);
        if (cc.value === '971' && digits.length === 12 && digits.indexOf('971') === 0) digits = digits.slice(3);
        if (cc.value === '91' && digits.length !== 10) return say(msg, 'An Indian mobile number has 10 digits. Please check the number.');
        if (cc.value === '971' && digits.length !== 9) return say(msg, 'A UAE mobile number has 9 digits after +971, for example 50 123 4567. Please check the number.');
        mobile = cc.value + digits;
      }
      if (mobile.length < 8 || mobile.length > 15) return say(msg, 'Please check your mobile number and country.');
      if (pw.length < 8) return say(msg, 'Please choose a password of at least 8 characters.');
      if (pw !== $('password2').value) return say(msg, 'The two passwords are not the same. Please type them again.');
      say(msg); busy(btn, true, 'Creating your account…');
      call('path_signup', { path: o.path, loginName: name, email: email, mobile: mobile, password: pw }).then(enter).then(function () {
        say(msg, 'Your account is ready. Opening your Path…', true);
        setTimeout(function () { location.href = o.next; }, 900);
      }).catch(function (err) { busy(btn, false); say(msg, err.message); });
    });
  }

  function passwordPage() {
    var h = new URLSearchParams(location.hash.slice(1)), path = h.get('path') || new URLSearchParams(location.search).get('path'), code = h.get('code');
    if (path !== 'sukhmani') path = 'sehaj';
    var login = path === 'sukhmani' ? '/03-nitnem/03-05-Sukhmani-Sahib/sukhmani-sahib.html' : '/03-nitnem/03-04-Sehaj-Path/Sehaj-Path.html';
    var msg = $('pmMsg');
    Array.prototype.forEach.call(document.querySelectorAll('.pm-to-login'), function (a) { a.href = login; });
    var ask = $('forgotForm'), set = $('resetForm');
    ask.addEventListener('submit', function (e) {
      e.preventDefault();
      var id = $('identifier').value.trim(), btn = ask.querySelector('button[type=submit]');
      if (!id) return say(msg, 'Please enter your login name, email or mobile number.');
      say(msg); busy(btn, true, 'Sending…');
      call('path_forgot', { path: path, identifier: id }).then(function () {
        ask.style.display = 'none';
        say(msg, 'If we have an account for these details, a link to set a new password is on its way to its email address. Please check your inbox, and your Spam or Junk folder too. The link works once, for about one hour.', true);
      }).catch(function (err) { busy(btn, false); say(msg, err.message); });
    });
    if (!code) return;
    history.replaceState(null, '', location.pathname + '?path=' + path); // keep the one-time code out of history
    function dead() { set.style.display = 'none'; ask.style.display = 'flex'; $('pmTitle').textContent = 'Forgot Password'; say(msg, 'This link has expired or was already used. Please ask for a new one below.'); }
    ask.style.display = 'none';
    firebase.auth().verifyPasswordResetCode(code).then(function (email) {
      $('pmTitle').textContent = 'Set a New Password'; $('resetFor').textContent = email; set.style.display = 'flex';
    }, dead);
    set.addEventListener('submit', function (e) {
      e.preventDefault();
      var pw = $('password').value, btn = set.querySelector('button[type=submit]');
      if (pw.length < 8) return say(msg, 'Please choose a password of at least 8 characters.');
      if (pw !== $('password2').value) return say(msg, 'The two passwords are not the same. Please type them again.');
      say(msg); busy(btn, true, 'Saving…');
      firebase.auth().confirmPasswordReset(code, pw).then(function () {
        set.style.display = 'none';
        say(msg, 'Your new password is saved. You can now log in with it, using your login name, email or mobile number.', true);
      }, function (err) {
        busy(btn, false);
        if (/expired|invalid-action/.test(err.code || '')) dead(); else say(msg, 'The password could not be saved. Please try again.');
      });
    });
  }

  // For the player: resolves to the member's record id, or null for a guest.
  function openPath(o) {
    clearOld();
    var label = $('user-email'), bar = document.createElement('span'); bar.className = 'pm-session'; label.parentNode.appendChild(bar);
    return ready().then(function (u) {
      if (!u) {
        label.textContent = 'Guest';
        bar.innerHTML = '<a style="color:inherit;font-weight:700" href="' + o.login + '">Log in to save your place</a>';
        return null;
      }
      return u.getIdToken().then(function (t) { return call('path_open', { path: o.path }, t); }).then(function (s) {
        label.textContent = s.loginName || s.email;
        var out = document.createElement('button'); out.type = 'button'; out.className = 'pm-link'; out.textContent = 'Log out';
        out.onclick = function () {
          Promise.resolve(o.beforeLogout && o.beforeLogout()).catch(function () {}).then(function () { return firebase.auth().signOut(); }).then(function () { location.href = o.login; });
        };
        bar.appendChild(out);
        if (!s.loginName) nameForm(o, bar, label);
        return s.docId;
      });
    }).catch(function (err) {
      label.textContent = 'Not connected';
      bar.textContent = err.message;
      return null;
    });
  }

  function nameForm(o, bar, label) {
    var open = document.createElement('button'); open.type = 'button'; open.className = 'pm-link'; open.textContent = 'Choose a login name';
    bar.appendChild(open);
    open.onclick = function () {
      open.remove();
      var f = document.createElement('form'); f.className = 'pm-name';
      f.innerHTML = '<input maxlength="20" autocapitalize="none" autocomplete="username" aria-label="Login name" placeholder="Example: gurpreet.singh"><button>Save</button><span style="width:100%">4 to 20 letters or numbers, starting with a letter</span>';
      bar.appendChild(f); f.querySelector('input').focus();
      f.onsubmit = function (e) {
        e.preventDefault(); var note = f.querySelector('span'), b = f.querySelector('button'); b.disabled = true;
        firebase.auth().currentUser.getIdToken().then(function (t) { return call('path_login_name', { path: o.path, loginName: f.querySelector('input').value }, t); })
          .then(function (s) { label.textContent = s.loginName; f.remove(); }, function (err) { b.disabled = false; note.textContent = err.message; });
      };
    };
  }

  window.PathMembers = { loginPage: loginPage, signupPage: signupPage, passwordPage: passwordPage, openPath: openPath };
})();
