// Browser script for the personal AI keys on the Settings screen (requirements 11.3).
// Keys live only in window.localStorage. Nothing here sends a key anywhere: no fetch, no beacon, no form post.
// Labels and the storage key come from data attributes rendered by src/app/views/settings.tsx, so this file has no
// user-facing text. The value of a key never goes into the DOM; the page only shows whether one is saved.
export const BYOK_CLIENT_SCRIPT = `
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
  var modelPattern = new RegExp(root.getAttribute('data-model-pattern'));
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
