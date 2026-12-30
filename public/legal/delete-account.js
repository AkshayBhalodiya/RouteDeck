(function () {
  'use strict';
  var form = document.getElementById('delete-form');
  var result = document.getElementById('result');
  var button = document.getElementById('submit');
  var API = '/api/v1';

  function show(kind, text) {
    result.hidden = false;
    result.className = 'notice ' + kind;
    result.textContent = text;
  }

  function readError(body, fallback) {
    if (body && typeof body.message === 'string' && body.message) {
      if (body.message === 'Validation failed' && body.error && Array.isArray(body.error.details) && body.error.details[0]) {
        return body.error.details[0].message || fallback;
      }
      return body.message;
    }
    return fallback;
  }

  function call(path, options) {
    return fetch(API + path, options).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (body) {
        return { ok: res.ok, status: res.status, body: body };
      });
    });
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var email = form.email.value.trim();
    var password = form.password.value;
    var reason = form.reason.value.trim();

    if (!email || !password) {
      show('error', 'Enter the email and password of your RouteDeck account.');
      return;
    }
    if (!document.getElementById('confirm').checked) {
      show('error', 'Tick the box to confirm you want to delete your account.');
      return;
    }

    button.disabled = true;
    show('ok', 'Checking your account…');

    call('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password, deviceName: 'Account deletion page' }),
    })
      .then(function (login) {
        if (!login.ok) {
          if (login.status === 429) throw new Error('Too many tries. Please wait 15 minutes and try again.');
          if (login.status === 401) throw new Error('That email and password don\u2019t match a RouteDeck account.');
          throw new Error(readError(login.body, 'We couldn\u2019t sign you in. Please try again.'));
        }
        var token = login.body && login.body.data && login.body.data.accessToken;
        if (!token) throw new Error('We couldn\u2019t sign you in. Please try again.');
        var payload = { currentPassword: password, confirmation: true };
        if (reason) payload.reason = reason.slice(0, 500);
        return call('/auth/account', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify(payload),
        });
      })
      .then(function (del) {
        if (!del.ok) throw new Error(readError(del.body, 'We couldn\u2019t delete your account. Please try again.'));
        var until = del.body && del.body.data && del.body.data.recoveryAvailableUntil;
        var when = until ? new Date(until).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : 'in 30 days';
        form.reset();
        show('ok', 'Your account is deleted and you are signed out everywhere. You can reactivate it from the app\u2019s sign-in screen until ' + when + '. After that it is erased for good.');
      })
      .catch(function (err) {
        show('error', err && err.message ? err.message : 'Something went wrong. Please try again.');
      })
      .then(function () {
        button.disabled = false;
      });
  });
})();
