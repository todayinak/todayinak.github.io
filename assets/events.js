/* Today in AK: event search + filters, live "Today" labels and hiding of past listings, plus a List | Calendar layout.
   Progressive enhancement: without this file the page is the full list, grouped by type, with plain weekday + date
   labels and jump links. No frameworks, no tracking, no accounts.
   Outside requests (no keys, nothing about the visitor is sent): Anchorage temp from Open-Meteo, and planetary K-index from NOAA SWPC for the aurora dial.
   Saved events (hearts) live only in this browser's localStorage, as event ids + last date; never sent anywhere.
   All date math is Alaska time (America/Anchorage), whatever time zone the visitor's device is set to. */
(function () {
  if (!document.querySelector) return;
  var TZ = 'America/Anchorage', WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ---------- Alaska clock ----------
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  var fmt = null;
  try {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    if (!fmt.formatToParts) fmt = null;
  } catch (err) { fmt = null; }
  // Fallback when the browser has no time zone data: US rules, AKDT (UTC-8) from the 2nd Sunday of March 2 AM
  // to the 1st Sunday of November 2 AM, AKST (UTC-9) otherwise.
  function nthSunday(y, m, n) { var d = new Date(Date.UTC(y, m, 1)); return 1 + (7 - d.getUTCDay()) % 7 + 7 * (n - 1); }
  function akFallback(t) {
    var y = new Date(t).getUTCFullYear(),
        start = Date.UTC(y, 2, nthSunday(y, 2, 2), 2 + 9),     // 2 AM AKST = 11:00 UTC
        end = Date.UTC(y, 10, nthSunday(y, 10, 1), 2 + 8);     // 2 AM AKDT = 10:00 UTC
    var off = (t >= start && t < end) ? -8 : -9, a = new Date(t + off * 3600e3);
    return a.getUTCFullYear() + '-' + pad(a.getUTCMonth() + 1) + '-' + pad(a.getUTCDate()) + 'T' + pad(a.getUTCHours()) + ':' + pad(a.getUTCMinutes());
  }
  function akNow() {   // "YYYY-MM-DDTHH:MM" in Alaska time
    var t = Date.now();
    if (typeof window.__tiaTestNow === 'number') t = window.__tiaTestNow;   // headless tests only (set before load), never from the URL
    if (!fmt || window.__tiaTestNoIntl) return akFallback(t);
    var p = {}; fmt.formatToParts(new Date(t)).forEach(function (x) { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day + 'T' + (p.hour === '24' ? '00' : p.hour) + ':' + p.minute;
  }
  function addDays(iso, n) { var a = iso.split('-'), d = new Date(Date.UTC(+a[0], a[1] - 1, +a[2] + n)); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function ym(iso) { return (iso || '').slice(0, 7); }
  function label(iso) { var a = iso.split('-'), d = new Date(Date.UTC(+a[0], a[1] - 1, +a[2])); return WD[d.getUTCDay()] + ' ' + MO[d.getUTCMonth()] + ' ' + d.getUTCDate(); }
  // When a listing on day `iso` is over: its end time if listed (an end earlier than the start runs past midnight),
  // otherwise the end of that Alaska day, so start-time-only listings stay up all day.
  function endsAt(iso, start, end) {
    if (!end) return addDays(iso, 1) + 'T00:00';
    return (start && end <= start ? addDays(iso, 1) : iso) + 'T' + end;
  }

  // ---------- elements ----------
  var finder = document.getElementById('finder'), hasFinder = !!finder;
  var q = document.getElementById('evq'), day = document.getElementById('evday'), age = document.getElementById('evage'),
      free = document.getElementById('evfree'), count = document.getElementById('evcount'), none = document.getElementById('evnone'),
      done = document.getElementById('evdone'), from = document.getElementById('evfrom'),
      chips = hasFinder ? [].slice.call(finder.querySelectorAll('.chip')) : [], secs = [].slice.call(document.querySelectorAll('.evsec')),
      cards = [].slice.call(document.querySelectorAll('#events .card.ev')), runs = [].slice.call(document.querySelectorAll('#events li.run')),
      items = cards.concat(runs), running = document.getElementById('running'), jump = document.querySelector('.catnav'), cat = '', whenToday = false, todayISO = '';
  var region = '', REGION_KEY = 'tia-region',
      regionNav = document.getElementById('regions'),
      regionStatic = document.querySelector('.regions-static'),
      regionBtns = regionNav ? [].slice.call(regionNav.querySelectorAll('.chip[data-region]')) : [],
      regionShow = document.getElementById('region-showing'),
      regionEmpty = document.getElementById('region-empty'),
      regionEmptyName = document.getElementById('region-empty-name'),
      regionAllBtn = document.getElementById('region-all'),
      dayRoot = document.getElementById('evdays');
  var calView = false;
  var dayOpts = day ? [].slice.call(day.options).filter(function (o) { return o.value; }) : [];
  dayOpts.forEach(function (o) { o._label = o.textContent; });
  cards.forEach(function (el, i) {
    el._i = i; el._days = (el.getAttribute('data-days') || '').split(' ').filter(Boolean).sort();
    el._start = el.getAttribute('data-start') || ''; el._end = el.getAttribute('data-end') || '';
    var wd = el.querySelector('.pill.when .wd'); el._wd = wd; el._wdText = wd ? wd.textContent : '';
  });
  runs.forEach(function (el) { el._days = (el.getAttribute('data-days') || '').split(' ').filter(Boolean).sort(); });

  function norm(s) { return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, "'"); }
  items.forEach(function (el) {   // search text: title, venue, town, note (+ category/when for convenience)
    var parts = [].map.call(el.querySelectorAll('h4, .where, .note, .pill.cat, b, li.run > span'), function (n) { return n.textContent; });
    if (el.classList.contains('run')) parts.push(el.textContent);
    el._q = norm(parts.join(' '));
  });

  // ---------- time pass: Today/Tomorrow labels, hide what's over, keep date order ----------
  var lastKey = '';
  function timePass() {
    var now = akNow(), today = now.slice(0, 10), tomorrow = addDays(today, 1), yesterday = addDays(today, -1);
    cards.forEach(function (el) {
      var next = null;   // the listing's next date that isn't over yet
      var only = el.getAttribute('data-on');
      if (only) {
        if (endsAt(only, el._start, el._end) > now) next = only;
      } else {
        for (var i = 0; i < el._days.length; i++) if (endsAt(el._days[i], el._start, el._end) > now) { next = el._days[i]; break; }
      }
      el._past = !next; el._next = next || '';
      el.classList.toggle('is-today', next === today || next === yesterday);
      if (!el._wd) return;
      if (!next) { el._wd.textContent = el._wdText; el._wd.removeAttribute('title'); return; }
      var rel = next === today ? 'Today' : next === tomorrow ? 'Tomorrow' : next === yesterday ? 'Still on' : '';
      el._wd.textContent = rel ? rel + ' · ' + label(next) : label(next);   // e.g. "Today · Sun Oct 25"
      el._wd.setAttribute('title', label(next));
      el._wd.classList.toggle('rel', !!rel);
    });
    runs.forEach(function (el) { el._past = !el._days.length || el._days[el._days.length - 1] < today; });
    pruneSaved(today);
    // date order within each section: next upcoming date, then start time, then the original order
    secs.forEach(function (s) {
      if (calView) return;
      var grid = s.querySelector('.evgrid'); if (!grid) return;
      var list = [].slice.call(grid.querySelectorAll('.card.ev'));
      list.sort(function (a, b) { return a._next < b._next ? -1 : a._next > b._next ? 1 : a._start < b._start ? -1 : a._start > b._start ? 1 : a._i - b._i; });
      list.forEach(function (c) { grid.appendChild(c); });
    });
    // day filter: drop past days, name today/tomorrow
    dayOpts.forEach(function (o) {
      var past = o.value < today;
      if (past && day.value === o.value) day.value = '';
      o.hidden = o.disabled = past;
      o.textContent = o.value === today ? 'Today (' + o._label + ')' : o.value === tomorrow ? 'Tomorrow (' + o._label + ')' : o._label;
    });
    todayISO = today;
    updateChipCounts();
    if (from) {
      var firstLive = cards.filter(function (c) { return !c._past && regionOk(c); }).map(function (c) { return c._next; }).sort()[0];
      if (firstLive) from.textContent = label(firstLive);
    }
    trucks(now, today, tomorrow);
    lastKey = now;
  }

  // ---------- food trucks: Today/Tomorrow day headers, hide stops that are over ----------
  function trucks(now, today, tomorrow) {
    [].forEach.call(document.querySelectorAll('#trucks details.area'), function (area) {
      var shown = 0, firstVis = true;
      [].forEach.call(area.querySelectorAll('li.stop'), function (li) {
        var d = li.getAttribute('data-day');
        li.hidden = !d || endsAt(d, li.getAttribute('data-start'), li.getAttribute('data-end')) <= now || !regionOk(li);
        if (!li.hidden) shown++;
      });
      [].forEach.call(area.querySelectorAll('li.tday'), function (h) {
        var d = h.getAttribute('data-day'), n = h.nextElementSibling, any = false;
        while (n && n.classList.contains('stop')) { if (!n.hidden) any = true; n = n.nextElementSibling; }
        if (!h._label) h._label = h.textContent;
        h.hidden = !any;
        h.textContent = d === today ? 'Today · ' + h._label : d === tomorrow ? 'Tomorrow · ' + h._label : h._label;
        h.classList.toggle('firstvis', any && firstVis); if (any) firstVis = false;
      });
      var c = area.querySelector('summary .n'); if (c) c.textContent = shown === 0 ? 'none left' : shown === 1 ? '1 stop' : shown + ' stops';
      var msg = area.querySelector('.tdone'); if (msg) msg.hidden = shown > 0;
      area.hidden = shown === 0 && !!region;
    });
    var tre = document.getElementById('trucks-region-empty');
    if (tre) {
      var any = [].slice.call(document.querySelectorAll('#trucks li.stop')).some(function (li) { return !li.hidden; });
      var hasStops = !!document.querySelector('#trucks li.stop');
      tre.hidden = !region || !hasStops || any;
    }
  }

  // ---------- saved events (hearts): ids in localStorage on this device only, no account, nothing sent ----------
  var SKEY = 'tia-saved-v1', savedView = false, saved = loadSaved(),
      savedBtn = document.getElementById('evsaved'), savedN = document.getElementById('evsavedn'),
      nosaved = document.getElementById('evnosaved'), savedLink = document.getElementById('savedlink'),
      savedLinkN = document.getElementById('savedlinkn');
  function loadSaved() {   // { "<event id>": "<last date YYYY-MM-DD>" }
    try { var o = JSON.parse(localStorage.getItem(SKEY) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; }
    catch (err) { return {}; }
  }
  function storeSaved() { try { localStorage.setItem(SKEY, JSON.stringify(saved)); } catch (err) { /* private mode: keep it for this visit */ } }
  function savedCount() { return Object.keys(saved).length; }
  var byId = {};
  cards.forEach(function (el) { el._id = el.getAttribute('data-id') || ''; if (el._id) byId[el._id] = el; });
  // Past saved events drop off quietly: when their card is over, or (card gone from this week's page) after their last date.
  function pruneSaved(today) {
    var changed = false;
    Object.keys(saved).forEach(function (id) {
      var el = byId[id], last = typeof saved[id] === 'string' ? saved[id] : '';
      if (el ? el._past : (!last || last < today)) { delete saved[id]; changed = true; }
    });
    if (changed) storeSaved();
  }
  function updateSavedUI() {
    var n = savedCount();
    cards.forEach(function (el) {
      var h = el._heart; if (!h) return;
      var on = saved.hasOwnProperty(el._id);
      h.setAttribute('aria-pressed', String(on));
      h.setAttribute('aria-label', (on ? 'Saved: ' : 'Save: ') + el._title);
      h.title = on ? 'Saved — tap to remove' : 'Save this event';
      var lab = h.querySelector('.alabel'); if (lab) lab.textContent = on ? 'Saved' : 'Save';
    });
    if (savedN) savedN.textContent = n;
    if (savedLinkN) savedLinkN.textContent = n;
    if (savedLink) savedLink.hidden = !hasFinder || n === 0;
  }
  function toggleSaved(el) {
    if (saved.hasOwnProperty(el._id)) { delete saved[el._id]; toast('Removed from saved'); }
    else { saved[el._id] = el._days[el._days.length - 1] || el._next; toast('Saved to My saved events'); }
    storeSaved(); updateSavedUI();
    if (savedView) apply();
  }
  function setSavedView(on) { savedView = !!on; apply(); }
  window.addEventListener('storage', function (ev) { if (ev.key === SKEY) { saved = loadSaved(); updateSavedUI(); apply(); } });

  // ---------- small toast ("Link copied", "Saved") ----------
  var toastEl = document.getElementById('toast'), toastT = 0;
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg; toastEl.hidden = false; toastEl.classList.remove('show');
    void toastEl.offsetWidth; toastEl.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove('show'); toastT = setTimeout(function () { toastEl.hidden = true; }, 250); }, 2200);
  }

  // ---------- invite a friend: native share sheet on phones, copy link + toast elsewhere ----------
  var canon = document.querySelector('link[rel="canonical"]'), SITE = canon ? canon.href : location.href.split('#')[0];
  var MSG = 'Found this — free & fun things happening around Anchorage today 👉';
  function copyText(t) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t);
    return new Promise(function (ok, no) {
      var ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy') ? ok() : no(); } catch (err) { no(err); }
      document.body.removeChild(ta);
    });
  }
  var coarse = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  function share(title, text, url) {
    if (navigator.share && coarse) {
      navigator.share({ title: title, text: text, url: url }).catch(function () { /* closed the sheet: nothing to do */ });
      return;
    }
    copyText(text + ' ' + url).then(function () { toast('Link copied'); },
                                    function () { window.prompt('Copy this link:', url); });
  }
  var invite = document.getElementById('invite');
  if (invite) { invite.hidden = false; invite.addEventListener('click', function () { share('Today in AK', MSG, SITE); }); }

  // ---------- add to calendar: .ics built in the browser, Alaska time ----------
  function icsEsc(t) { return String(t).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1'); }
  function icsDT(iso, hhmm) { return iso.replace(/-/g, '') + 'T' + hhmm.replace(':', '') + '00'; }
  function plusMin(iso, hhmm, mins) {   // local wall-clock math, returns [iso, "HH:MM"]
    var t = hhmm.split(':'), m = +t[0] * 60 + +t[1] + mins, dd = Math.floor(m / 1440); m -= dd * 1440;
    return [addDays(iso, dd), pad(Math.floor(m / 60)) + ':' + pad(m % 60)];
  }
  var VTZ = ['BEGIN:VTIMEZONE', 'TZID:America/Anchorage',
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0900', 'TZOFFSETTO:-0800', 'TZNAME:AKDT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:-0800', 'TZOFFSETTO:-0900', 'TZNAME:AKST', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
    'END:VTIMEZONE'];
  function fold(line) { var out = []; while (line.length > 73) { out.push(line.slice(0, 73)); line = ' ' + line.slice(73); } out.push(line); return out.join('\r\n'); }
  function ics(el) {
    var day = el._calDay || el._next || el._days[0], st = el._start, en = el._end, L = [];
    var stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    L.push('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Today in AK//Events//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH');
    if (st) L = L.concat(VTZ);
    L.push('BEGIN:VEVENT', 'UID:' + el._id + '-' + day + '-todayinak.com', 'DTSTAMP:' + stamp);
    if (st) {
      var e2 = en ? [en <= st ? addDays(day, 1) : day, en] : plusMin(day, st, 120);   // no listed end: hold 2 hours
      L.push('DTSTART;TZID=America/Anchorage:' + icsDT(day, st), 'DTEND;TZID=America/Anchorage:' + icsDT(e2[0], e2[1]));
    } else {
      L.push('DTSTART;VALUE=DATE:' + day.replace(/-/g, ''), 'DTEND;VALUE=DATE:' + addDays(day, 1).replace(/-/g, ''));
    }
    L.push('SUMMARY:' + icsEsc(el._title), 'LOCATION:' + icsEsc(el._where + ', Alaska'),
      'DESCRIPTION:' + icsEsc(el._time + (en ? '' : ' (end time not listed)') + '. ' + el._price + '. Details: ' + el._url + ' · Found on Today in AK ' + SITE),
      'URL:' + el._url, 'END:VEVENT', 'END:VCALENDAR');
    return L.map(fold).join('\r\n') + '\r\n';
  }
  function download(el) {
    var blob = new Blob([ics(el)], { type: 'text/calendar;charset=utf-8' }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = el._id + '.ics'; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    toast('Calendar file downloaded');
  }

  // ---------- per-card buttons (added by JS, so the no-JS page stays one link per card) ----------
  var ICON = {
    heart: '<path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 4.5 6.7 4.5c2.1 0 3.6 1.2 4.4 2.5h1.8c.8-1.3 2.3-2.5 4.4-2.5 3.7 0 5.8 3.8 4.3 7.2C19.5 16.4 12 21 12 21z"/>',
    share: '<path d="M12 3v12M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
    cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4M12 13v5M9.5 15.5h5"/>'
  };
  function btn(cls, icon, text, aria) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'act ' + cls;
    b.setAttribute('aria-label', aria); b.title = aria;
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICON[icon] + '</svg><span class="alabel">' + text + '</span>';
    return b;
  }
  function enhanceCards() {
    cards.forEach(function (el) {
      if (!el._id) return;
      var h4 = el.querySelector('h4'), wh = el.querySelector('.where'), more = el.querySelector('a.more'), pr = el.querySelector('.meta .pill');
      el._title = h4 ? h4.textContent : ''; el._where = wh ? wh.textContent.replace(' · ', ', ') : '';
      el._url = more ? more.href : SITE; el._price = pr ? pr.textContent : '';
      var w = el.querySelector('.pill.when'); el._time = w ? w.textContent.replace(el._wdText, '').replace(/^\s*·\s*/, '') : '';
      var box = document.createElement('div'); box.className = 'acts';
      var hb = btn('heart', 'heart', 'Save', 'Save: ' + el._title);
      var sb = btn('share', 'share', 'Share', 'Share: ' + el._title);
      var cb = btn('cal', 'cal', 'Cal', 'Add to calendar: ' + el._title);
      hb.setAttribute('aria-pressed', 'false'); el._heart = hb;
      sb.addEventListener('click', function () {
        var when = ((el._calDay || el._next) ? label(el._calDay || el._next) : el._wdText) + (el._time ? ' · ' + el._time : '');
        share(el._title, 'Found this — ' + el._title + ', ' + when + ' at ' + el._where + ' 👉', SITE + '#ev-' + el._id);
      });
      cb.addEventListener('click', function () { download(el); });
      hb.addEventListener('click', function () { toggleSaved(el); });
      box.appendChild(hb); box.appendChild(sb); box.appendChild(cb);
      var meta = el.querySelector('.pills.meta');
      if (meta && more) meta.insertBefore(box, more);   // Save / Share / Cal sit next to Event details
      else el.appendChild(box);
      el.classList.add('has-acts');
    });
  }
  // Shared event links (todayinak.com/#ev-<id>) scroll to that card and give it a short glow
  function evFromHash() {
    var m = /^#ev-([a-z0-9-]+)$/.exec(location.hash), el = m && byId[m[1]];
    if (!el) return;
    if (calView && el._days && el._days.length) {
      var jump = el._next || el._days[0], i;
      for (i = 0; i < el._days.length; i++) if (el._days[i] >= todayISO) { jump = el._days[i]; break; }
      calSel = jump; calMonth = ym(calSel); apply();
    }
    if (el.hidden) return;
    el.scrollIntoView({ block: 'center' }); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }

  // ---------- header dial: Anchorage temp (Open-Meteo) + moon phase + aurora chance (NOAA SWPC planetary Kp) ----------
  var dialEl = document.getElementById('dial'), dTemp = document.getElementById('dialtemp'), dSep = document.getElementById('dialsep'),
      dMoon = document.getElementById('dialmoon'), dAurora = document.getElementById('dialaurora'),
      dAuroraSep = document.getElementById('dialaurorasep'), lastMoon = '', lastKpKey = '';
  var PHASES = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  function moonSvg(p) {   // p: 0 new … .5 full … 1 new; lit side drawn as seen from the northern hemisphere
    var r = 9, c = Math.cos(2 * Math.PI * p), rx = Math.abs(c) * r, wax = p < 0.5, k = (1 - c) / 2;
    var lit = k < 0.03 ? '' : k > 0.97 ? '<circle cx="12" cy="12" r="9" class="lit"/>' :
      '<path class="lit" d="M12 3A9 9 0 0 ' + (wax ? 1 : 0) + ' 12 21A' + rx.toFixed(2) + ' 9 0 0 ' + (wax ? (c > 0 ? 0 : 1) : (c < 0 ? 0 : 1)) + ' 12 3Z"/>';
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" class="dark"/>' + lit + '</svg>';
  }
  function moon() {
    if (!dialEl) return;
    var t = typeof window.__tiaTestNow === 'number' ? window.__tiaTestNow : Date.now(), now = akNow(), today = now.slice(0, 10);
    var off = Date.parse(now + ':00Z') - Math.floor(t / 60000) * 60000;          // Alaska offset from UTC, in ms
    var when = now.slice(11) >= '22:00' ? t : Date.parse(today + 'T22:00:00Z') - off;   // "tonight" = 10 PM Alaska (or now if later)
    var SYN = 29.530588853, age = ((when - Date.UTC(2000, 0, 6, 18, 14)) / 864e5) % SYN; if (age < 0) age += SYN;
    var p = age / SYN, idx = Math.floor(p * 8 + 0.5) % 8, key = idx + ':' + Math.round(p * 100);
    if (key === lastMoon) return; lastMoon = key;
    dMoon.innerHTML = moonSvg(p) + '<span>' + PHASES[idx] + ' tonight</span>';
    dMoon.title = PHASES[idx] + ', about ' + Math.round((1 - Math.cos(2 * Math.PI * p)) * 50) + '% lit';
    dialEl.hidden = false;
  }
  function kpLevel(kp) {
    if (kp >= 5) return { level: 'high', label: 'High' };
    if (kp >= 3) return { level: 'moderate', label: 'Moderate' };
    return { level: 'low', label: 'Low' };
  }
  function setAurora(kp) {
    if (!dAurora) return;
    var k = Math.round(Number(kp) * 10) / 10;
    if (!isFinite(k)) throw 0;
    var info = kpLevel(k), key = info.level + ':' + k;
    if (key === lastKpKey) return; lastKpKey = key;
    dAurora.setAttribute('data-level', info.level);
    dAurora.innerHTML = '<span class="dot" aria-hidden="true"></span><span>Aurora ' + info.label + ' · Kp ' + (Number.isInteger(k) ? k : k.toFixed(1)) + '</span>';
    dAurora.title = 'Anchorage aurora chance (planetary Kp ' + k + ') from NOAA SWPC. Low < 3, Moderate 3–4, High 5+.';
    dAurora.hidden = false;
    if (dAuroraSep) dAuroraSep.hidden = false;
  }
  function hideAurora() {
    if (dAurora) dAurora.hidden = true;
    if (dAuroraSep) dAuroraSep.hidden = true;
    lastKpKey = '';
  }
  function dial() {
    moon();
    if (!dialEl || !window.fetch || window.__tiaNoWeather) return;
    var ctl = window.AbortController ? new AbortController() : null, to = setTimeout(function () { if (ctl) ctl.abort(); }, 8000);
    var opts = { signal: ctl ? ctl.signal : undefined, credentials: 'omit', referrerPolicy: 'no-referrer' };
    fetch('https://api.open-meteo.com/v1/forecast?latitude=61.2181&longitude=-149.9003&current=temperature_2m&temperature_unit=fahrenheit&timezone=America%2FAnchorage', opts)
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (j) {
        var v = j && j.current && j.current.temperature_2m; if (typeof v !== 'number' || !isFinite(v)) throw 0;
        dTemp.textContent = 'Anchorage ' + Math.round(v) + '°F'; dTemp.hidden = dSep.hidden = false;
      })
      .catch(function () { dTemp.hidden = dSep.hidden = true; });   // quietly hide the temperature; the moon stays
    // Planetary K-index (NOAA SWPC). Prefer 1-minute estimated series; fall back to 3-hour product.
    fetch('https://services.swpc.noaa.gov/json/planetary_k_index_1m.json', opts)
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (rows) {
        var last = Array.isArray(rows) && rows.length ? rows[rows.length - 1] : null;
        var kp = last && (last.kp_index != null ? last.kp_index : last.estimated_kp);
        if (kp == null) throw 0;
        setAurora(kp);
      })
      .catch(function () {
        return fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json', opts)
          .then(function (r) { if (!r.ok) throw 0; return r.json(); })
          .then(function (rows) {
            // product JSON: [header, ...rows]; each data row is [time_tag, Kp, a_running, station_count]
            if (!Array.isArray(rows) || rows.length < 2) throw 0;
            var last = rows[rows.length - 1], kp = Array.isArray(last) ? Number(last[1]) : (last && last.Kp);
            if (kp == null || !isFinite(kp)) throw 0;
            setAurora(kp);
          });
      })
      .catch(function () { hideAurora(); })   // graceful: hide aurora segment; temp/moon keep working
      .then(function () { clearTimeout(to); });
  }


  // ---------- calendar view (month grid in Alaska time; a day's cards sit below the grid) ----------
  var calSel = '', calMonth = '',
      calBox = document.getElementById('evcal'),
      calGrid = document.getElementById('evcal-grid'),
      calWd = document.getElementById('evcal-wd'),
      calMonthEl = document.getElementById('evcal-month'),
      calList = document.getElementById('evcal-daylist'),
      calRuns = document.getElementById('evcal-runs'),
      calHead = document.getElementById('evcal-dayhead'),
      calEmpty = document.getElementById('evcal-empty'),
      calPrev = document.getElementById('evcal-prev'),
      calNext = document.getElementById('evcal-next'),
      calTodayBtn = document.getElementById('evcal-goto-today'),
      viewListBtn = document.getElementById('evview-list'),
      viewCalBtn = document.getElementById('evview-cal');
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
      WDLONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  cards.forEach(function (el) { el._home = el.parentNode; });
  runs.forEach(function (el) {
    el._home = el.parentNode;
    el._id = el.getAttribute('data-id') || '';
    el._start = el.getAttribute('data-start') || '';
    el._end = el.getAttribute('data-end') || '';
    var rb = el.querySelector('b'), ra = el.querySelector('a.more'), rs = el.querySelector('span');
    el._title = rb ? rb.textContent : '';
    el._url = ra ? ra.href : SITE;
    el._where = ''; el._time = ''; el._price = '';
    if (rs) {
      var bits = rs.textContent.split(' · ');
      el._time = bits[0] || '';
      el._price = bits.length ? bits[bits.length - 1] : '';
      el._where = bits.slice(1, Math.max(1, bits.length - 1)).join(' · ');
    }
    if (el._id && !byId[el._id]) byId[el._id] = el;
  });
  function monthLabel(yymm) { var a = (yymm || '').split('-'); return MONTHS[+a[1] - 1] + ' ' + a[0]; }
  function longDay(iso) {
    var a = iso.split('-'), d = new Date(Date.UTC(+a[0], a[1] - 1, +a[2]));
    return WDLONG[d.getUTCDay()] + ', ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear();
  }
  function shiftMonth(yymm, n) {
    var a = (yymm || '').split('-'), d = new Date(Date.UTC(+a[0], +a[1] - 1 + n, 1));
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1);
  }
  function monthRange() {
    var min = todayISO ? ym(todayISO) : '', max = min;
    items.forEach(function (el) {
      el._days.forEach(function (d) {
        var m = ym(d);
        if (!min || m < min) min = m;
        if (!max || m > max) max = m;
      });
    });
    return [min, max];
  }
  function calFilters(el) {
    var words = hasFinder ? norm(q.value).trim().split(/\s+/).filter(Boolean) : [],
        a = hasFinder ? age.value : '', f = hasFinder && free.checked, sv = savedView;
    return (!cat || el.getAttribute('data-sec') === cat) &&
           regionOk(el) &&
           (!a || el.getAttribute('data-age') === a) &&
           (!f || el.hasAttribute('data-free')) &&
           (!sv || (!!el._id && saved.hasOwnProperty(el._id))) &&
           words.every(function (w) { return el._q.indexOf(w) > -1; });
  }
  function restoreHomes() {
    items.forEach(function (el) {
      el._calDay = '';
      if (el._home && el.parentNode !== el._home) el._home.appendChild(el);
    });
  }
  function setCardDayLabel(el, iso) {
    if (!el._wd) { el._calDay = iso; return; }
    var tomorrow = addDays(todayISO, 1), yesterday = addDays(todayISO, -1);
    var rel = iso === todayISO ? 'Today' : iso === tomorrow ? 'Tomorrow' : iso === yesterday ? 'Still on' : '';
    el._wd.textContent = rel ? rel + ' · ' + label(iso) : label(iso);
    el._wd.setAttribute('title', label(iso));
    el._wd.classList.toggle('rel', !!rel);
    el.classList.toggle('is-today', iso === todayISO || iso === yesterday);
    el._calDay = iso;
  }
  function ensureRunActs(el) {
    if (!el._id || el._heart) return;
    var box = document.createElement('div'); box.className = 'acts';
    var hb = btn('heart', 'heart', 'Save', 'Save: ' + el._title);
    var sb = btn('share', 'share', 'Share', 'Share: ' + el._title);
    var cb = btn('cal', 'cal', 'Cal', 'Add to calendar: ' + el._title);
    hb.setAttribute('aria-pressed', 'false'); el._heart = hb;
    sb.addEventListener('click', function () {
      var when = (el._calDay ? label(el._calDay) : '') + (el._time ? (el._calDay ? ' · ' : '') + el._time : '');
      share(el._title, 'Found this — ' + el._title + ', ' + when + ' at ' + el._where + ' 👉', SITE + '#ev-' + el._id);
    });
    cb.addEventListener('click', function () { download(el); });
    hb.addEventListener('click', function () { toggleSaved(el); });
    box.appendChild(hb); box.appendChild(sb); box.appendChild(cb);
    el.appendChild(box);
    el.classList.add('has-acts');
  }
  function countOn(iso) {
    var n = 0;
    items.forEach(function (el) { if (el._days.indexOf(iso) > -1 && calFilters(el)) n++; });
    return n;
  }
  function nextDayWithEvents(fromIso) {
    var days = [];
    items.forEach(function (el) {
      if (!calFilters(el)) return;
      el._days.forEach(function (d) { if (d >= fromIso) days.push(d); });
    });
    days.sort();
    return days[0] || fromIso;
  }
  function setView(mode) {
    var next = mode === 'cal';
    if (next === calView) { if (calView) apply(); return; }
    calView = next;
    if (viewListBtn) viewListBtn.setAttribute('aria-pressed', String(!calView));
    if (viewCalBtn) viewCalBtn.setAttribute('aria-pressed', String(calView));
    if (calView) {
      if (!todayISO) todayISO = akNow().slice(0, 10);
      if (!calSel) calSel = countOn(todayISO) ? todayISO : nextDayWithEvents(todayISO);
      calMonth = ym(calSel);
    } else {
      restoreHomes();
      timePass();
    }
    apply();
  }
  function goMonth(yymm) {
    var b = monthRange();
    if (b[0] && yymm < b[0]) yymm = b[0];
    if (b[1] && yymm > b[1]) yymm = b[1];
    calMonth = yymm;
    if (ym(calSel) !== calMonth) {
      if (todayISO && ym(todayISO) === calMonth) calSel = todayISO;
      else {
        var last = new Date(Date.UTC(+calMonth.slice(0, 4), +calMonth.slice(5, 7), 0)).getUTCDate(), i, found = '';
        for (i = 1; i <= last; i++) {
          var iso = calMonth + '-' + pad(i);
          if (countOn(iso)) { found = iso; break; }
        }
        calSel = found || (calMonth + '-01');
      }
    }
    apply();
  }
  function selectDay(iso) { calSel = iso; calMonth = ym(iso); apply(); }
  function paintWeekdays() {
    if (!calWd || calWd.childNodes.length) return;
    WD.forEach(function (w, i) {
      var s = document.createElement('span');
      s.textContent = w;
      s.title = WDLONG[i];
      calWd.appendChild(s);
    });
  }
  function dayCell(iso) {
    var cell = document.createElement('div');
    cell.setAttribute('role', 'gridcell');
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'evcal-day';
    b.setAttribute('data-day', iso);
    var nEv = countOn(iso), out = ym(iso) !== calMonth, past = iso < todayISO, isToday = iso === todayISO, sel = iso === calSel;
    if (out) b.classList.add('is-out');
    if (past) b.classList.add('is-past');
    if (isToday) { b.classList.add('is-today'); b.setAttribute('aria-current', 'date'); }
    b.setAttribute('aria-pressed', String(sel));
    var lab = longDay(iso);
    if (isToday) lab += ', today';
    if (sel) lab += ', selected';
    lab += nEv === 0 ? ', no events' : (nEv === 1 ? ', 1 event' : ', ' + nEv + ' events');
    b.setAttribute('aria-label', lab);
    var num = document.createElement('span'); num.className = 'num'; num.textContent = String(+iso.slice(8));
    var marks = document.createElement('span'); marks.className = 'marks'; marks.setAttribute('aria-hidden', 'true');
    if (nEv > 0 && nEv <= 3) {
      var j;
      for (j = 0; j < nEv; j++) { var dot = document.createElement('span'); dot.className = 'dot'; marks.appendChild(dot); }
    } else if (nEv > 3) {
      var ct = document.createElement('span'); ct.className = 'n'; ct.textContent = String(nEv); marks.appendChild(ct);
    }
    b.appendChild(num); b.appendChild(marks);
    b.addEventListener('click', function () { selectDay(iso); });
    cell.appendChild(b);
    return cell;
  }
  function focusDay(iso) {
    if (!calGrid) return false;
    var b = calGrid.querySelector('[data-day="' + iso + '"]');
    if (b) { b.focus(); return true; }
    return false;
  }
  function onGridKey(ev) {
    var btn = ev.target.closest && ev.target.closest('[data-day]');
    if (!btn) return;
    var iso = btn.getAttribute('data-day'), next = null, last;
    if (ev.key === 'ArrowLeft') next = addDays(iso, -1);
    else if (ev.key === 'ArrowRight') next = addDays(iso, 1);
    else if (ev.key === 'ArrowUp') next = addDays(iso, -7);
    else if (ev.key === 'ArrowDown') next = addDays(iso, 7);
    else if (ev.key === 'Home') next = iso.slice(0, 8) + '01';
    else if (ev.key === 'End') {
      last = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7), 0)).getUTCDate();
      next = iso.slice(0, 8) + pad(last);
    } else if (ev.key === 'PageUp') { ev.preventDefault(); goMonth(shiftMonth(calMonth, -1)); focusDay(calSel); return; }
    else if (ev.key === 'PageDown') { ev.preventDefault(); goMonth(shiftMonth(calMonth, 1)); focusDay(calSel); return; }
    if (!next) return;
    ev.preventDefault();
    var bds = monthRange();
    if (bds[0] && ym(next) < bds[0]) return;
    if (bds[1] && ym(next) > bds[1]) return;
    if (!focusDay(next)) { calMonth = ym(next); apply(); focusDay(next); }
  }
  function renderCal() {
    if (!calBox || !calGrid) return;
    paintWeekdays();
    if (!todayISO) todayISO = akNow().slice(0, 10);
    if (!calSel) calSel = todayISO;
    if (!calMonth) calMonth = ym(calSel);
    var bounds = monthRange();
    if (calPrev) calPrev.disabled = !!(bounds[0] && calMonth <= bounds[0]);
    if (calNext) calNext.disabled = !!(bounds[1] && calMonth >= bounds[1]);
    if (calMonthEl) calMonthEl.textContent = monthLabel(calMonth);
    if (calTodayBtn) calTodayBtn.hidden = !(calSel !== todayISO || calMonth !== ym(todayISO));
    var y = +calMonth.slice(0, 4), mo = +calMonth.slice(5, 7);
    var startIso = addDays(calMonth + '-01', -(new Date(Date.UTC(y, mo - 1, 1)).getUTCDay()));
    calGrid.innerHTML = '';
    var r, c, iso, row, inMonth;
    for (r = 0; r < 6; r++) {
      row = document.createElement('div');
      row.setAttribute('role', 'row');
      inMonth = false;
      for (c = 0; c < 7; c++) {
        iso = addDays(startIso, r * 7 + c);
        if (ym(iso) === calMonth) inMonth = true;
        row.appendChild(dayCell(iso));
      }
      if (r > 0 && !inMonth) continue;
      calGrid.appendChild(row);
    }
    secs.forEach(function (s) { s.hidden = true; });
    if (dayRoot) dayRoot.hidden = true;
    if (running) running.hidden = true;
    calBox.hidden = false;
    var featuredIdsCal = {};
    items.forEach(function (el) {
      if (el.closest && el.closest('.featured-band')) featuredIdsCal[el.getAttribute('data-id') || ''] = true;
    });
    var dayItems = items.filter(function (el) {
      if (el._days.indexOf(calSel) === -1 || !calFilters(el)) return false;
      if (!(el.closest && el.closest('.featured-band')) && featuredIdsCal[el.getAttribute('data-id') || '']) return false;
      return true;
    });
    dayItems.sort(function (a, b) {
      var af = a.classList.contains('featured-card') ? 0 : 1, bf = b.classList.contains('featured-card') ? 0 : 1;
      if (af !== bf) return af - bf;
      var as = a._start || '99:99', bs = b._start || '99:99';
      if (as !== bs) return as < bs ? -1 : 1;
      var at = (a._title || '').toLowerCase(), bt = (b._title || '').toLowerCase();
      return at < bt ? -1 : at > bt ? 1 : 0;
    });
    items.forEach(function (el) {
      if (dayItems.indexOf(el) === -1) {
        el._calDay = '';
        if (el._home && el.parentNode !== el._home) el._home.appendChild(el);
        el.hidden = true;
      }
    });
    dayItems.forEach(function (el) {
      el.hidden = false;
      el._calDay = calSel;
      if (el.classList.contains('run')) {
        ensureRunActs(el);
        if (calRuns) calRuns.appendChild(el);
      } else {
        setCardDayLabel(el, calSel);
        if (calList) calList.appendChild(el);
      }
    });
    updateSavedUI();
    var n = dayItems.length;
    if (calHead) calHead.innerHTML = longDay(calSel) + (n ? ' <span class="n">' + n + (n === 1 ? ' event' : ' events') + '</span>' : '');
    if (calEmpty) calEmpty.hidden = n !== 0;
    if (none) none.hidden = true;
    if (done) done.hidden = true;
    if (nosaved) nosaved.hidden = !(savedView && savedCount() === 0);
    if (savedView && savedCount() === 0 && calEmpty) calEmpty.hidden = true;
    if (hasFinder) {
      chips.forEach(function (c) {
        if (c.getAttribute('data-when') === 'today') c.setAttribute('aria-pressed', String(whenToday));
        else if (c.getAttribute('data-sec') === '') c.setAttribute('aria-pressed', String(cat === '' && !whenToday));
        else c.setAttribute('aria-pressed', String(c.getAttribute('data-sec') === cat));
      });
      if (savedBtn) savedBtn.setAttribute('aria-pressed', String(savedView));
      if (count) {
        if (savedView && savedCount() === 0) count.textContent = '';
        else count.textContent = n === 0 ? 'No events on ' + label(calSel)
                              : n === 1 ? '1 event on ' + label(calSel)
                                        : n + ' events on ' + label(calSel);
      }
    }
  }
  function bindCal() {
    if (viewListBtn) viewListBtn.addEventListener('click', function () { setView('list'); });
    if (viewCalBtn) viewCalBtn.addEventListener('click', function () { setView('cal'); });
    if (calPrev) calPrev.addEventListener('click', function () { goMonth(shiftMonth(calMonth || ym(todayISO), -1)); });
    if (calNext) calNext.addEventListener('click', function () { goMonth(shiftMonth(calMonth || ym(todayISO), 1)); });
    if (calTodayBtn) calTodayBtn.addEventListener('click', function () { calSel = todayISO; calMonth = ym(todayISO); apply(); });
    if (calGrid) calGrid.addEventListener('keydown', onGridKey);
    var views = document.getElementById('evviews');
    if (views) views.addEventListener('keydown', function (ev) {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault();
      setView(ev.key === 'ArrowLeft' ? 'list' : 'cal');
      (calView ? viewCalBtn : viewListBtn).focus();
    });
  }


  // ---------- region filter + day-grouped list (Today first, Alaska time) ----------
  function regionOk(el) {
    if (!region) return true;
    if (el.getAttribute('data-region') === region) return true;
    var multi = (el.getAttribute('data-regions') || '').split(/\s+/).filter(Boolean);
    return multi.indexOf(region) !== -1;
  }
  function canonicalRegion(raw) {
    if (raw == null) return null;
    var t = String(raw).toLowerCase().replace(/_/g, '-').trim();
    if (!t || t === 'all' || t === 'alaska' || t === 'all-alaska' || t === 'allalaska') return '';
    var aliases = {
      'anc': 'anchorage', 'matsu': 'mat-su', 'mat-su-valley': 'mat-su', 'matanuska': 'mat-su',
      'palmer': 'mat-su', 'wasilla': 'mat-su', 'eagleriver': 'eagle-river', 'eagle': 'eagle-river',
      'chugiak': 'eagle-river', 'chugiak-eagle-river': 'eagle-river', 'fbx': 'fairbanks',
      'north-pole': 'fairbanks', 'kenai-peninsula': 'kenai', 'peninsula': 'kenai',
      'soldotna': 'kenai', 'homer': 'kenai', 'seward': 'kenai', 'juneau': 'southeast',
      'ketchikan': 'southeast', 'sitka': 'southeast', 'se': 'southeast'
    };
    if (aliases.hasOwnProperty(t)) t = aliases[t];
    if (t === '') return '';
    if (regionBtns.some(function (b) { return b.getAttribute('data-region') === t; })) return t;
    return null;
  }
  function regionLabel(slug) {
    if (!slug) return 'All Alaska';
    var btn = regionBtns.filter(function (b) { return b.getAttribute('data-region') === slug; })[0];
    return (btn && (btn.getAttribute('data-label') || btn.textContent.trim())) || slug;
  }
  function writeRegionUrl(slug) {
    try {
      var url = new URL(location.href);
      if (!slug) url.searchParams.delete('region');
      else url.searchParams.set('region', slug);
      var hash = url.hash || '';
      if (/^#region[=-]/.test(hash)) hash = '';
      history.replaceState(null, '', url.pathname + url.search + hash);
    } catch (err) { /* file:// or old browsers: skip */ }
  }
  function readRegionFromLocation() {
    try {
      var q = new URLSearchParams(location.search).get('region');
      if (q !== null) {
        var fromQ = canonicalRegion(q);
        if (fromQ !== null) return fromQ;
      }
    } catch (err) {}
    var hm = /(?:^|#)region[=-]([a-z0-9-]+)/i.exec(location.hash || '');
    if (hm) {
      var fromH = canonicalRegion(hm[1]);
      if (fromH !== null) return fromH;
    }
    return null;
  }
  function paintRegionUI() {
    regionBtns.forEach(function (b) {
      b.setAttribute('aria-pressed', String((b.getAttribute('data-region') || '') === region));
    });
    if (regionShow) {
      regionShow.innerHTML = 'Showing: <b>' + regionLabel(region) + '</b>';
      regionShow.classList.toggle('is-default', !region);
    }
  }
  function setRegion(slug, fromUrl) {
    var next = canonicalRegion(slug);
    if (next === null) next = '';
    region = next;
    try { localStorage.setItem(REGION_KEY, region); } catch (err) {}
    if (!fromUrl) writeRegionUrl(region);
    apply();
  }
  function initRegion() {
    var fromLoc = readRegionFromLocation();
    if (fromLoc !== null) {
      region = fromLoc;
      try { localStorage.setItem(REGION_KEY, region); } catch (err) {}
    } else {
      try {
        var savedR = canonicalRegion(localStorage.getItem(REGION_KEY) || '');
        region = savedR === null ? '' : savedR;
      } catch (err) { region = ''; }
    }
    if (regionStatic) regionStatic.hidden = true;
    if (regionNav) regionNav.hidden = false;
    regionBtns.forEach(function (b) {
      b.addEventListener('click', function () { setRegion(b.getAttribute('data-region') || ''); });
    });
    if (regionAllBtn) regionAllBtn.addEventListener('click', function () { setRegion(''); });
  }

  function ensureDayRoot() {
    if (dayRoot) return dayRoot;
    var ev = document.getElementById('events');
    if (!ev || !cards.length) return null;
    dayRoot = document.createElement('div');
    dayRoot.id = 'evdays';
    var first = ev.querySelector('.evsec, #running, #calendar');
    if (first) ev.insertBefore(dayRoot, first);
    else ev.appendChild(dayRoot);
    return dayRoot;
  }
  function dayHeading(iso) {
    var tomorrow = addDays(todayISO, 1);
    // Compact homepage: short date so the heading stays on one phone line.
    var rest = document.body.classList.contains('home-compact') ? label(iso) : longDay(iso);
    if (iso === todayISO) return 'Today · ' + rest;
    if (iso === tomorrow) return 'Tomorrow · ' + rest;
    return rest;
  }
  function midpageSignup() {
    var ev = document.getElementById('events');
    if (!ev) return null;
    var el = ev.querySelector('#email');
    return el || null;
  }
  function midpageSignupN() {
    // Desktop is a 2-column grid: place the signup after a full row so the
    // first row is not left with an empty cell. On phones (1 column), the
    // compact homepage keeps the box after the first card so that card stays
    // high on the first screen.
    var desktop = window.matchMedia('(min-width: 900px)').matches;
    if (desktop) return 2;
    return document.body.classList.contains('home-compact') ? 1 : 2;
  }
  function parkHomeSignup() {
    var slot = midpageSignup();
    if (!slot) return;
    var ev = document.getElementById('events');
    if (!ev) return;
    var park = document.getElementById('email-park');
    if (!park) {
      park = document.createElement('div');
      park.id = 'email-park';
      park.hidden = true;
      ev.appendChild(park);
    }
    park.appendChild(slot);
  }
  function placeHomeSignupAfterFirstCard(root) {
    var slot = midpageSignup();
    if (!slot || !root) return;
    var visible = root.querySelectorAll('.card.ev:not([hidden])');
    var cards = visible.length ? visible : root.querySelectorAll('.card.ev');
    if (!cards.length) { parkHomeSignup(); return; }
    var target = cards[Math.min(midpageSignupN(), cards.length) - 1];
    var grid = target.parentNode;
    if (grid && grid.classList && grid.classList.contains('evgrid')) {
      var rest = [];
      while (target.nextSibling) rest.push(grid.removeChild(target.nextSibling));
      if (grid.nextSibling) grid.parentNode.insertBefore(slot, grid.nextSibling);
      else grid.parentNode.appendChild(slot);
      slot.hidden = false;
      if (rest.length) {
        var grid2 = document.createElement('div');
        grid2.className = 'evgrid';
        rest.forEach(function (n) { grid2.appendChild(n); });
        if (slot.nextSibling) slot.parentNode.insertBefore(grid2, slot.nextSibling);
        else slot.parentNode.appendChild(grid2);
      }
    } else if (target.parentNode) {
      target.parentNode.insertBefore(slot, target.nextSibling);
      slot.hidden = false;
    }
  }
  // Top-page monetization pair (tours/stays card + featured-event banner), only on pages that include it.
  // The day list rebuild moves cards out of the static sections, so the pair is parked first and then
  // placed after the 6th visible card (after the last one if fewer are shown), like the mid-page signup.
  var MONETIZE_AFTER = 6;
  function monetizePair() { return document.querySelector('.monetize-pair'); }
  function parkMonetize() {
    var slot = monetizePair();
    var ev = document.getElementById('events');
    if (!slot || !ev) return;
    var park = document.getElementById('monetize-park');
    if (!park) {
      park = document.createElement('div');
      park.id = 'monetize-park';
      park.hidden = true;
      ev.appendChild(park);
    }
    park.appendChild(slot);
  }
  function placeMonetize(root) {
    var slot = monetizePair();
    if (!slot || !root) return;
    var visible = root.querySelectorAll('.card.ev:not([hidden])');
    var cards = visible.length ? visible : root.querySelectorAll('.card.ev');
    if (!cards.length) { parkMonetize(); return; }
    var target = cards[Math.min(MONETIZE_AFTER, cards.length) - 1];
    var grid = target.parentNode;
    if (grid && grid.classList && grid.classList.contains('evgrid')) {
      var rest = [];
      while (target.nextSibling) rest.push(grid.removeChild(target.nextSibling));
      if (grid.nextSibling) grid.parentNode.insertBefore(slot, grid.nextSibling);
      else grid.parentNode.appendChild(slot);
      slot.hidden = false;
      if (rest.length) {
        var grid2 = document.createElement('div');
        grid2.className = 'evgrid';
        rest.forEach(function (n) { grid2.appendChild(n); });
        if (slot.nextSibling) slot.parentNode.insertBefore(grid2, slot.nextSibling);
        else slot.parentNode.appendChild(grid2);
      }
    } else if (target.parentNode) {
      target.parentNode.insertBefore(slot, target.nextSibling);
      slot.hidden = false;
    }
  }
  function paintDayList() {
    if (document.body.classList.contains('n21-page')) return;   // 21+ Nights pages keep their static, crawlable day sections
    if (calView) {
      if (dayRoot) dayRoot.hidden = true;
      parkHomeSignup();
      parkMonetize();
      return;
    }
    var root = ensureDayRoot();
    if (!root || !cards.length) return;
    restoreHomes();
    parkHomeSignup();
    parkMonetize();
    root.hidden = false;
    root.innerHTML = '';
    var byDay = {}, order = [];
    var featuredIds = {};
    cards.forEach(function (el) {
      if (el.closest && el.closest('.featured-band')) featuredIds[el.getAttribute('data-id') || ''] = true;
    });
    cards.forEach(function (el) {
      if (el._past || !el._next) return;
      if (!(el.closest && el.closest('.featured-band')) && featuredIds[el.getAttribute('data-id') || '']) return;   // skip the duplicate category copy
      var iso = el._next;
      if (!byDay[iso]) { byDay[iso] = []; order.push(iso); }
      byDay[iso].push(el);
    });
    order.sort();
    order.forEach(function (iso) {
      var sec = document.createElement('section');
      sec.className = 'evsec evday';
      if (iso === todayISO) sec.classList.add('is-today');
      sec.setAttribute('data-day', iso);
      var hid = 'h-day-' + iso;
      sec.setAttribute('aria-labelledby', hid);
      var h = document.createElement('h3');
      h.className = 'sech';
      h.id = hid;
      h.innerHTML = dayHeading(iso) + ' <span class="n"></span>';
      var grid = document.createElement('div');
      grid.className = 'evgrid';
      byDay[iso].sort(function (a, b) {
        var af = a.classList.contains('featured-card') ? 0 : 1, bf = b.classList.contains('featured-card') ? 0 : 1;
        if (af !== bf) return af - bf;
        var as = a._start || '99:99', bs = b._start || '99:99';
        if (as !== bs) return as < bs ? -1 : 1;
        return a._i - b._i;
      }).forEach(function (el) { grid.appendChild(el); });
      sec.appendChild(h);
      sec.appendChild(grid);
      root.appendChild(sec);
    });
    // Signup is placed after filters hide cards, so it follows a full visible row.
    secs.forEach(function (s) { s.hidden = true; });
    if (jump) jump.hidden = true;   // day list is already in date order; old category/day jump targets are hidden
  }


  function updateChipCounts() {
    if (!cards.length) return;
    var live = cards.filter(function (c) { return !c._past && regionOk(c); });
    chips.forEach(function (c) {
      var sp = c.querySelector('span');
      if (c.getAttribute('data-when') === 'today') {
        var nToday = items.filter(function (x) {
          return !x._past && regionOk(x) && (' ' + (x.getAttribute('data-days') || '') + ' ').indexOf(' ' + todayISO + ' ') > -1;
        }).length;
        if (sp) sp.textContent = nToday;
        c.hidden = nToday === 0;
        if (nToday === 0) whenToday = false;
        return;
      }
      var s = c.getAttribute('data-sec'), n = live.filter(function (x) { return !s || x.getAttribute('data-sec') === s; }).length;
      if (sp) sp.textContent = n;
      c.hidden = !!s && n === 0;
      if (s && n === 0 && cat === s) cat = '';
    });
    if (jump) [].forEach.call(jump.querySelectorAll('a'), function (a) {
      var s = (a.getAttribute('href') || '').replace('#cat-', ''), n = live.filter(function (x) { return x.getAttribute('data-sec') === s; }).length, sp = a.querySelector('span');
      if (sp) sp.textContent = n; a.hidden = n === 0;
    });
  }

  // ---------- Thanksgiving "what's open" guide filters ----------
  var kind = '', kindNav = document.getElementById('kinds'),
      kindBtns = kindNav ? [].slice.call(kindNav.querySelectorAll('.chip[data-kind]')) : [],
      isOpenGuide = document.body && document.body.getAttribute('data-page') === 'thanksgiving-open';
  function kindOk(el) {
    if (!kind) return true;
    if (el.getAttribute('data-kind-any') === 'true') return true;
    return el.getAttribute('data-kind') === kind;
  }
  function kindLabel(slug) {
    if (!slug) return 'All';
    var btn = kindBtns.filter(function (b) { return b.getAttribute('data-kind') === slug; })[0];
    return (btn && (btn.getAttribute('data-label') || btn.textContent.trim())) || slug;
  }
  function writeKindUrl(slug) {
    try {
      var url = new URL(location.href);
      if (!slug) url.searchParams.delete('kind');
      else url.searchParams.set('kind', slug);
      history.replaceState(null, '', url.pathname + url.search + (url.hash || ''));
    } catch (err) {}
  }
  function paintKindUI() {
    kindBtns.forEach(function (b) {
      b.setAttribute('aria-pressed', String((b.getAttribute('data-kind') || '') === kind));
    });
  }
  function setKind(slug, fromUrl) {
    kind = slug || '';
    if (kind !== 'food' && kind !== 'activity') kind = '';
    if (!fromUrl) writeKindUrl(kind);
    apply();
  }
  function initKind() {
    if (!kindNav) return;
    try {
      var qk = new URLSearchParams(location.search).get('kind');
      if (qk === 'food' || qk === 'activity' || qk === 'things-to-do') {
        kind = (qk === 'food') ? 'food' : 'activity';
      }
    } catch (err) {}
    kindBtns.forEach(function (b) {
      b.addEventListener('click', function () { setKind(b.getAttribute('data-kind') || ''); });
    });
    paintKindUI();
  }
  function applyGuide() {
    var cardsG = [].slice.call(document.querySelectorAll('#events .tgcard'));
    var secsG = [].slice.call(document.querySelectorAll('#events .tgsec'));
    var shown = 0, inRegion = 0;
    cardsG.forEach(function (el) {
      var inR = regionOk(el);
      if (inR) inRegion++;
      var ok = inR && kindOk(el);
      el.hidden = !ok;
      if (ok) shown++;
    });
    [].forEach.call(document.querySelectorAll('#events .tgsub'), function (g) {
      g.hidden = !g.querySelector('.tgcard:not([hidden])');
    });
    secsG.forEach(function (s) {
      var extra = s.classList.contains('tg-unconfirmed') || s.classList.contains('tg-around');
      if (extra && (region || kind)) { s.hidden = true; return; }
      var n = s.querySelectorAll('.tgcard:not([hidden])').length;
      var lis = s.querySelectorAll('.tgwait li').length;
      s.hidden = extra ? false : n === 0;
      var c = s.querySelector('.sech .n');
      if (c && n) c.textContent = n;
    });
    paintRegionUI();
    paintKindUI();
    if (regionEmpty) {
      var showRE = shown === 0;
      regionEmpty.hidden = !showRE;
      if (regionEmptyName) regionEmptyName.textContent = regionLabel(region);
    }
    var jumpG = document.querySelector('.catnav');
    if (jumpG) {
      [].forEach.call(jumpG.querySelectorAll('a'), function (a) {
        var id = (a.getAttribute('href') || '').replace('#', '');
        var sec = id ? document.getElementById(id) : null;
        if (!sec || sec.hidden) { a.hidden = true; return; }
        a.hidden = false;
        var n = sec.querySelectorAll('.tgcard:not([hidden])').length;
        var lis = sec.querySelectorAll('.tgwait li').length;
        var sp = a.querySelector('span');
        if (sp) sp.textContent = n || lis || '';
      });
    }
  }

  // ---------- search + filters ----------
  function apply() {
    if (isOpenGuide) { applyGuide(); return; }
    if (calView) { renderCal(); paintRegionUI(); syncFilterToggle(); return; }
    if (calBox) calBox.hidden = true;
    paintDayList();
    var words = hasFinder ? norm(q.value).trim().split(/\s+/).filter(Boolean) : [], d = hasFinder ? day.value : '', a = hasFinder ? age.value : '',
        f = hasFinder && free.checked, sv = savedView, shown = 0, total = 0, inRegion = 0;
    items.forEach(function (el) {
      if (!el._past && regionOk(el)) inRegion++;
      if (!el._past) total++;
      var ok = !el._past && regionOk(el) && (!cat || el.getAttribute('data-sec') === cat) &&
               (!whenToday || (' ' + (el.getAttribute('data-days') || '') + ' ').indexOf(' ' + todayISO + ' ') > -1) &&
               (!d || (' ' + el.getAttribute('data-days') + ' ').indexOf(' ' + d + ' ') > -1) &&
               (!a || el.getAttribute('data-age') === a) &&
               (!f || el.hasAttribute('data-free')) &&
               (!sv || (!!el._id && saved.hasOwnProperty(el._id))) &&
               words.every(function (w) { return el._q.indexOf(w) > -1; });
      el.hidden = !ok; if (ok) shown++;
    });
    if (dayRoot && !dayRoot.hidden) {
      [].forEach.call(dayRoot.querySelectorAll('.evday'), function (s) {
        var n = s.querySelectorAll('.card.ev:not([hidden])').length;
        s.hidden = n === 0;
        var c = s.querySelector('.sech .n'); if (c) c.textContent = n;
      });
      placeHomeSignupAfterFirstCard(dayRoot);
      placeMonetize(dayRoot);
    } else {
      secs.forEach(function (s) {
        var n = s.querySelectorAll('.card.ev:not([hidden])').length;
        s.hidden = n === 0;
        var c = s.querySelector('.sech .n'); if (c) c.textContent = n;
      });
      placeHomeSignupAfterFirstCard(document.getElementById('events'));
      placeMonetize(document.getElementById('events'));
    }
    if (running) running.hidden = !running.querySelector('li.run:not([hidden])');
    paintRegionUI();
    updateChipCounts();
    var now = akNow();
    trucks(now, now.slice(0, 10), addDays(now.slice(0, 10), 1));
    var noSaved = sv && savedCount() === 0;
    var otherFilters = !!(cat || whenToday || words.length || d || a || f || sv);
    if (regionEmpty) {
      var showRE = !!region && shown === 0 && !noSaved && inRegion === 0;
      regionEmpty.hidden = !showRE;
      if (regionEmptyName) regionEmptyName.textContent = regionLabel(region);
    }
    if (!hasFinder) {
      if (done) done.hidden = total !== 0;
      if (none) none.hidden = true;
      return;
    }
    chips.forEach(function (c) {
      if (c.getAttribute('data-when') === 'today') c.setAttribute('aria-pressed', String(whenToday));
      else if (c.getAttribute('data-sec') === '') c.setAttribute('aria-pressed', String(cat === '' && !whenToday));
      else c.setAttribute('aria-pressed', String(c.getAttribute('data-sec') === cat));
    });
    var pool = region ? inRegion : total;
    var where = region ? ' in ' + regionLabel(region) : '';
    var active = otherFilters;
    count.textContent = sv && !((cat || whenToday || words.length || d || a || f)) ? (shown === 1 ? '1 saved event' : shown + ' saved events')
                      : active ? (shown === 1 ? '1 listing matches' : shown + ' listings match') + ' (of ' + pool + ')'
                               : (pool === 0 ? '' : pool === 1 ? 'Showing 1 upcoming listing' + where : 'Showing all ' + pool + ' upcoming listings' + where);
    if (done) done.hidden = total !== 0;
    none.hidden = shown !== 0 || pool === 0 || noSaved || (region && inRegion === 0);
    if (nosaved) nosaved.hidden = !noSaved;
    if (savedBtn) savedBtn.setAttribute('aria-pressed', String(sv));
    if (count && document.body.classList.contains('home-compact')) {
      count.hidden = !active && !sv;
    } else if (count) {
      count.hidden = false;
    }
    syncFilterToggle();
    syncTodayBtn();
  }
  function refresh() { timePass(); apply(); updateSavedUI(); moon(); }
  // Re-place the mid-page signup when crossing the 2-column breakpoint.
  try {
    var rowMq = window.matchMedia('(min-width: 900px)');
    var onRowMq = function () { apply(); };
    if (rowMq.addEventListener) rowMq.addEventListener('change', onRowMq);
    else if (rowMq.addListener) rowMq.addListener(onRowMq);
  } catch (err) {}
  function tick() { if (akNow() !== lastKey) refresh(); }

  function filtersAreOn() {
    var todayHandled = !!document.getElementById('evtoday');
    return !!(cat || (!todayHandled && whenToday) || (q && norm(q.value).trim()) || (day && day.value) || (age && age.value) || (free && free.checked) || savedView);
  }
  function setFiltersOpen(open) {
    var btn = document.getElementById('evfilters'), panel = document.getElementById('evfilters-panel');
    if (!finder || !btn) return;
    finder.classList.toggle('is-open', !!open);
    btn.setAttribute('aria-expanded', String(!!open));
    if (panel) panel.hidden = !open;
  }
  function syncFilterToggle() {
    var btn = document.getElementById('evfilters');
    if (!btn || !finder) return;
    var open = finder.classList.contains('is-open');
    btn.setAttribute('aria-expanded', String(open));
    var panel = document.getElementById('evfilters-panel');
    if (panel) panel.hidden = !open;
    var on = filtersAreOn();
    btn.classList.toggle('has-filters', on);
    var text = btn.querySelector('.filterbtn-text');
    if (text) text.textContent = on ? 'Filters on' : 'Filters';
  }
  function syncTodayBtn() {
    var btn = document.getElementById('evtoday');
    if (!btn) return;
    var todayChip = chips.filter(function (c) { return c.getAttribute('data-when') === 'today'; })[0];
    var noneToday = !!(todayChip && todayChip.hidden);
    btn.hidden = noneToday;
    btn.setAttribute('aria-pressed', String(!!whenToday && !noneToday));
    btn.classList.toggle('is-on', !!whenToday && !noneToday);
  }

  if (hasFinder) {
    var reset = function () { q.value = ''; day.value = ''; age.value = ''; free.checked = false; cat = ''; whenToday = false; savedView = false; apply(); };
    chips.forEach(function (c) {
      c.addEventListener('click', function () {
        if (c.getAttribute('data-when') === 'today') {
          whenToday = !whenToday;
          if (whenToday && day) day.value = '';   // avoid Today chip fighting the Day dropdown
          if (calView && whenToday) { calSel = todayISO; calMonth = ym(todayISO); }
          apply(); return;
        }
        var s = c.getAttribute('data-sec');
        if (s === '') { cat = ''; whenToday = false; apply(); return; }   // All clears category + Today
        cat = (s === cat) ? '' : s; apply();
      });
    });
    q.addEventListener('input', apply);
    q.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { q.value = ''; apply(); } });
    day.addEventListener('change', function () {
      whenToday = false;
      if (calView && day.value) { calSel = day.value; calMonth = ym(day.value); }
      apply();
    });
    [age, free].forEach(function (el) { el.addEventListener('change', apply); });
    var evclear = document.getElementById('evclear'); if (evclear) evclear.addEventListener('click', function () { q.value = ''; apply(); q.focus(); });
    document.getElementById('evreset').addEventListener('click', function () { reset(); q.focus(); });
    // Links like todayinak.com/#cat-comedy open with that category selected
    var fromHash = function () {
      var m = /^#cat-([a-z]+)$/.exec(location.hash);
      if (m && chips.some(function (c) { return c.getAttribute('data-sec') === m[1] && !c.hidden; })) { cat = m[1]; whenToday = false; apply(); setFiltersOpen(true); }
      if (location.hash === '#today') { whenToday = true; if (day) day.value = ''; savedView = false; if (calView) { calSel = todayISO; calMonth = ym(todayISO); } apply(); setFiltersOpen(true); finder.scrollIntoView(); }
      if (location.hash === '#saved') { setSavedView(true); setFiltersOpen(true); finder.scrollIntoView(); }
      var cm = /^#cal(?:-(\d{4}-\d{2}-\d{2}))?$/.exec(location.hash);
      if (cm) {
        if (cm[1]) { calSel = cm[1]; calMonth = ym(calSel); }
        setView('cal'); setFiltersOpen(true); finder.scrollIntoView();
      }
    };
    window.addEventListener('hashchange', fromHash);
    finder.hidden = false;
    if (jump) jump.hidden = true;
    var filterBtn = document.getElementById('evfilters');
    if (filterBtn) {
      setFiltersOpen(false);
      filterBtn.addEventListener('click', function () { setFiltersOpen(!finder.classList.contains('is-open')); });
    }
    var todayOnlyBtn = document.getElementById('evtoday');
    if (todayOnlyBtn) {
      todayOnlyBtn.addEventListener('click', function () {
        whenToday = !whenToday;
        if (whenToday && day) day.value = '';
        if (calView && whenToday) { calSel = todayISO; calMonth = ym(todayISO); }
        apply();
      });
    }
  }
  if (hasFinder) {
    if (savedBtn) savedBtn.addEventListener('click', function () { setSavedView(!savedView); });
    var off = document.getElementById('evsavedoff'); if (off) off.addEventListener('click', function () { setSavedView(false); });
    if (savedLink) savedLink.addEventListener('click', function (ev) { ev.preventDefault(); setSavedView(true); finder.scrollIntoView({ behavior: 'smooth' }); });
  }
  bindCal();
  enhanceCards();
  initRegion();
  initKind();
  refresh();
  if (hasFinder) fromHash();
  evFromHash(); window.addEventListener('hashchange', evFromHash);
  dial(); setInterval(function () { if (!document.hidden) dial(); }, 15 * 60000);
  // Keep it current on a page left open: look again every minute (cheap: only re-renders when the Alaska minute changed),
  // and right away when the tab comes back or the page is restored from the back/forward cache.
  setInterval(tick, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(); });
  window.addEventListener('pageshow', tick);
  window.addEventListener('focus', tick);
  window.__tiaRefresh = refresh;   // headless tests only
})();

