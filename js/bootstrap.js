'use strict';
// Evita zoom accidental por pellizco en dispositivos táctiles sin afectar zoom en escritorio.
['gesturestart', 'gesturechange', 'gestureend'].forEach(function (type) {
  document.addEventListener(
    type,
    function (e) {
      e.preventDefault();
    },
    { passive: false }
  );
});
document.addEventListener(
  'touchmove',
  function (e) {
    if (e.touches && e.touches.length > 1) e.preventDefault();
  },
  { passive: false }
);

if ('serviceWorker' in navigator) {
  var _swRefreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (_swRefreshing) return;
    var ov = document.getElementById('loadingOverlay');
    var stuckLoading = ov && !ov.classList.contains('hidden');
    if (window.__htUserRequestedSwUpdate || stuckLoading) {
      _swRefreshing = true;
      window.location.reload();
    }
  });

  var _pendingUpdateTimer = null;
  function notifySwUpdateAvailable(worker) {
    if (!worker) return;
    window.__htPendingSwWorker = worker;
    var activeEdit = document.querySelector('.modal-bg.visible');
    if (activeEdit) {
      clearTimeout(_pendingUpdateTimer);
      _pendingUpdateTimer = setTimeout(function () {
        notifySwUpdateAvailable(worker);
      }, 2500);
      return;
    }
    var swBtn = document.getElementById('settingsSwUpdateBtn');
    if (swBtn) swBtn.style.display = 'flex';
    if (typeof showUndoToast === 'function') {
      showUndoToast(
        'Nueva versión disponible',
        function () {
          window.__htUserRequestedSwUpdate = true;
          worker.postMessage({ type: 'SKIP_WAITING' });
        },
        'Actualizar'
      );
    }
  }

  window.addEventListener('load', function () {
    navigator.serviceWorker
      .register('serviceworker.js')
      .then(function (reg) {
        if (!reg) return;
        if (reg.waiting && navigator.serviceWorker.controller) {
          notifySwUpdateAvailable(reg.waiting);
        }
        reg.addEventListener('updatefound', function () {
          var nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', function () {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              notifySwUpdateAvailable(nw);
            }
          });
        });
        reg.update();
      })
      .catch(function () {});
  });
}
