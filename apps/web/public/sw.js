/* myGroNext push service worker (plan 15, Ruling 310): shows a notice, opens it on a click.
   Nothing else: it keeps no copy of any page or figure and makes no request of its own. */
/* global self, clients */
'use strict';
var ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var TITLE = 'myGroNext';
var BODY = 'You have a new notice.';

function words(v, max) {
  return typeof v === 'string' && v.trim() !== '' && v.length <= max ? v : null;
}

self.addEventListener('install', function () {
  self.skipWaiting();
});
self.addEventListener('activate', function (event) {
  event.waitUntil(clients.claim());
});

self.addEventListener('push', function (event) {
  var d = null;
  try {
    d = event.data ? event.data.json() : null;
  } catch {
    d = null;
  }
  if (d === null || typeof d !== 'object') d = {};
  var title = words(d.title, 80) || TITLE;
  var body = words(d.body, 120) || BODY;
  var ok = typeof d.n === 'string' && typeof d.firm === 'string' && ID.test(d.n) && ID.test(d.firm);
  var n = ok ? d.n : null;
  var firm = ok ? d.firm : null;
  event.waitUntil(
    self.registration.showNotification(title, {
      body: body,
      tag: n || 'mygronext',
      icon: '/icon-192.png',
      badge: '/favicon-32.png',
      data: { n: n, firm: firm },
    }),
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var data = event.notification.data || {};
  var n = typeof data.n === 'string' && ID.test(data.n) ? data.n : null;
  var firm = typeof data.firm === 'string' && ID.test(data.firm) ? data.firm : null;
  if (n === null || firm === null) n = firm = null;
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      var origin = self.location.origin;
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.url.indexOf(origin + '/') === 0 && 'focus' in c) {
          return c.focus().then(function (f) {
            (f || c).postMessage({ type: 'mygronext:notice', n: n, firm: firm });
          });
        }
      }
      return clients.openWindow(n !== null ? '/#notice/' + n + '/' + firm : '/#notifications');
    }),
  );
});