/* Homepage picks carousel: manual only, no auto-advance. Safe no-op when the carousel markup is absent. */
(function () {
  var root = document.querySelector(".home-picks-carousel");
  if (!root) return;
  var slides = [].slice.call(root.querySelectorAll(".homepick"));
  var prev = root.querySelector(".pick-prev");
  var next = root.querySelector(".pick-next");
  var dots = [].slice.call(root.querySelectorAll(".pick-dot"));
  var viewport = root.querySelector(".pick-viewport") || root;
  var live = root.querySelector(".pick-live");
  var n = slides.length;
  if (!n) return;
  var i = 0;
  var swiped = false;

  function show(nextIndex) {
    i = ((nextIndex % n) + n) % n;
    slides.forEach(function (s, k) {
      var on = k === i;
      s.classList.toggle("is-on", on);
      s.hidden = !on;
      var link = s.querySelector("a");
      if (link) link.tabIndex = on ? 0 : -1;
    });
    dots.forEach(function (d, k) {
      if (k === i) d.setAttribute("aria-current", "true");
      else d.removeAttribute("aria-current");
    });
    var titleEl = slides[i].querySelector("b");
    var title = titleEl ? titleEl.textContent.trim() : "guide";
    if (prev) prev.setAttribute("aria-label", "Previous guide");
    if (next) next.setAttribute("aria-label", "Next guide");
    if (live) live.textContent = title + ", " + (i + 1) + " of " + n;
  }

  show(0);
  root.classList.add("is-ready");
  if (prev) {
    prev.hidden = false;
    prev.addEventListener("click", function () { show(i - 1); });
  }
  if (next) {
    next.hidden = false;
    next.addEventListener("click", function () { show(i + 1); });
  }
  var dotsWrap = root.querySelector(".pick-dots");
  if (dotsWrap) dotsWrap.hidden = false;
  dots.forEach(function (d, k) {
    d.addEventListener("click", function () { show(k); });
  });

  var x0 = null, y0 = null;
  viewport.addEventListener("pointerdown", function (ev) {
    if (ev.pointerType === "mouse" && ev.button !== 0) return;
    x0 = ev.clientX;
    y0 = ev.clientY;
    swiped = false;
  });
  viewport.addEventListener("pointerup", function (ev) {
    if (x0 == null) return;
    var dx = ev.clientX - x0, dy = ev.clientY - y0;
    x0 = y0 = null;
    if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) {
      swiped = true;
      show(i + (dx < 0 ? 1 : -1));
    }
  });
  viewport.addEventListener("pointercancel", function () { x0 = y0 = null; });
  viewport.addEventListener("click", function (ev) {
    if (!swiped) return;
    ev.preventDefault();
    ev.stopPropagation();
    swiped = false;
  }, true);

  root.addEventListener("keydown", function (ev) {
    if (ev.key === "ArrowLeft") { ev.preventDefault(); show(i - 1); }
    if (ev.key === "ArrowRight") { ev.preventDefault(); show(i + 1); }
  });
})();
