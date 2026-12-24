/* Safar-e-Shahadat section: marks today's stop on the road and opens pictures full size */
(function () {
  var now = new Date();
  if (now.getMonth() === 11) {
    document.querySelectorAll('.sf-road [data-dec="' + now.getDate() + '"]').forEach(function (li) { li.classList.add('now'); });
  }
  var cur = document.querySelector('.sf-nav [aria-current]');
  if (cur) cur.parentNode.scrollLeft = cur.offsetLeft - 40;

  var links = Array.prototype.slice.call(document.querySelectorAll('a[data-zoom]'));
  if (!links.length) return;
  var set = links, at = 0, last = null, box = document.createElement('div');
  box.className = 'sf-box';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Picture viewer');
  box.innerHTML = '<img alt=""><p aria-live="polite"></p><div><button type="button" data-a="p">Previous</button><button type="button" data-a="n">Next</button><a download>Download</a><button type="button" data-a="x">Close</button></div>';
  document.body.appendChild(box);
  var img = box.querySelector('img'), cap = box.querySelector('p'), dl = box.querySelector('a');
  function show(i) {
    at = (i + set.length) % set.length;
    var a = set[at];
    img.src = a.href; img.alt = a.dataset.cap;
    cap.textContent = a.dataset.cap + (set.length > 1 ? ' (' + (at + 1) + ' of ' + set.length + ')' : '');
    dl.href = a.href;
  }
  function close() { box.classList.remove('on'); document.body.style.overflow = ''; if (last) last.focus(); }
  links.forEach(function (a) {
    a.addEventListener('click', function (ev) {
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
      ev.preventDefault();
      var g = a.closest('.sf-gallery,.sf-road');
      set = g ? Array.prototype.slice.call(g.querySelectorAll('a[data-zoom]')) : [a];
      last = a; show(set.indexOf(a));
      box.querySelectorAll('[data-a=p],[data-a=n]').forEach(function (b) { b.hidden = set.length < 2; });
      box.classList.add('on'); document.body.style.overflow = 'hidden';
      box.querySelector('[data-a=x]').focus();
    });
  });
  box.addEventListener('click', function (ev) {
    var k = ev.target.dataset.a;
    if (k === 'p') show(at - 1); else if (k === 'n') show(at + 1); else if (k === 'x' || ev.target === box) close();
  });
  document.addEventListener('keydown', function (ev) {
    if (!box.classList.contains('on')) return;
    if (ev.key === 'Escape') close();
    else if (ev.key === 'ArrowLeft') show(at - 1);
    else if (ev.key === 'ArrowRight') show(at + 1);
    else if (ev.key === 'Tab') {
      var f = Array.prototype.filter.call(box.querySelectorAll('button,a'), function (x) { return !x.hidden; }), i = f.indexOf(document.activeElement);
      ev.preventDefault(); f[(i + (ev.shiftKey ? f.length - 1 : 1)) % f.length].focus();
    }
  });
})();
