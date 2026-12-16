// Browser script for the personal AI keys (requirements 11.3), served same-origin as /assets/byok-client.js.
// Keys live only in window.localStorage. The Settings part sends nothing. Only three requests carry a key, each in
// request headers of one same-origin POST: the weekly summary POST and the message draft POST send the Gemini key and
// model (X-Gemini-Key, X-Gemini-Model), and the reply classify POST (.../reply/classify) sends the Jev key (X-Jev-Key).
// Labels and the storage key come from data attributes rendered by src/app/views/settings.tsx, so this file has no
// user-facing text. The value of a key never goes into the DOM; the page only shows whether one is saved.
import { BYOK_STORAGE_KEYS } from '../byok/keys';
import { GEMINI_MODEL_NAME_PATTERN } from '../byok/gemini-model-name';

// Weekly report summary button (requirements 9, 11.3). The Gemini key and model are read from localStorage and
// sent only in these two headers of one same-origin POST: never in a URL, a body, a cookie or the page.
export const SUMMARY_KEY_HEADER = 'X-Gemini-Key';
export const SUMMARY_MODEL_HEADER = 'X-Gemini-Model';

// Reply classification (requirements 7, 11.3). The Jev key is read from localStorage and sent only in this header of one
// same-origin POST. The pasted reply travels in that request body and nowhere else: it is never put in a URL,
// storage, a cookie or the page, and the box is cleared once the reply was classified.
export const REPLY_KEY_HEADER = 'X-Jev-Key';

const REPLY_SCRIPT = `
(function () {
  var button = document.getElementById('reply-classify');
  if (!button) return;
  var field = document.getElementById('reply-text');
  var status = document.getElementById('reply-status');
  var data = button.dataset;
  function show(message) { status.textContent = message; }
  function readBrowser(name) {
    try { return window.localStorage.getItem(name) || ''; } catch (error) { return ''; }
  }
  var messages = {
    key_missing: data.msgKeyMissing,
    unsupported_model: data.msgKeyMissing,
    auth_failed: data.msgAuth,
    quota_exceeded: data.msgQuota,
    provider_error: data.msgProvider
  };
  button.addEventListener('click', function () {
    var text = field.value;
    if (text.trim() === '') { show(data.msgEmpty); return; }
    var headers = { 'Content-Type': 'application/json' };
    headers[${JSON.stringify(REPLY_KEY_HEADER)}] = readBrowser(${JSON.stringify(BYOK_STORAGE_KEYS.jevKey)});
    button.disabled = true;
    show(data.msgWorking);
    fetch(data.url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: headers,
      body: JSON.stringify({ replyText: text })
    }).then(function (response) {
      return response.json().then(function (result) { return result; }, function () { return {}; });
    }).then(function (result) {
      if (result.status === 'ok') {
        field.value = '';
        window.location.assign(data.doneUrl);
        return;
      }
      if (result.status === 'too_long') show(data.msgTooLong);
      else if (result.status === 'error' && messages[result.reason]) show(messages[result.reason]);
      else show(data.msgError);
      button.disabled = false;
    }).catch(function () {
      show(data.msgError);
      button.disabled = false;
    });
  });
})();
`;

