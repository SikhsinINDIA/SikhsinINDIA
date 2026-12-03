/* ──────────────────────────────────────────────────────────────
   Daily Sikh Inspiration (homepage band)
   Three cards: Today's Hukamnama, Today in Sikh History, Live Kirtan.
   The first two carry a line of today's text. That text is written
   straight into the page each morning by scripts/update-homepage-today.js
   (using the builders below), and this script refreshes it in the
   browser in case the page is a day old in someone's cache.

   History card: today's observance from the Sikh calendar (Firestore
   Calendar, the same data as the events bar) comes first, then the
   dated event from data/sikh-history.json, if there is one.
   ────────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  var FIRESTORE_QUERY_URL = 'https://firestore.googleapis.com/v1/projects/' +
    'sikhsinindia-67a6b/databases/(default)/documents:runQuery';
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function pad(n) { return String(n).padStart(2, '0'); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* today's date in India as {year, month (0-11), day, weekday} */
  function indiaToday(now) {
    var p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', year: 'numeric',
      month: 'numeric', day: 'numeric', weekday: 'long' }).formatToParts(now || new Date())
      .forEach(function (x) { p[x.type] = x.value; });
    return { year: +p.year, month: +p.month - 1, day: +p.day, weekday: p.weekday };
  }

  function longDate(t) {
    return t.weekday + ', ' + t.day + ' ' + MONTHS[t.month] + ' ' + t.year;
  }

  /* Calendar entries about the site itself (the monthly newsletter) are left out. */
  function isObservance(o) { return o && o.description && !/newsletter/i.test(o.description); }

  /* ── card bodies ── */

  function hukamnamaHtml(h) {
    if (!h || !h.verseGurmukhi) {
      return '<p class="dsi-meta">Today&rsquo;s Hukamnama from Sri Harmandir Sahib, Amritsar</p>' +
        '<a class="dsi-link" href="hukamnama.html">Read Today&rsquo;s Hukamnama &rarr;</a>';
    }
    var meta = [h.ang ? 'Ang ' + h.ang : '', h.writerEnglish || '', h.raagEnglish || '']
      .filter(Boolean).join(' &middot; ');
    return '<p class="dsi-meta">' + meta + '</p>' +
      '<p class="dsi-gurmukhi" lang="pa">' + esc(h.verseGurmukhi) + '</p>' +
      (h.verseTranslation ? '<p class="dsi-text">' + esc(h.verseTranslation) + '</p>' : '') +
      '<div class="dsi-foot">' +
        '<a class="dsi-link" href="hukamnama.html">Read in full &rarr;</a>' +
        '<span class="dsi-listen" data-date="' + esc(h.date || '') + '">' +
          '<button type="button" class="dsi-listen-btn" data-kind="hukamnama" aria-pressed="false">&#128266; Listen</button>' +
          '<button type="button" class="dsi-listen-btn" data-kind="katha" aria-pressed="false">Katha</button>' +
        '</span>' +
      '</div>';
  }

  /* ── Listen: SGPC's own recordings of the Hukamnama from Sri Harmandir
     Sahib and its Katha. Each day's file is named by date (DDMMYY); if it
     is missing, SGPC's "latest" file plays instead. ── */
  var SGPC_AUDIO = {
    hukamnama: {
      dated: function (d) { return 'https://hs.sgpc.net/hukamnamaaudio/SGPCNET' + d + '.mp3'; },
      latest: 'https://hs.sgpc.net/uploadhukamnama/hukamnama.mp3'
    },
    katha: {
      dated: function (d) { return 'https://hs.sgpc.net/kathaaudio/katha' + d + '.mp3'; },
      latest: 'https://hs.sgpc.net/uploadkatha/katha.mp3'
    }
  };
  function audioUrl(kind, isoDate) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || '');
    var a = SGPC_AUDIO[kind];
    return m ? a.dated(m[3] + m[2] + m[1].slice(2)) : a.latest;
  }
  function onListenClick(e) {
    var btn = e.target.closest && e.target.closest('.dsi-listen-btn');
    if (!btn) return;
    var row = btn.parentNode;
    var kind = btn.getAttribute('data-kind');
    var body = row.closest('.dsi-body') || row.parentNode;
    var player = body.querySelector('audio.dsi-player');
    if (player && player.getAttribute('data-kind') === kind) {
      if (player.paused) player.play(); else player.pause();
      return;
    }
    if (!player) {
      player = document.createElement('audio');
      player.className = 'dsi-player';
      player.controls = true;
      player.preload = 'none';
      (row.closest('.dsi-foot') || row).insertAdjacentElement('afterend', player);
    }
    var credit = body.querySelector('.dsi-player-credit');
    if (!credit) {
      credit = document.createElement('div');
      credit.className = 'dsi-player-credit';
      credit.textContent = 'Audio: SGPC, Sri Amritsar';
      player.insertAdjacentElement('afterend', credit);
    }
    player.setAttribute('data-kind', kind);
    player.setAttribute('aria-label', kind === 'katha' ? 'Katha of today\u2019s Hukamnama, from SGPC' : 'Today\u2019s Hukamnama audio from Sri Harmandir Sahib');
    player.onerror = function () {
      var latest = SGPC_AUDIO[kind].latest;
      if (player.src !== latest) { player.src = latest; player.play().catch(function () {}); }
    };
    player.src = audioUrl(kind, row.getAttribute('data-date'));
    player.play().catch(function () {});
    row.querySelectorAll('.dsi-listen-btn').forEach(function (b) {
      var on = b === btn;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  /* t: {year, month, day}; rec: record from sikh-history.json (or null);
     obs: [{category, description}] from the Sikh calendar */
  function historyHtml(t, rec, obs) {
    obs = (obs || []).filter(isObservance);
    var dated = rec && rec.anchored ? rec : null;
    var out = '';
    if (obs.length) {
      out += '<p class="dsi-meta">In the Sikh calendar today</p>' +
        obs.slice(0, 2).map(function (o) {
          return '<p class="dsi-headline">' +
            (o.category ? '<span class="dsi-chip">' + esc(o.category) + '</span> ' : '') +
            esc(o.description) + '</p>';
        }).join('');
      if (dated) {
        out += '<p class="dsi-text"><b>On this day' + (dated.year ? ' in ' + esc(dated.year) : '') +
          ':</b> ' + esc(dated.title) + '</p>';
      }
    } else if (dated) {
      out += '<p class="dsi-meta">On this day' + (dated.year ? ' in ' + esc(dated.year) : '') + '</p>' +
        '<p class="dsi-headline">' + esc(dated.title) + '</p>';
    } else {
      out += '<p class="dsi-meta">A day for reflection</p>' +
        '<p class="dsi-text">No dated event is recorded for today. Explore what happened on the days around it.</p>';
    }
    return out + '<a class="dsi-link" href="sikh-history/' + MONTHS[t.month].toLowerCase() + '-' + t.day +
      '.html">Read ' + t.day + ' ' + MONTHS[t.month].slice(0, 3) + ' in full &rarr;</a>';
  }

  /* the date written inside the history card's scroll graphic */
  function scrollDate(t) { return t.day + ' ' + MONTHS[t.month].slice(0, 3).toUpperCase(); }

  if (typeof module === 'object' && module.exports) {
    module.exports = { hukamnamaHtml: hukamnamaHtml, historyHtml: historyHtml,
      longDate: longDate, scrollDate: scrollDate, isObservance: isObservance };
    return;
  }

  /* ── browser: refresh the cards for today's date ── */

  function set(id, html) { var el = document.getElementById(id); if (el) el.innerHTML = html; }
  function setText(id, text) { var el = document.getElementById(id); if (el) el.textContent = text; }

  function todayObservances(t) {
    var start = new Date(t.year + '-' + pad(t.month + 1) + '-' + pad(t.day) + 'T00:00:00+05:30');
    var end = new Date(t.year + '-' + pad(t.month + 1) + '-' + pad(t.day) + 'T23:59:59+05:30');
    return fetch(FIRESTORE_QUERY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ structuredQuery: {
        from: [{ collectionId: 'Calendar' }],
        where: { compositeFilter: { op: 'AND', filters: [
          { fieldFilter: { field: { fieldPath: 'Date' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: start.toISOString() } } },
          { fieldFilter: { field: { fieldPath: 'Date' }, op: 'LESS_THAN_OR_EQUAL', value: { timestampValue: end.toISOString() } } }
        ] } },
        orderBy: [{ field: { fieldPath: 'Date' }, direction: 'ASCENDING' }]
      } })
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (rows) {
      return rows.filter(function (r) { return r.document; }).map(function (r) {
        var f = r.document.fields || {};
        return { category: (f.Category || {}).stringValue || '', description: (f.Description || {}).stringValue || '' };
      }).filter(isObservance);
    });
  }

  function start() {
    var band = document.getElementById('dailyInspiration');
    if (!band) return;
    band.addEventListener('click', onListenClick);
    var t = indiaToday();
    var key = t.year + '-' + pad(t.month + 1) + '-' + pad(t.day);
    if (band.getAttribute('data-date') === key) return; // the page already shows today

    setText('dsiDate', longDate(t));
    setText('dsiScrollDate', scrollDate(t));
    if (window.HUKAMNAMA && window.HUKAMNAMA.date === key) set('dsiHukamnama', hukamnamaHtml(window.HUKAMNAMA));

    var mmdd = pad(t.month + 1) + '-' + pad(t.day);
    Promise.all([
      fetch('data/sikh-history.json').then(function (r) { return r.json(); }),
      todayObservances(t).catch(function () { return []; })
    ]).then(function (res) {
      var rec = null;
      res[0].forEach(function (r) { if (r.date === mmdd) rec = r; });
      set('dsiHistory', historyHtml(t, rec, res[1]));
      band.setAttribute('data-date', key);
    }).catch(function (err) { console.error('Daily Sikh Inspiration:', err); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
