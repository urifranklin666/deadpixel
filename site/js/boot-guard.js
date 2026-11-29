/* DEADPIXEL boot guard — classic script, runs before the ES module graph so a
   failed import or a thrown boot still leaves the operator with a readable
   flatline instead of a black screen. Also keeps a capped local crash log that
   the diagnostics dialog can export. */
(function () {
  'use strict';

  var CRASH_KEY = 'deadpixel.crashlog';
  var MAX_ENTRIES = 20;

  function readLog() {
    try {
      var value = JSON.parse(localStorage.getItem(CRASH_KEY) || '[]');
      return Array.isArray(value) ? value : [];
    } catch (_) { return []; }
  }

  function record(kind, message, source) {
    var entry = {
      when: new Date().toISOString(),
      kind: kind,
      message: String(message == null ? 'unknown' : message).slice(0, 1200),
      source: source ? String(source).slice(0, 400) : '',
      version: (window.DEADPIXEL_VERSION || 'unknown'),
      href: location.pathname + location.search,
    };
    try {
      var log = readLog();
      log.push(entry);
      while (log.length > MAX_ENTRIES) log.shift();
      localStorage.setItem(CRASH_KEY, JSON.stringify(log));
    } catch (_) { /* private mode / quota: stay silent */ }
    window.dispatchEvent(new CustomEvent('deadpixel:crash', { detail: entry }));
  }

  window.DEADPIXEL_CRASH_LOG = readLog;
  window.DEADPIXEL_RECORD_CRASH = record;

  window.addEventListener('error', function (event) {
    record('error', event.message, (event.filename || '') + ':' + (event.lineno || 0) + ':' + (event.colno || 0));
  }, true);
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event.reason;
    record('rejection', (reason && (reason.stack || reason.message)) || String(reason));
  });

  function flatline() {
    if (window.__dpBooted) return;
    var osd = document.getElementById('boot-osd');
    if (!osd) return;
    osd.textContent = '';
    var line = document.createElement('div');
    line.className = 'boot-line on';
    line.textContent = 'FLATLINE // BOOT FAILED — RELOAD. THE CONSOLE HAS THE AUTOPSY.';
    osd.appendChild(line);
    var hint = document.createElement('div');
    hint.className = 'boot-line on';
    hint.style.opacity = '.6';
    hint.textContent = 'IF IT PERSISTS: HARD RELOAD (CTRL+SHIFT+R). NOTHING LEFT YOUR MACHINE.';
    osd.appendChild(hint);
  }

  setTimeout(flatline, 9000);
})();