const SUMMARY_SCRIPT = `
(function () {
  var button = document.getElementById('summary-generate');
  if (!button) return;
  var output = document.getElementById('summary-text');
  var status = document.getElementById('summary-status');
  var field = document.getElementById('summary-narrative');
  var data = button.dataset;
  function show(message) { status.textContent = message; }
  function readBrowser(name) {
    try { return window.localStorage.getItem(name) || ''; } catch (error) { return ''; }
  }
  button.addEventListener('click', function () {
    var headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    headers[${JSON.stringify(SUMMARY_KEY_HEADER)}] = readBrowser(${JSON.stringify(BYOK_STORAGE_KEYS.geminiKey)});
    headers[${JSON.stringify(SUMMARY_MODEL_HEADER)}] = readBrowser(${JSON.stringify(BYOK_STORAGE_KEYS.geminiModel)});
    button.disabled = true;
    show(data.msgGenerating);
    fetch(data.url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: headers,
      body: new URLSearchParams({ week: data.week }).toString()
    }).then(function (response) {
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    }).then(function (result) {
      field.value = '';
      if (result.status === 'summary') {
        output.textContent = result.text;
        field.value = result.text;
        show(data.msgReady);
      } else if (result.status === 'no_activity') {
        show(data.msgNoActivity);
      } else if (result.reason === 'key_missing' || result.reason === 'unsupported_model') {
        show(data.msgKeyMissing);
      } else {
        show(data.msgTableOnly);
      }
    }).catch(function () {
      show(data.msgError);
    }).then(function () {
      button.disabled = false;
    });
  });
})();
`;

// Message draft buttons on the lead detail (requirements 5.2, 11.3). The Gemini key and model are read from
// localStorage and sent only in the two headers of one same-origin POST, never in a URL, a body or the page.
// The copy button only puts the text on the user's clipboard: the app never sends a message.
const DRAFT_SCRIPT = `
(function () {
  var button = document.getElementById('draft-generate');
  var status = document.getElementById('draft-status');
  function show(message) { if (status) status.textContent = message; }
  function readBrowser(name) {
    try { return window.localStorage.getItem(name) || ''; } catch (error) { return ''; }
  }
  var copy = document.getElementById('draft-copy');
  if (copy) {
    copy.addEventListener('click', function () {
      var source = document.getElementById(copy.dataset.target);
      var write = navigator.clipboard && navigator.clipboard.writeText
        ? navigator.clipboard.writeText(source.value)
        : Promise.reject(new Error('unavailable'));
      write.then(function () { show(copy.dataset.msgCopied); }, function () { show(copy.dataset.msgFailed); });
    });
  }
  if (!button) return;
  var reasons = {
    key_missing: 'msgKeyMissing',
    unsupported_model: 'msgModel',
    auth_failed: 'msgAuthFailed',
    quota_exceeded: 'msgQuota',
    provider_error: 'msgProvider'
  };
  button.addEventListener('click', function () {
    var data = button.dataset;
    var headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    headers[${JSON.stringify(SUMMARY_KEY_HEADER)}] = readBrowser(${JSON.stringify(BYOK_STORAGE_KEYS.geminiKey)});
    headers[${JSON.stringify(SUMMARY_MODEL_HEADER)}] = readBrowser(${JSON.stringify(BYOK_STORAGE_KEYS.geminiModel)});
    button.disabled = true;
    show(data.msgGenerating);
    fetch(data.url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: headers,
      body: new URLSearchParams({ channel: document.getElementById('draft-channel').value }).toString()
    }).then(function (response) {
      return response.json().then(function (result) { return { status: response.status, result: result }; });
    }).then(function (reply) {
      var result = reply.result;
      if (result.status === 'drafted') {
        window.location.assign(result.outcome === 'usable' ? data.next : data.nextManual);
        return;
      }
      if (result.status === 'failed') { show(data[reasons[result.reason] || 'msgProvider']); }
      else if (result.status === 'blocked') { show(data.msgBlocked); }
      else { show(data.msgError); }
      button.disabled = false;
    }).catch(function () {
      show(data.msgError);
      button.disabled = false;
    });
  });
})();
`;

// The Gemini model-name rule is interpolated from GEMINI_MODEL_NAME_PATTERN (src/app/byok/gemini-model-name.ts), so the
// browser and the server share one definition. The interpolation is a RegExp value, and String() gives its literal form.
const SETTINGS_SCRIPT = `
(function () {
  var root = document.getElementById('byok-settings');
  if (root === null) {
    return;
  }
  var keyNames = {
    gemini: root.getAttribute('data-key-gemini'),
    geminiModel: root.getAttribute('data-key-gemini-model'),
    jev: root.getAttribute('data-key-jev')
  };
  var modelPattern = ${GEMINI_MODEL_NAME_PATTERN};
  var modelMax = Number(root.getAttribute('data-model-max'));
  var labels = {
    saved: root.getAttribute('data-label-saved'),
    none: root.getAttribute('data-label-none'),
    done: root.getAttribute('data-label-done'),
    cleared: root.getAttribute('data-label-cleared'),
    modelInvalid: root.getAttribute('data-label-model-invalid'),
    unavailable: root.getAttribute('data-label-unavailable')
  };
  var geminiInput = document.getElementById('byok-gemini-key');
  var jevInput = document.getElementById('byok-jev-key');
  var modelInput = document.getElementById('byok-gemini-model');
  var statusLine = document.getElementById('byok-status');
  var confirmBox = document.getElementById('byok-clear-confirm');
  var providerStatus = {
    gemini: document.querySelector('[data-provider-status="gemini"]'),
    jev: document.querySelector('[data-provider-status="jev"]')
  };

  function storeGet(name) {
    try {
      return window.localStorage.getItem(name);
    } catch (error) {
      return undefined;
    }
  }

  function storeSet(name, value) {
    try {
      window.localStorage.setItem(name, value);
      return true;
    } catch (error) {
      return false;
    }
  }

  function storeRemove(name) {
    try {
      window.localStorage.removeItem(name);
      return true;
    } catch (error) {
      return false;
    }
  }

  function say(text) {
    statusLine.textContent = text;
  }

  function refresh() {
    var gemini = storeGet(keyNames.gemini);
    var jev = storeGet(keyNames.jev);
    var model = storeGet(keyNames.geminiModel);
    if (gemini === undefined || jev === undefined || model === undefined) {
      providerStatus.gemini.textContent = labels.unavailable;
      providerStatus.jev.textContent = labels.unavailable;
      return;
    }
    providerStatus.gemini.textContent = gemini !== null && gemini !== '' ? labels.saved : labels.none;
    providerStatus.jev.textContent = jev !== null && jev !== '' ? labels.saved : labels.none;
    modelInput.value = model === null ? '' : model;
  }

  document.getElementById('byok-save').addEventListener('click', function () {
    var model = modelInput.value.trim();
    if (model !== '' && (model.length > modelMax || !modelPattern.test(model))) {
      say(labels.modelInvalid);
      return;
    }
    var gemini = geminiInput.value.trim();
    var jev = jevInput.value.trim();
    var ok = true;
    if (gemini !== '') {
      ok = storeSet(keyNames.gemini, gemini) && ok;
    }
    if (jev !== '') {
      ok = storeSet(keyNames.jev, jev) && ok;
    }
    ok = storeSet(keyNames.geminiModel, model) && ok;
    if (!ok) {
      say(labels.unavailable);
      return;
    }
    geminiInput.value = '';
    jevInput.value = '';
    refresh();
    say(labels.done);
  });

  document.getElementById('byok-clear').addEventListener('click', function () {
    confirmBox.hidden = false;
  });

  document.getElementById('byok-clear-cancel').addEventListener('click', function () {
    confirmBox.hidden = true;
  });

  document.getElementById('byok-clear-confirm-button').addEventListener('click', function () {
    var ok = storeRemove(keyNames.gemini) && storeRemove(keyNames.geminiModel) && storeRemove(keyNames.jev);
    if (!ok) {
      say(labels.unavailable);
      return;
    }
    confirmBox.hidden = true;
    geminiInput.value = '';
    jevInput.value = '';
    refresh();
    say(labels.cleared);
  });

  refresh();
})();
`;

export const BYOK_CLIENT_SCRIPT = `${SETTINGS_SCRIPT}\n${SUMMARY_SCRIPT}\n${REPLY_SCRIPT}\n${DRAFT_SCRIPT}`;
