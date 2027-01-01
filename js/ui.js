'use strict';

// =============================================================================
// habtrack — UI Shell, Auth, Gestión de Hábitos/Grupos, Modales y Gestos
// =============================================================================

var habitsSubView = 'active'; // 'active' | 'archived'
var _dragState = null;
var _swipeState = null;

function uiStateKey() {
  return 'ht_uistate_' + (currentUser ? currentUser.id : 'anon');
}

function saveUiState() {
  try {
    localStorage.setItem(uiStateKey(), JSON.stringify({ activeTab: activeTab }));
  } catch (e) {}
}

function restoreUiState() {
  try {
    var raw = localStorage.getItem(uiStateKey());
    if (!raw) return;
    var parsed = JSON.parse(raw);
    if (parsed && typeof parsed.activeTab === 'number' && parsed.activeTab >= 0 && parsed.activeTab <= 3) {
      activeTab = parsed.activeTab;
    }
  } catch (e) {}
}

function hideLoadingOverlay() {
  var ov = document.getElementById('loadingOverlay');
  if (ov) ov.classList.add('hidden');
}

function setAuthMessage(text, kind) {
  var el = document.getElementById('authMsg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'status-msg' + (kind === 'err' ? ' status-err' : kind === 'ok' ? ' status-ok' : '');
}

function switchAuthTab(mode) {
  authMode = mode === 'register' ? 'register' : 'login';
  var isReg = authMode === 'register';
  var tLogin = document.getElementById('tabLogin');
  var tReg = document.getElementById('tabRegister');
  var pill = document.getElementById('authTabPill');
  var p2 = document.getElementById('pass2Wrap');
  var forgot = document.getElementById('forgotPassWrap');
  var btn = document.getElementById('authSubmitBtn');
  var pass = document.getElementById('authPass');

  if (tLogin) {
    tLogin.classList.toggle('active', !isReg);
    tLogin.setAttribute('aria-selected', isReg ? 'false' : 'true');
  }
  if (tReg) {
    tReg.classList.toggle('active', isReg);
    tReg.setAttribute('aria-selected', isReg ? 'true' : 'false');
  }
  if (pill) pill.classList.toggle('register', isReg);
  if (p2) p2.classList.toggle('is-hidden', !isReg);
  if (forgot) forgot.classList.toggle('is-hidden', isReg);
  if (btn) btn.textContent = isReg ? 'Crear cuenta' : 'Entrar';
  if (pass) pass.setAttribute('autocomplete', isReg ? 'new-password' : 'current-password');
  setAuthMessage('');
}

function toggleAuthPass(inputId, btnEl) {
  var input = document.getElementById(inputId);
  if (!input) return;
  var showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  if (btnEl) {
    btnEl.setAttribute('aria-pressed', showing ? 'false' : 'true');
    btnEl.setAttribute('aria-label', showing ? 'Mostrar contraseña' : 'Ocultar contraseña');
  }
}

async function submitAuth() {
  if (!sb) {
    setAuthMessage('Cliente Supabase no disponible.', 'err');
    return;
  }
  var emailEl = document.getElementById('authEmail');
  var passEl = document.getElementById('authPass');
  var pass2El = document.getElementById('authPass2');
  var btn = document.getElementById('authSubmitBtn');
  var email = emailEl ? emailEl.value.trim() : '';
  var password = passEl ? passEl.value : '';

  if (!email || !password) {
    setAuthMessage('Introduce tu email y contraseña.', 'err');
    return;
  }
  if (authMode === 'register') {
    var pass2 = pass2El ? pass2El.value : '';
    if (password.length < 6) {
      setAuthMessage('La contraseña debe tener al menos 6 caracteres.', 'err');
      return;
    }
    if (password !== pass2) {
      setAuthMessage('Las contraseñas no coinciden.', 'err');
      return;
    }
  }

  if (btn) btn.disabled = true;
  setAuthMessage(authMode === 'register' ? 'Creando cuenta...' : 'Iniciando sesión...');
  try {
    var res =
      authMode === 'register'
        ? await sb.auth.signUp({ email: email, password: password })
        : await sb.auth.signInWithPassword({ email: email, password: password });
    if (res.error) {
      setAuthMessage(res.error.message || 'No se pudo iniciar sesión.', 'err');
    } else if (authMode === 'register' && (!res.data || !res.data.session)) {
      setAuthMessage('Cuenta creada. Revisa tu correo para confirmar el acceso.', 'ok');
    } else {
      setAuthMessage('');
    }
  } catch (err) {
    setAuthMessage('Error de conexión con el servidor.', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function sendMagicLink() {
  if (!sb) return;
  var emailEl = document.getElementById('authEmail');
  var email = emailEl ? emailEl.value.trim() : '';
  if (!email) {
    setAuthMessage('Escribe tu email para recibir el enlace mágico.', 'err');
    return;
  }
  setAuthMessage('Enviando enlace mágico...');
  try {
    var res = await sb.auth.signInWithOtp({
      email: email,
      options: { emailRedirectTo: window.location.origin + window.location.pathname }
    });
    if (res.error) {
      setAuthMessage(res.error.message || 'No se pudo enviar el enlace.', 'err');
      return;
    }
    var form = document.getElementById('authForm');
    var sent = document.getElementById('magicSent');
    var mail = document.getElementById('magicEmail');
    if (mail) mail.textContent = email;
    if (form) form.classList.add('is-hidden');
    if (sent) sent.classList.remove('is-hidden');
    setAuthMessage('');
  } catch (e) {
    setAuthMessage('Error de red al enviar el enlace.', 'err');
  }
}

async function sendPasswordReset() {
  if (!sb) return;
  var emailEl = document.getElementById('authEmail');
  var email = emailEl ? emailEl.value.trim() : '';
  if (!email) {
    setAuthMessage('Introduce tu email para recuperar la contraseña.', 'err');
    return;
  }
  setAuthMessage('Enviando instrucciones de recuperación...');
  try {
    var res = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + window.location.pathname
    });
    if (res.error) setAuthMessage(res.error.message || 'No se pudo enviar el correo.', 'err');
    else setAuthMessage('Te hemos enviado un enlace para restablecer tu contraseña.', 'ok');
  } catch (e) {
    setAuthMessage('Error de conexión.', 'err');
  }
}

function showAuthForm() {
  var form = document.getElementById('authForm');
  var sent = document.getElementById('magicSent');
  if (form) form.classList.remove('is-hidden');
  if (sent) sent.classList.add('is-hidden');
}

function showAuth() {
  hideLoadingOverlay();
  closeActiveModal();
  var auth = document.getElementById('authScreen');
  if (auth) auth.style.display = 'flex';
  ['appHeader', 'bottomNav', 'dtLayout', 'tabContent'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  var fab = document.getElementById('fabBtn');
  if (fab) fab.classList.add('fab-hidden');
  switchAuthTab(authMode);
}

function movePill(tabIdx) {
  var pill = document.getElementById('bnavPill');
  var btn = document.getElementById('bn' + tabIdx);
  var nav = document.getElementById('bottomNav');
  if (!pill || !btn || !nav) return;
  var navRect = nav.getBoundingClientRect();
  var btnRect = btn.getBoundingClientRect();
  if (!navRect.width || !btnRect.width) return;
  pill.style.left = (btnRect.left - navRect.left) + 'px';
  pill.style.width = btnRect.width + 'px';
}

function updateUserChrome() {
  var em = currentUser && currentUser.email ? currentUser.email : '';
  var av = document.getElementById('dtAvatar');
  var de = document.getElementById('dtEmail');
  var sl = document.getElementById('dtSyncLabel');
  if (av) av.textContent = em ? em.charAt(0).toUpperCase() : '?';
  if (de) de.textContent = activeTab === 3 ? em : maskEmail(em);
  if (sl) {
    sl.textContent = isOffline
      ? 'Modo offline'
      : syncState === 'syncing'
      ? 'Sincronizando...'
      : syncState === 'err'
      ? 'Incidencia sync'
      : 'Sincronizado';
  }
}

function syncLayoutVisibility() {
  IS_DESKTOP = window.innerWidth >= 768;
  var auth = document.getElementById('authScreen');
  if (auth) auth.style.display = 'none';

  var dt = document.getElementById('dtLayout');
  var hdr = document.getElementById('appHeader');
  var bnav = document.getElementById('bottomNav');
  var tc = document.getElementById('tabContent');
  var fab = document.getElementById('fabBtn');

  if (IS_DESKTOP) {
    if (dt) dt.style.display = 'flex';
    if (hdr) hdr.style.display = 'none';
    if (bnav) bnav.style.display = 'none';
    if (tc) tc.style.display = 'none';
    if (fab) fab.classList.add('fab-hidden');
  } else {
    if (dt) dt.style.display = 'none';
    if (hdr) hdr.style.display = 'flex';
    if (bnav) bnav.style.display = 'flex';
    if (tc) tc.style.display = 'flex';
    if (fab) fab.classList.toggle('fab-hidden', activeTab !== 0 && activeTab !== 1);
    requestAnimationFrame(function () {
      movePill(activeTab);
    });
  }

  for (var i = 0; i < 4; i++) {
    var bn = document.getElementById('bn' + i);
    if (bn) {
      bn.classList.toggle('active', i === activeTab);
      bn.setAttribute('aria-selected', i === activeTab ? 'true' : 'false');
    }
    var dn = document.getElementById('dtNav' + i);
    if (dn) {
      dn.classList.toggle('active', i === activeTab);
      dn.setAttribute('aria-selected', i === activeTab ? 'true' : 'false');
    }
  }

  var btnToday = document.getElementById('btnMobileToday');
  if (btnToday) btnToday.style.display = activeTab === 0 ? 'inline-flex' : 'none';
  updateUserChrome();
}

function showApp() {
  restoreUiState();
  syncLayoutVisibility();
  renderCurrentView();
  if (typeof loadUserData === 'function') {
    loadUserData(false).finally(function () {
      setTimeout(hideLoadingOverlay, 160);
    });
  } else {
    setTimeout(hideLoadingOverlay, 240);
  }
}

function switchTab(idx) {
  var next = parseInt(idx, 10);
  if (isNaN(next) || next < 0 || next > 3) next = 0;
  activeTab = next;
  saveUiState();
  syncLayoutVisibility();
  renderCurrentView();
}

function cycleTheme() {
  var cur = getThemePref();
  var next = cur === 'auto' ? 'light' : cur === 'light' ? 'dark' : 'auto';
  setThemePref(next);
  var labels = { auto: 'Tema automático', light: 'Tema claro', dark: 'Tema oscuro' };
  showSuccessToast(labels[next]);
  renderCurrentView();
}

// =============================================================================
// Gestión de Hábitos, Grupos, Archivados, Drag-and-Drop y Swipe Móvil
// =============================================================================

function renderHabitsTab() {
  var today = todayKey();
  var activeList = habits
    .filter(function (h) { return h && !h.archived_at; })
    .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });
  var archivedList = habits
    .filter(function (h) { return h && !!h.archived_at; })
    .sort(function (a, b) { return String(b.archived_at || '').localeCompare(String(a.archived_at || '')); });
  var sortedGroups = habitGroups.slice().sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });

  var headHtml = IS_DESKTOP
    ? '<div class="dt-page-head">' +
        '<div><h1 class="dt-page-title">Hábitos</h1><p class="dt-page-sub">Ordena, agrupa, edita frecuencias y gestiona tus hábitos archivados</p></div>' +
        '<div class="dt-head-actions">' +
          '<button type="button" class="pill-btn" data-action="open-new-group">+ Grupo</button>' +
          '<button type="button" class="btn-primary" style="width:auto;" data-action="open-new-habit">Nuevo hábito</button>' +
        '</div>' +
      '</div>'
    : '<div class="habits-mob-bar">' +
        '<div class="seg-control" role="tablist">' +
          '<button type="button" class="seg-btn' + (habitsSubView === 'active' ? ' active' : '') + '" data-action="set-habits-subview" data-val="active">Activos (' + activeList.length + ')</button>' +
          '<button type="button" class="seg-btn' + (habitsSubView === 'archived' ? ' active' : '') + '" data-action="set-habits-subview" data-val="archived">Archivados (' + archivedList.length + ')</button>' +
        '</div>' +
        '<button type="button" class="pill-btn" data-action="open-new-group">+ Grupo</button>' +
      '</div>';

  var subBarDesktop = IS_DESKTOP
    ? '<div class="habits-mob-bar">' +
        '<div class="seg-control" role="tablist">' +
          '<button type="button" class="seg-btn' + (habitsSubView === 'active' ? ' active' : '') + '" data-action="set-habits-subview" data-val="active">Activos (' + activeList.length + ')</button>' +
          '<button type="button" class="seg-btn' + (habitsSubView === 'archived' ? ' active' : '') + '" data-action="set-habits-subview" data-val="archived">Archivados (' + archivedList.length + ')</button>' +
        '</div>' +
      '</div>'
    : '';

  // Sección de grupos creados (solo en vista Activos)
  var groupsHtml = '';
  if (habitsSubView === 'active' && sortedGroups.length) {
    groupsHtml =
      '<div class="section-kicker">Grupos</div>' +
      '<div class="group-pills-wrap">' +
        sortedGroups.map(function (g) {
          var cnt = activeList.filter(function (h) { return h.group_id === g.id; }).length;
          return (
            '<button type="button" class="group-manage-pill" data-action="open-group-edit" data-id="' + htmlEscape(g.id) + '">' +
              '<span>' + htmlEscape(g.name) + '</span>' +
              '<span class="group-manage-count tabular-nums">' + cnt + '</span>' +
            '</button>'
          );
        }).join('') +
      '</div>';
  }

  var bodyHtml = '';
  if (habitsSubView === 'active') {
    if (!activeList.length) {
      bodyHtml = renderEmptyState(
        'Sin hábitos activos',
        'Añade hábitos ilimitados para construir rutinas positivas o romper malos hábitos.',
        renderHabitIconSvg('check', 24),
        '<button type="button" class="btn-primary" style="width:auto;padding:0 22px;" data-action="open-new-habit">Crear hábito</button>'
      );
    } else {
      var listRows = activeList.map(function (h) {
        var st = computeHabitStats(h, today);
        var grpName = h.group_id && _groupById[h.group_id] ? _groupById[h.group_id].name : '';
        var subParts = [describeHabitFrequency(h)];
        if (h.kind === 'break') subParts.push('Romper hábito');
        if (grpName) subParts.push(grpName);
        return (
          '<div class="habit-swipe-wrap" data-habit-item="' + htmlEscape(h.id) + '">' +
            '<div class="habit-swipe-bg" aria-hidden="true">' +
              '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>' +
              '<span>Archivar</span>' +
            '</div>' +
            '<div class="habit-manage-row">' +
              '<button type="button" class="drag-handle" data-drag-id="' + htmlEscape(h.id) + '" aria-label="Reordenar ' + htmlEscape(h.name) + '">' +
                '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="18" x2="16" y2="18"/></svg>' +
              '</button>' +
              '<div class="habit-manage-click" data-action="open-habit-edit" data-id="' + htmlEscape(h.id) + '" role="button" tabindex="0">' +
                '<div class="icon-wrap" style="background:' + htmlEscape(h.color) + '20;color:' + htmlEscape(h.color) + ';">' +
                  renderHabitIconSvg(h.icon, 18) +
                '</div>' +
                '<div class="habit-manage-info">' +
                  '<div class="row-title">' + htmlEscape(h.name) + '</div>' +
                  '<div class="row-sub">' + htmlEscape(subParts.join(' · ')) + '</div>' +
                '</div>' +
              '</div>' +
              '<div class="habit-manage-stats tabular-nums">' +
                '<span class="hm-streak" style="color:' + htmlEscape(h.color) + ';">' + st.currentStreak + ' d</span>' +
                '<span class="hm-total">' + st.totalCompletions + ' total</span>' +
              '</div>' +
              '<svg class="row-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>' +
            '</div>' +
          '</div>'
        );
      }).join('');

      bodyHtml =
        '<div class="section-kicker">Hábitos activos · arrastra para ordenar</div>' +
        '<div class="group-card" id="habitsManageList">' + listRows + '</div>' +
        (!IS_DESKTOP ? '<div class="board-hint">Desliza una fila hacia la izquierda para archivarla sin perder su historial.</div>' : '');
    }
  } else {
    if (!archivedList.length) {
      bodyHtml = renderEmptyState(
        'No tienes hábitos archivados',
        'Cuando archives un hábito estacional o pausado, se guardará aquí con todo su historial intacto.',
        renderHabitIconSvg('shield', 24)
      );
    } else {
      bodyHtml =
        '<div class="section-kicker">Archivados (historial conservado)</div>' +
        '<div class="group-card">' +
          archivedList.map(function (h) {
            var st = computeHabitStats(h, today);
            return (
              '<div class="group-row">' +
                '<div class="group-row-main">' +
                  '<div class="icon-wrap" style="background:' + htmlEscape(h.color) + '20;color:' + htmlEscape(h.color) + ';">' +
                    renderHabitIconSvg(h.icon, 18) +
                  '</div>' +
                  '<div>' +
                    '<div class="row-title">' + htmlEscape(h.name) + '</div>' +
                    '<div class="row-sub tabular-nums">' + st.totalCompletions + ' días · récord ' + st.longestStreak + ' d</div>' +
                  '</div>' +
                '</div>' +
                '<div class="archived-actions">' +
                  '<button type="button" class="pill-btn" data-action="restore-habit" data-id="' + htmlEscape(h.id) + '">Restaurar</button>' +
                  '<button type="button" class="icon-btn-sm danger-icon" data-action="delete-habit-confirm" data-id="' + htmlEscape(h.id) + '" aria-label="Eliminar definitivamente">' +
                    '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>' +
                  '</button>' +
                '</div>' +
              '</div>'
            );
          }).join('') +
        '</div>';
    }
  }

  return '<div class="tab-enter">' + headHtml + subBarDesktop + groupsHtml + bodyHtml + '</div>';
}

// =============================================================================
// Modales de Hábito y Grupo
// =============================================================================

function closeActiveModal() {
  var root = document.getElementById('modalRoot');
  if (root) root.innerHTML = '';
  unlockBodyScroll();
}

function openHabitModal(habitId) {
  var existing = habitId ? _habitById[habitId] : null;
  var isEdit = !!existing;
  var name = existing ? existing.name : '';
  var desc = existing ? (existing.description || '') : '';
  var kind = existing ? (existing.kind || 'build') : 'build';
  var breakScale = existing ? (existing.break_scale || 'descending') : 'descending';
  var color = existing ? (existing.color || PALETTE[1]) : PALETTE[1];
  var icon = existing ? (existing.icon || 'check') : 'check';
  var freqType = existing ? (existing.frequency_type || 'daily') : 'daily';
  var freqDays = existing && Array.isArray(existing.frequency_days) ? existing.frequency_days.slice() : [1, 3, 5];
  var weeklyTarget = existing ? (existing.weekly_target || 3) : 3;
  var groupId = existing ? (existing.group_id || '') : '';
  var startDate = existing && existing.start_date ? String(existing.start_date).slice(0, 10) : todayKey();

  var sortedGroups = habitGroups.slice().sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });
  var groupOpts = '<option value="">Sin grupo</option>' + sortedGroups.map(function (g) {
    return '<option value="' + htmlEscape(g.id) + '"' + (g.id === groupId ? ' selected' : '') + '>' + htmlEscape(g.name) + '</option>';
  }).join('');

  var colorDots = PALETTE.map(function (hex) {
    return (
      '<button type="button" class="color-swatch' + (hex.toLowerCase() === color.toLowerCase() ? ' active' : '') + '" data-action="pick-habit-color" data-val="' + hex + '" style="background:' + hex + ';" aria-label="Color ' + hex + '"></button>'
    );
  }).join('');

  var iconKeys = Object.keys(HABIT_ICON_PATHS);
  var iconBtns = iconKeys.map(function (ik) {
    return (
      '<button type="button" class="icon-swatch' + (ik === icon ? ' active' : '') + '" data-action="pick-habit-icon" data-val="' + ik + '" aria-label="Icono ' + ik + '">' +
        renderHabitIconSvg(ik, 18) +
      '</button>'
    );
  }).join('');

  var dayBtns = WEEKDAYS_SHORT.map(function (lbl, idx) {
    var iso = idx + 1;
    var active = freqDays.indexOf(iso) !== -1;
    return '<button type="button" class="weekday-pill' + (active ? ' active' : '') + '" data-action="toggle-custom-day" data-day="' + iso + '">' + lbl + '</button>';
  }).join('');

  var root = document.getElementById('modalRoot');
  if (!root) return;

  root.innerHTML =
    '<div class="modal-bg visible" id="habitModalBg" data-action="close-modal-bg">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="habitModalTitle">' +
        '<div class="modal-handle"></div>' +
        '<div class="modal-head">' +
          '<h2 class="modal-title" id="habitModalTitle">' + (isEdit ? 'Editar hábito' : 'Nuevo hábito') + '</h2>' +
          '<button type="button" class="icon-btn-sm" data-action="close-modal" aria-label="Cerrar">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
          '</button>' +
        '</div>' +

        '<form id="habitForm" data-edit-id="' + htmlEscape(habitId || '') + '">' +
          '<div class="form-field">' +
            '<label class="form-label" for="hmName">Nombre</label>' +
            '<input type="text" id="hmName" class="form-input" maxlength="80" placeholder="Ej. Leer 20 minutos, Entrenar, Sin azúcar..." value="' + htmlEscape(name) + '" required>' +
          '</div>' +

          '<div class="form-field">' +
            '<label class="form-label" for="hmDesc">Descripción breve (opcional)</label>' +
            '<input type="text" id="hmDesc" class="form-input" maxlength="300" placeholder="Motivo o regla personal" value="' + htmlEscape(desc) + '">' +
          '</div>' +

          '<div class="form-field">' +
            '<label class="form-label">Tipo de hábito</label>' +
            '<div class="seg-control seg-full" id="hmKindSeg" data-val="' + htmlEscape(kind) + '">' +
              '<button type="button" class="seg-btn' + (kind === 'build' ? ' active' : '') + '" data-action="pick-habit-kind" data-val="build">Construir</button>' +
              '<button type="button" class="seg-btn' + (kind === 'break' ? ' active' : '') + '" data-action="pick-habit-kind" data-val="break">Romper mal hábito</button>' +
            '</div>' +
          '</div>' +

          '<div class="form-field' + (kind === 'break' ? '' : ' is-hidden') + '" id="hmBreakScaleWrap">' +
            '<label class="form-label">Escala de color al romper hábito</label>' +
            '<div class="seg-control seg-full" id="hmBreakScaleSeg" data-val="' + htmlEscape(breakScale) + '">' +
              '<button type="button" class="seg-btn' + (breakScale === 'descending' ? ' active' : '') + '" data-action="pick-break-scale" data-val="descending">Descendente (se calma)</button>' +
              '<button type="button" class="seg-btn' + (breakScale === 'ascending' ? ' active' : '') + '" data-action="pick-break-scale" data-val="ascending">Ascendente (se intensifica)</button>' +
            '</div>' +
          '</div>' +

          '<div class="form-field">' +
            '<label class="form-label">Color de la cadena</label>' +
            '<div class="color-swatch-grid" id="hmColorGrid" data-val="' + htmlEscape(color) + '">' + colorDots + '</div>' +
          '</div>' +

          '<div class="form-field">' +
            '<label class="form-label">Icono</label>' +
            '<div class="icon-swatch-grid" id="hmIconGrid" data-val="' + htmlEscape(icon) + '">' + iconBtns + '</div>' +
          '</div>' +

          '<div class="form-field">' +
            '<label class="form-label" for="hmFreq">Frecuencia</label>' +
            '<select id="hmFreq" class="form-select" data-action="change-habit-freq">' +
              '<option value="daily"' + (freqType === 'daily' ? ' selected' : '') + '>Todos los días</option>' +
              '<option value="weekdays"' + (freqType === 'weekdays' ? ' selected' : '') + '>Lunes a viernes (sin fines de semana)</option>' +
              '<option value="custom_days"' + (freqType === 'custom_days' ? ' selected' : '') + '>Días concretos de la semana</option>' +
              '<option value="weekly_target"' + (freqType === 'weekly_target' ? ' selected' : '') + '>Meta flexible por semana</option>' +
            '</select>' +
          '</div>' +

          '<div class="form-field' + (freqType === 'custom_days' ? '' : ' is-hidden') + '" id="hmCustomDaysWrap">' +
            '<label class="form-label">Selecciona los días</label>' +
            '<div class="weekday-pills-row" id="hmCustomDaysRow">' + dayBtns + '</div>' +
          '</div>' +

          '<div class="form-field' + (freqType === 'weekly_target' ? '' : ' is-hidden') + '" id="hmWeeklyTargetWrap">' +
            '<label class="form-label" for="hmWeeklyTarget">Objetivo semanal</label>' +
            '<select id="hmWeeklyTarget" class="form-select">' +
              [1, 2, 3, 4, 5, 6].map(function (n) {
                return '<option value="' + n + '"' + (n === weeklyTarget ? ' selected' : '') + '>' + n + (n === 1 ? ' día por semana' : ' días por semana') + '</option>';
              }).join('') +
            '</select>' +
          '</div>' +

          '<div class="form-row-2">' +
            '<div class="form-field">' +
              '<label class="form-label" for="hmGroup">Grupo</label>' +
              '<select id="hmGroup" class="form-select">' + groupOpts + '</select>' +
            '</div>' +
            '<div class="form-field">' +
              '<label class="form-label" for="hmStartDate">Fecha de inicio</label>' +
              '<input type="date" id="hmStartDate" class="form-input tabular-nums" value="' + htmlEscape(startDate) + '">' +
            '</div>' +
          '</div>' +

          (isEdit
            ? '<div class="modal-danger-row">' +
                '<button type="button" class="btn-secondary" data-action="archive-habit" data-id="' + htmlEscape(habitId) + '">Archivar</button>' +
                '<button type="button" class="btn-danger-soft" data-action="delete-habit-confirm" data-id="' + htmlEscape(habitId) + '">Eliminar</button>' +
              '</div>'
            : '') +

          '<div class="modal-btns">' +
            '<button type="button" class="btn-secondary" data-action="close-modal">Cancelar</button>' +
            '<button type="button" class="btn-primary" data-action="save-habit-form">' + (isEdit ? 'Guardar cambios' : 'Crear hábito') + '</button>' +
          '</div>' +
        '</form>' +
      '</div>' +
    '</div>';

  lockBodyScroll();
  var nameInput = document.getElementById('hmName');
  if (nameInput && !isEdit) setTimeout(function () { nameInput.focus(); }, 60);
}

async function saveHabitFromModal() {
  if (!currentUser) return;
  var form = document.getElementById('habitForm');
  if (!form) return;
  var editId = form.getAttribute('data-edit-id') || '';
  var existing = editId ? _habitById[editId] : null;
  var name = (document.getElementById('hmName').value || '').trim();
  if (!name) {
    showSuccessToast('Escribe un nombre para el hábito');
    return;
  }

  var desc = (document.getElementById('hmDesc').value || '').trim().slice(0, 300);
  var kind = (document.getElementById('hmKindSeg').getAttribute('data-val')) || 'build';
  var breakScale = (document.getElementById('hmBreakScaleSeg').getAttribute('data-val')) || 'descending';
  var color = (document.getElementById('hmColorGrid').getAttribute('data-val')) || PALETTE[1];
  var icon = (document.getElementById('hmIconGrid').getAttribute('data-val')) || 'check';
  var freqType = document.getElementById('hmFreq').value || 'daily';
  var groupId = document.getElementById('hmGroup').value || null;
  var startDate = document.getElementById('hmStartDate').value || todayKey();
  var weeklyTarget = freqType === 'weekly_target'
    ? parseInt(document.getElementById('hmWeeklyTarget').value, 10) || 3
    : (freqType === 'weekdays' ? 5 : 7);

  var customDays = [1, 2, 3, 4, 5, 6, 7];
  if (freqType === 'weekdays') {
    customDays = [1, 2, 3, 4, 5];
  } else if (freqType === 'custom_days') {
    customDays = [];
    document.querySelectorAll('#hmCustomDaysRow .weekday-pill.active').forEach(function (b) {
      customDays.push(parseInt(b.getAttribute('data-day'), 10));
    });
    if (!customDays.length) {
      showSuccessToast('Elige al menos un día de la semana');
      return;
    }
  }

  var nowIso = new Date().toISOString();
  var maxSort = habits.reduce(function (acc, h) { return Math.max(acc, h.sort_order || 0); }, -1);
  var record = {
    id: existing ? existing.id : generateUuid(),
    user_id: currentUser.id,
    group_id: groupId,
    name: name.slice(0, 80),
    description: desc,
    kind: kind,
    break_scale: breakScale,
    color: color,
    icon: icon,
    frequency_type: freqType,
    frequency_days: customDays,
    weekly_target: weeklyTarget,
    start_date: startDate,
    sort_order: existing ? existing.sort_order : (maxSort + 1),
    archived_at: existing ? existing.archived_at : null,
    created_at: existing ? existing.created_at : nowIso,
    updated_at: nowIso
  };

  if (existing) {
    var idx = habits.findIndex(function (h) { return h.id === existing.id; });
    if (idx >= 0) habits[idx] = record;
  } else {
    habits.push(record);
  }

  rebuildHabitIndexes(habitGroups, habits, habitLogs);
  closeActiveModal();
  renderCurrentView();
  showSuccessToast(existing ? 'Hábito actualizado' : 'Hábito creado');

  var res = await persistOp('habits', 'upsert', record, record.id);
  if (res && res.error) {
    console.error('Error guardando hábito:', res.error);
    showSuccessToast('No se pudo guardar en Supabase');
  }
}

async function archiveHabitById(habitId, silentUndo) {
  var h = _habitById[habitId];
  if (!h) return;
  h.archived_at = new Date().toISOString();
  h.updated_at = h.archived_at;
  rebuildHabitIndexes(habitGroups, habits, habitLogs);
  closeActiveModal();
  renderCurrentView();
  if (!silentUndo) {
    showUndoToast('Hábito archivado', function () {
      restoreHabitById(habitId);
    });
  }
  await persistOp('habits', 'update', { archived_at: h.archived_at, updated_at: h.updated_at }, h.id);
}

async function restoreHabitById(habitId) {
  var h = _habitById[habitId];
  if (!h) return;
  h.archived_at = null;
  h.updated_at = new Date().toISOString();
  rebuildHabitIndexes(habitGroups, habits, habitLogs);
  renderCurrentView();
  showSuccessToast('Hábito restaurado');
  await persistOp('habits', 'update', { archived_at: null, updated_at: h.updated_at }, h.id);
}

function openDeleteHabitConfirm(habitId) {
  var h = _habitById[habitId];
  if (!h) return;
  var root = document.getElementById('modalRoot');
  if (!root) return;
  root.innerHTML =
    '<div class="modal-bg visible" data-action="close-modal-bg">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="delHabitTitle">' +
        '<div class="modal-handle"></div>' +
        '<div class="section-kicker" style="color:var(--red);">Eliminar definitivamente</div>' +
        '<h2 class="modal-title" id="delHabitTitle">' + htmlEscape(h.name) + '</h2>' +
        '<p class="modal-sub" style="margin-top:8px;">Se borrarán este hábito y todos sus registros históricos y notas. Si prefieres conservar tu historial, puedes archivarlo.</p>' +
        '<div class="modal-btns">' +
          '<button type="button" class="btn-secondary" data-action="close-modal">Cancelar</button>' +
          '<button type="button" class="btn-danger" data-action="delete-habit-execute" data-id="' + htmlEscape(habitId) + '">Eliminar</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  lockBodyScroll();
}

async function deleteHabitExecute(habitId) {
  habits = habits.filter(function (h) { return h.id !== habitId; });
  habitLogs = habitLogs.filter(function (l) { return l.habit_id !== habitId; });
  rebuildHabitIndexes(habitGroups, habits, habitLogs);
  closeActiveModal();
  renderCurrentView();
  showSuccessToast('Hábito eliminado');
  await persistOp('habits', 'delete', null, habitId);
}

function openGroupModal(groupId) {
  var existing = groupId ? _groupById[groupId] : null;
  var root = document.getElementById('modalRoot');
  if (!root) return;

  root.innerHTML =
    '<div class="modal-bg visible" data-action="close-modal-bg">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="groupModalTitle">' +
        '<div class="modal-handle"></div>' +
        '<div class="modal-head">' +
          '<h2 class="modal-title" id="groupModalTitle">' + (existing ? 'Editar grupo' : 'Nuevo grupo') + '</h2>' +
          '<button type="button" class="icon-btn-sm" data-action="close-modal" aria-label="Cerrar">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
          '</button>' +
        '</div>' +
        '<div class="form-field">' +
          '<label class="form-label" for="gmName">Nombre de la sección</label>' +
          '<input type="text" id="gmName" class="form-input" maxlength="60" placeholder="Ej. Mañana, Salud, Enfoque, Noche..." value="' + htmlEscape(existing ? existing.name : '') + '">' +
        '</div>' +
        (existing
          ? '<div style="margin-top:10px;"><button type="button" class="btn-danger-soft" style="width:100%;" data-action="delete-group" data-id="' + htmlEscape(groupId) + '">Eliminar grupo (conserva sus hábitos)</button></div>'
          : '') +
        '<div class="modal-btns">' +
          '<button type="button" class="btn-secondary" data-action="close-modal">Cancelar</button>' +
          '<button type="button" class="btn-primary" data-action="save-group-form" data-edit-id="' + htmlEscape(groupId || '') + '">Guardar</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  lockBodyScroll();
  var inp = document.getElementById('gmName');
  if (inp) setTimeout(function () { inp.focus(); }, 60);
}

async function saveGroupFromModal(editId) {
  if (!currentUser) return;
  var name = (document.getElementById('gmName').value || '').trim();
  if (!name) {
    showSuccessToast('Escribe un nombre para el grupo');
    return;
  }
  var existing = editId ? _groupById[editId] : null;
  var nowIso = new Date().toISOString();
  var maxSort = habitGroups.reduce(function (acc, g) { return Math.max(acc, g.sort_order || 0); }, -1);
  var record = {
    id: existing ? existing.id : generateUuid(),
    user_id: currentUser.id,
    name: name.slice(0, 60),
    sort_order: existing ? existing.sort_order : (maxSort + 1),
    collapsed: existing ? !!existing.collapsed : false,
    created_at: existing ? existing.created_at : nowIso,
    updated_at: nowIso
  };
  if (existing) {
    var idx = habitGroups.findIndex(function (g) { return g.id === existing.id; });
    if (idx >= 0) habitGroups[idx] = record;
  } else {
    habitGroups.push(record);
  }
  rebuildHabitIndexes(habitGroups, habits, habitLogs);
  closeActiveModal();
  renderCurrentView();
  showSuccessToast(existing ? 'Grupo actualizado' : 'Grupo creado');
  await persistOp('habit_groups', 'upsert', record, record.id);
}

async function deleteGroupById(groupId) {
  habitGroups = habitGroups.filter(function (g) { return g.id !== groupId; });
  habits.forEach(function (h) {
    if (h.group_id === groupId) h.group_id = null;
  });
  if (boardFilter === 'group:' + groupId) boardFilter = 'all';
  rebuildHabitIndexes(habitGroups, habits, habitLogs);
  closeActiveModal();
  renderCurrentView();
  showSuccessToast('Grupo eliminado');
  await persistOp('habit_groups', 'delete', null, groupId);
}

// Drag-and-drop para reordenar hábitos (Pointer Events: táctil + ratón)
document.addEventListener('pointerdown', function (e) {
  var handle = e.target.closest('.drag-handle[data-drag-id]');
  if (!handle) return;
  var itemEl = handle.closest('.habit-swipe-wrap');
  var listEl = document.getElementById('habitsManageList');
  if (!itemEl || !listEl) return;
  e.preventDefault();
  _dragState = {
    id: handle.getAttribute('data-drag-id'),
    el: itemEl,
    list: listEl
  };
  itemEl.classList.add('is-dragging');
  try { handle.setPointerCapture(e.pointerId); } catch (err) {}
});

document.addEventListener('pointermove', function (e) {
  if (!_dragState) return;
  var siblings = Array.prototype.slice.call(_dragState.list.querySelectorAll('.habit-swipe-wrap:not(.is-dragging)'));
  var afterEl = null;
  for (var i = 0; i < siblings.length; i++) {
    var box = siblings[i].getBoundingClientRect();
    if (e.clientY < box.top + box.height / 2) {
      afterEl = siblings[i];
      break;
    }
  }
  if (afterEl) _dragState.list.insertBefore(_dragState.el, afterEl);
  else _dragState.list.appendChild(_dragState.el);
});

document.addEventListener('pointerup', function () {
  if (!_dragState) return;
  var list = _dragState.list;
  _dragState.el.classList.remove('is-dragging');
  _dragState = null;

  var orderIds = Array.prototype.slice.call(list.querySelectorAll('.habit-swipe-wrap')).map(function (el) {
    return el.getAttribute('data-habit-item');
  });
  var changed = [];
  var nowIso = new Date().toISOString();
  orderIds.forEach(function (id, idx) {
    var h = _habitById[id];
    if (h && h.sort_order !== idx) {
      h.sort_order = idx;
      h.updated_at = nowIso;
      changed.push(h);
    }
  });
  if (changed.length) {
    changed.forEach(function (h) {
      persistOp('habits', 'update', { sort_order: h.sort_order, updated_at: h.updated_at }, h.id);
    });
  }
});

// Swipe táctil hacia la izquierda en móvil (archivar hábito, única vibración háptica permitida)
document.addEventListener('touchstart', function (e) {
  if (IS_DESKTOP || !e.touches || e.touches.length !== 1) return;
  if (e.target.closest('.drag-handle')) return;
  var wrap = e.target.closest('.habit-swipe-wrap');
  if (!wrap) return;
  var row = wrap.querySelector('.habit-manage-row');
  if (!row) return;
  _swipeState = {
    wrap: wrap,
    row: row,
    id: wrap.getAttribute('data-habit-item'),
    startX: e.touches[0].clientX,
    startY: e.touches[0].clientY,
    dx: 0,
    locked: false,
    vibrated: false
  };
}, { passive: true });

document.addEventListener('touchmove', function (e) {
  if (!_swipeState || !e.touches || !e.touches.length) return;
  var dx = e.touches[0].clientX - _swipeState.startX;
  var dy = e.touches[0].clientY - _swipeState.startY;
  if (!_swipeState.locked) {
    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 10) {
      _swipeState = null;
      return;
    }
    if (dx < -12) _swipeState.locked = true;
    else return;
  }
  _swipeState.dx = Math.max(-130, Math.min(0, dx));
  _swipeState.row.style.transition = 'none';
  _swipeState.row.style.transform = 'translateX(' + _swipeState.dx + 'px)';
  if (_swipeState.dx <= -80 && !_swipeState.vibrated) {
    _swipeState.vibrated = true;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(10); } catch (err) {}
    }
  }
}, { passive: true });

document.addEventListener('touchend', function () {
  if (!_swipeState) return;
  var st = _swipeState;
  _swipeState = null;
  st.row.style.transition = 'transform 0.22s cubic-bezier(0.16, 1, 0.30, 1)';
  if (st.dx <= -80) {
    st.row.style.transform = 'translateX(-100%)';
    setTimeout(function () {
      archiveHabitById(st.id, false);
    }, 180);
  } else {
    st.row.style.transform = 'translateX(0)';
  }
});

// =============================================================================
// Pestaña Ajustes y Enrutador Principal
// =============================================================================

function renderSettingsTab() {
  var themePref = getThemePref();
  var weekStart = getWeekStartPref();
  var boardDir = getBoardDirectionPref();
  var email = currentUser && currentUser.email ? currentUser.email : '—';
  var pendingTotal = typeof getPendingSyncTotal === 'function' ? getPendingSyncTotal() : 0;
  var issuesCount = typeof getSyncIssues === 'function' ? getSyncIssues().length : 0;

  return (
    '<div class="tab-enter">' +
      (IS_DESKTOP
        ? '<div class="dt-page-head"><div><h1 class="dt-page-title">Ajustes</h1><p class="dt-page-sub">Preferencias, sincronización cifrada, copias de seguridad y exportación</p></div></div>'
        : '') +

      '<div class="section-kicker">Apariencia y tablero</div>' +
      '<div class="group-card">' +
        '<div class="group-row">' +
          '<div class="group-row-main">' +
            '<div class="icon-wrap">' + renderHabitIconSvg('sun', 18) + '</div>' +
            '<div><div class="row-title">Tema</div><div class="row-sub">Claro, oscuro o según el sistema</div></div>' +
          '</div>' +
          '<div class="seg-control" role="group" aria-label="Tema">' +
            '<button type="button" class="seg-btn' + (themePref === 'auto' ? ' active' : '') + '" data-action="set-theme" data-val="auto">Auto</button>' +
            '<button type="button" class="seg-btn' + (themePref === 'light' ? ' active' : '') + '" data-action="set-theme" data-val="light">Claro</button>' +
            '<button type="button" class="seg-btn' + (themePref === 'dark' ? ' active' : '') + '" data-action="set-theme" data-val="dark">Oscuro</button>' +
          '</div>' +
        '</div>' +
        '<div class="group-row">' +
          '<div class="group-row-main">' +
            '<div class="icon-wrap">' + renderHabitIconSvg('clock', 18) + '</div>' +
            '<div><div class="row-title">Inicio de semana</div><div class="row-sub">Afecta a metas semanales y calendario</div></div>' +
          '</div>' +
          '<div class="seg-control" role="group" aria-label="Inicio de semana">' +
            '<button type="button" class="seg-btn' + (weekStart === 1 ? ' active' : '') + '" data-action="set-week-start" data-val="1">Lunes</button>' +
            '<button type="button" class="seg-btn' + (weekStart === 0 ? ' active' : '') + '" data-action="set-week-start" data-val="0">Domingo</button>' +
          '</div>' +
        '</div>' +
        '<div class="group-row">' +
          '<div class="group-row-main">' +
            '<div class="icon-wrap">' + renderHabitIconSvg('compass', 18) + '</div>' +
            '<div><div class="row-title">Posición de Hoy</div><div class="row-sub">Columna actual en el tablero</div></div>' +
          '</div>' +
          '<div class="seg-control" role="group" aria-label="Posición de Hoy">' +
            '<button type="button" class="seg-btn' + (boardDir === 'today-right' ? ' active' : '') + '" data-action="set-board-dir" data-val="today-right">Derecha</button>' +
            '<button type="button" class="seg-btn' + (boardDir === 'today-left' ? ' active' : '') + '" data-action="set-board-dir" data-val="today-left">Izquierda</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="section-kicker" style="margin-top:16px;">Sincronización y caché cifrada</div>' +
      '<div class="group-card">' +
        '<div class="group-row">' +
          '<div class="group-row-main">' +
            '<div class="icon-wrap">' + renderHabitIconSvg('bolt', 18) + '</div>' +
            '<div>' +
              '<div class="row-title">Estado multi-dispositivo</div>' +
              '<div class="row-sub" id="settingsSyncSummary">Comprobando sincronización...</div>' +
            '</div>' +
          '</div>' +
          '<div class="settings-row-btns">' +
            '<button type="button" class="pill-btn" data-action="open-sync-tray">Bandeja' +
              '<span class="sync-tray-badge tabular-nums' + (pendingTotal > 0 ? '' : ' is-hidden') + (issuesCount > 0 ? ' is-danger' : '') + '">' + (pendingTotal > 0 ? pendingTotal : '') + '</span>' +
            '</button>' +
            '<button type="button" class="pill-btn" data-action="force-resync">Sincronizar</button>' +
          '</div>' +
        '</div>' +
        '<div class="group-row">' +
          '<div class="group-row-main">' +
            '<div class="icon-wrap">' + renderHabitIconSvg('shield', 18) + '</div>' +
            '<div><div class="row-title">Caché local AES-GCM</div><div class="row-sub">Limpia IndexedDB y reconstruye desde Supabase</div></div>' +
          '</div>' +
          '<button type="button" class="pill-btn" data-action="clear-local-cache">Regenerar</button>' +
        '</div>' +
      '</div>' +

      '<div class="section-kicker" style="margin-top:16px;">Exportación e informes</div>' +
      '<div class="group-card">' +
        '<div class="group-row">' +
          '<div class="group-row-main">' +
            '<div class="icon-wrap">' + renderHabitIconSvg('book', 18) + '</div>' +
            '<div><div class="row-title">Exportar informe o tabla</div><div class="row-sub">PDF White Edition A4, Excel (.xlsx) o CSV por periodo</div></div>' +
          '</div>' +
          '<button type="button" class="pill-btn" data-action="open-export-modal">Exportar</button>' +
        '</div>' +
      '</div>' +

      '<div class="section-kicker" style="margin-top:16px;">Copias de seguridad y restauración</div>' +
      '<div class="group-card">' +
        '<div class="group-row">' +
          '<div class="group-row-main">' +
            '<div class="icon-wrap">' + renderHabitIconSvg('star', 18) + '</div>' +
            '<div>' +
              '<div class="row-title">Copias en la nube</div>' +
              '<div class="row-sub" id="cloudBackupStatusSub">Copias automáticas cada 5 días (retención de 3)</div>' +
            '</div>' +
          '</div>' +
          '<div class="settings-row-btns">' +
            '<button type="button" class="pill-btn" data-action="cloud-backup-now">Crear copia</button>' +
            '<button type="button" class="pill-btn" data-action="cloud-restore-preview">Restaurar</button>' +
          '</div>' +
        '</div>' +
        '<div class="group-row">' +
          '<div class="group-row-main">' +
            '<div class="icon-wrap">' + renderHabitIconSvg('code', 18) + '</div>' +
            '<div><div class="row-title">Copia local JSON</div><div class="row-sub">Descarga o importa un archivo .json completo</div></div>' +
          '</div>' +
          '<div class="settings-row-btns">' +
            '<button type="button" class="pill-btn" data-action="export-backup-json">Descargar JSON</button>' +
            '<button type="button" class="pill-btn" data-action="import-backup-json">Importar JSON</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="section-kicker" style="margin-top:16px;">Versión y cuenta</div>' +
      '<div class="group-card">' +
        '<div class="group-row">' +
          '<div class="group-row-main">' +
            '<div class="icon-wrap">' + renderHabitIconSvg('heart', 18) + '</div>' +
            '<div><div class="row-title">Sesión activa</div><div class="row-sub">' + htmlEscape(email) + '</div></div>' +
          '</div>' +
          '<button type="button" class="pill-btn" data-action="sign-out">Cerrar sesión</button>' +
        '</div>' +
        '<div class="group-row">' +
          '<div class="group-row-main">' +
            '<div class="icon-wrap">' + renderHabitIconSvg('target', 18) + '</div>' +
            '<div><div class="row-title">habtrack</div><div class="row-sub tabular-nums">v' + htmlEscape(APP_VERSION) + ' · ' + htmlEscape(APP_PUBLISHED_AT) + '</div></div>' +
          '</div>' +
          '<button type="button" class="pill-btn is-hidden" id="settingsSwUpdateBtn" data-action="apply-sw-update">Actualizar</button>' +
        '</div>' +
      '</div>' +

      '<div class="section-kicker" style="margin-top:16px;color:var(--red);">Zona de peligro</div>' +
      '<div class="group-card danger-card">' +
        '<div class="group-row">' +
          '<div class="group-row-main">' +
            '<div class="icon-wrap danger-icon-wrap">' + renderHabitIconSvg('flame', 18) + '</div>' +
            '<div><div class="row-title">Vaciar registros diarios</div><div class="row-sub">Borra el historial pero conserva tus hábitos y grupos</div></div>' +
          '</div>' +
          '<button type="button" class="btn-danger-soft btn-compact" data-action="open-danger-modal" data-mode="logs_only">Vaciar</button>' +
        '</div>' +
        '<div class="group-row">' +
          '<div class="group-row-main">' +
            '<div class="icon-wrap danger-icon-wrap">' + renderHabitIconSvg('shield', 18) + '</div>' +
            '<div><div class="row-title">Restablecer cuenta completa</div><div class="row-sub">Elimina hábitos, grupos y registros tras descargar copia</div></div>' +
          '</div>' +
          '<button type="button" class="btn-danger-soft btn-compact" data-action="open-danger-modal" data-mode="all">Restablecer</button>' +
        '</div>' +
      '</div>' +
    '</div>'
  );
}

function renderAnalyticsPlaceholder() {
  return (
    '<div class="tab-enter">' +
      (IS_DESKTOP
        ? '<div class="dt-page-head"><div><h1 class="dt-page-title">Análisis</h1><p class="dt-page-sub">Heatmap anual de 365 días, rachas y diario de notas</p></div></div>'
        : '') +
      renderEmptyState(
        'Análisis avanzado en Fase 3',
        'Aquí verás el heatmap anual de 365 días, curvas de consistencia, distribución por día de la semana y diario completo de notas.',
        renderHabitIconSvg('flame', 24)
      ) +
    '</div>'
  );
}

function renderCurrentView() {
  var target = IS_DESKTOP
    ? document.getElementById('dtTabContent')
    : document.getElementById('tabContent');
  if (!target) return;

  if (activeTab === 0 && typeof renderBoardTab === 'function') {
    target.innerHTML = renderBoardTab();
    return;
  }
  if (typeof updateHeaderTodayPulse === 'function') updateHeaderTodayPulse();
  if (activeTab === 1) {
    target.innerHTML = renderHabitsTab();
    return;
  }
  if (activeTab === 2) {
    target.innerHTML = typeof renderAnalyticsTab === 'function' ? renderAnalyticsTab() : renderAnalyticsPlaceholder();
    if (typeof mountAnalyticsCharts === 'function') {
      requestAnimationFrame(function () { mountAnalyticsCharts(); });
    }
    return;
  }
  target.innerHTML = renderSettingsTab();
  if (typeof updateSyncStatusDom === 'function') updateSyncStatusDom();
  if (typeof updateCloudBackupDom === 'function') updateCloudBackupDom();
  if (typeof refreshCloudBackupStatus === 'function') refreshCloudBackupStatus();
}

async function signOutUser() {
  if (typeof safeSignOutUser === 'function') {
    return safeSignOutUser();
  }
  if (!sb) return;
  try {
    await sb.auth.signOut();
  } catch (e) {}
  currentUser = null;
  habits = [];
  habitGroups = [];
  habitLogs = [];
  _dataLoadedForUser = '';
  rebuildHabitIndexes([], [], []);
  showAuth();
}

// =============================================================================
// Delegación Centralizada de Eventos (CSP strict: 0 handlers inline)
// =============================================================================

document.addEventListener('click', function (e) {
  var trigger = e.target.closest('[data-action]');
  if (!trigger) return;
  var action = trigger.getAttribute('data-action');

  if (action === 'close-modal-bg') {
    if (e.target === trigger) closeActiveModal();
    return;
  }
  if (action === 'close-modal') {
    closeActiveModal();
    return;
  }
  if (action === 'switch-auth-tab') switchAuthTab(trigger.getAttribute('data-mode'));
  else if (action === 'toggle-auth-pass') toggleAuthPass(trigger.getAttribute('data-id'), trigger);
  else if (action === 'submit-auth') submitAuth();
  else if (action === 'send-magic-link') sendMagicLink();
  else if (action === 'send-password-reset') sendPasswordReset();
  else if (action === 'show-auth-form') showAuthForm();
  else if (action === 'switch-tab') switchTab(trigger.getAttribute('data-tab'));
  else if (action === 'cycle-theme') cycleTheme();
  else if (action === 'set-theme') {
    setThemePref(trigger.getAttribute('data-val'));
    renderCurrentView();
  } else if (action === 'set-week-start') {
    setWeekStartPref(parseInt(trigger.getAttribute('data-val'), 10));
    invalidateHabitStatsCache();
    renderCurrentView();
  } else if (action === 'set-board-dir') {
    setBoardDirectionPref(trigger.getAttribute('data-val'));
    renderCurrentView();
  } else if (action === 'jump-today') {
    onJumpToday();
  } else if (action === 'shift-board') {
    shiftBoardDays(parseInt(trigger.getAttribute('data-delta'), 10) || 0);
  } else if (action === 'set-board-filter') {
    boardFilter = trigger.getAttribute('data-val') || 'all';
    renderCurrentView();
  } else if (action === 'toggle-group-collapse') {
    toggleGroupCollapse(trigger.getAttribute('data-id'));
  } else if (action === 'board-cell-tap') {
    handleBoardCellTap(trigger.getAttribute('data-habit-id'), trigger.getAttribute('data-date'), trigger);
  } else if (action === 'select-day-status') {
    var grid = document.getElementById('dayStatusGrid');
    if (grid) {
      grid.setAttribute('data-selected', trigger.getAttribute('data-val') || '');
      grid.querySelectorAll('.day-status-opt').forEach(function (b) {
        b.classList.toggle('active', b === trigger);
      });
    }
  } else if (action === 'save-day-detail') {
    var hid = trigger.getAttribute('data-habit-id');
    var dk = trigger.getAttribute('data-date');
    var gEl = document.getElementById('dayStatusGrid');
    var statusVal = gEl ? gEl.getAttribute('data-selected') : 'done';
    var noteVal = (document.getElementById('dayNoteInput') || {}).value || '';
    closeActiveModal();
    setHabitDayState(hid, dk, statusVal, noteVal, { silentUndo: statusVal !== '' }).then(function () {
      if (activeTab === 2) renderCurrentView();
    });
  } else if (action === 'open-day-detail-direct') {
    openDayDetailModal(trigger.getAttribute('data-habit-id'), trigger.getAttribute('data-date'));
  } else if (action === 'set-analytics-range') {
    analyticsRange = parseInt(trigger.getAttribute('data-val'), 10) || 30;
    renderCurrentView();
  } else if (action === 'focus-analytics-habit') {
    analyticsHabitId = trigger.getAttribute('data-id') || 'all';
    renderCurrentView();
  } else if (action === 'shift-detail-month') {
    var dlt = parseInt(trigger.getAttribute('data-delta'), 10) || 0;
    _detailCalMonth += dlt;
    if (_detailCalMonth < 0) { _detailCalMonth = 11; _detailCalYear--; }
    else if (_detailCalMonth > 11) { _detailCalMonth = 0; _detailCalYear++; }
    renderCurrentView();
  } else if (action === 'open-new-habit') {
    openHabitModal(null);
  } else if (action === 'open-habit-edit') {
    openHabitModal(trigger.getAttribute('data-id'));
  } else if (action === 'pick-habit-kind') {
    var kv = trigger.getAttribute('data-val') || 'build';
    var kSeg = document.getElementById('hmKindSeg');
    if (kSeg) {
      kSeg.setAttribute('data-val', kv);
      kSeg.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.toggle('active', b === trigger); });
    }
    var bWrap = document.getElementById('hmBreakScaleWrap');
    if (bWrap) bWrap.classList.toggle('is-hidden', kv !== 'break');
  } else if (action === 'pick-break-scale') {
    var bv = trigger.getAttribute('data-val') || 'descending';
    var bSeg = document.getElementById('hmBreakScaleSeg');
    if (bSeg) {
      bSeg.setAttribute('data-val', bv);
      bSeg.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.toggle('active', b === trigger); });
    }
  } else if (action === 'pick-habit-color') {
    var cv = trigger.getAttribute('data-val');
    var cg = document.getElementById('hmColorGrid');
    if (cg && cv) {
      cg.setAttribute('data-val', cv);
      cg.querySelectorAll('.color-swatch').forEach(function (b) { b.classList.toggle('active', b === trigger); });
    }
  } else if (action === 'pick-habit-icon') {
    var iv = trigger.getAttribute('data-val');
    var ig = document.getElementById('hmIconGrid');
    if (ig && iv) {
      ig.setAttribute('data-val', iv);
      ig.querySelectorAll('.icon-swatch').forEach(function (b) { b.classList.toggle('active', b === trigger); });
    }
  } else if (action === 'toggle-custom-day') {
    trigger.classList.toggle('active');
  } else if (action === 'save-habit-form') {
    saveHabitFromModal();
  } else if (action === 'archive-habit') {
    archiveHabitById(trigger.getAttribute('data-id'), false);
  } else if (action === 'restore-habit') {
    restoreHabitById(trigger.getAttribute('data-id'));
  } else if (action === 'delete-habit-confirm') {
    openDeleteHabitConfirm(trigger.getAttribute('data-id'));
  } else if (action === 'delete-habit-execute') {
    deleteHabitExecute(trigger.getAttribute('data-id'));
  } else if (action === 'set-habits-subview') {
    habitsSubView = trigger.getAttribute('data-val') === 'archived' ? 'archived' : 'active';
    renderCurrentView();
  } else if (action === 'open-new-group') {
    openGroupModal(null);
  } else if (action === 'open-group-edit') {
    openGroupModal(trigger.getAttribute('data-id'));
  } else if (action === 'save-group-form') {
    saveGroupFromModal(trigger.getAttribute('data-edit-id') || '');
  } else if (action === 'delete-group') {
    deleteGroupById(trigger.getAttribute('data-id'));
  } else if (action === 'open-sync-tray') {
    openSyncTrayModal();
  } else if (action === 'retry-sync-queue') {
    retrySyncQueueNow();
  } else if (action === 'retry-sync-issues') {
    retrySyncIssuesNow();
  } else if (action === 'download-sync-rescue') {
    downloadSyncRescueJson();
  } else if (action === 'clear-sync-issues') {
    clearSyncIssues();
    closeActiveModal();
    showSuccessToast('Incidencias descartadas');
  } else if (action === 'force-resync') {
    forceResyncNow();
  } else if (action === 'clear-local-cache') {
    clearEncryptedCacheAndResync();
  } else if (action === 'open-export-modal') {
    openExportModal();
  } else if (action === 'run-export') {
    runFormattedExport(trigger.getAttribute('data-fmt'));
  } else if (action === 'export-backup-json') {
    exportBackupJSON();
    showSuccessToast('Copia JSON descargada');
  } else if (action === 'import-backup-json') {
    triggerImportJsonPicker();
  } else if (action === 'execute-json-import') {
    executeJsonImport(trigger);
  } else if (action === 'cloud-backup-now') {
    triggerManualCloudBackup(trigger);
  } else if (action === 'cloud-restore-preview') {
    openCloudRestorePreview(trigger);
  } else if (action === 'execute-cloud-restore') {
    executeCloudRestore(trigger);
  } else if (action === 'open-danger-modal') {
    openDangerZoneModal(trigger.getAttribute('data-mode'));
  } else if (action === 'execute-danger-clear') {
    executeDangerZoneClear(trigger.getAttribute('data-mode'), trigger);
  } else if (action === 'sign-out') {
    signOutUser();
  } else if (action === 'undo-toast-action') {
    triggerUndoToastAction();
  } else if (action === 'apply-sw-update') {
    if (window.__htPendingSwWorker) {
      window.__htUserRequestedSwUpdate = true;
      window.__htPendingSwWorker.postMessage({ type: 'SKIP_WAITING' });
    }
  }
});

// Select de frecuencia dentro del modal de hábito
document.addEventListener('change', function (e) {
  var sel = e.target.closest('[data-action="change-habit-freq"]');
  if (!sel) return;
  var val = sel.value;
  var cWrap = document.getElementById('hmCustomDaysWrap');
  var wWrap = document.getElementById('hmWeeklyTargetWrap');
  if (cWrap) cWrap.classList.toggle('is-hidden', val !== 'custom_days');
  if (wWrap) wWrap.classList.toggle('is-hidden', val !== 'weekly_target');
});

// Atajos de teclado (Escape cierra modal, Enter/Space activan role="button", Enter envía auth)
document.addEventListener('submit', function (e) {
  if (e.target && e.target.id === 'habitForm') {
    e.preventDefault();
    saveHabitFromModal();
  }
});

document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') {
    var m = document.querySelector('#modalRoot .modal-bg.visible');
    if (m) {
      e.preventDefault();
      closeActiveModal();
      return;
    }
  }
  var active = document.activeElement;
  if (
    active &&
    active.getAttribute('role') === 'button' &&
    active.hasAttribute('data-action') &&
    (e.key === 'Enter' || e.key === ' ')
  ) {
    e.preventDefault();
    active.click();
    return;
  }
  if (e.key !== 'Enter') return;
  if (active && (active.id === 'authEmail' || active.id === 'authPass' || active.id === 'authPass2')) {
    e.preventDefault();
    submitAuth();
  }
});

// Ajuste responsive al redimensionar
var _resizeTimer = null;
window.addEventListener('resize', function () {
  clearTimeout(_resizeTimer);
  _resizeTimer = setTimeout(function () {
    if (!currentUser) return;
    syncLayoutVisibility();
    renderCurrentView();
  }, 140);
});

// Estado de red
window.addEventListener('online', function () {
  isOffline = false;
  var b = document.getElementById('offlineBanner');
  if (b) b.classList.remove('show');
  updateUserChrome();
  if (currentUser && typeof loadUserData === 'function') loadUserData(true);
});

window.addEventListener('offline', function () {
  isOffline = true;
  var b = document.getElementById('offlineBanner');
  if (b) b.classList.add('show');
  updateUserChrome();
});

// Arranque con Supabase Auth
(function initHabtrackAuth() {
  if (isOffline) {
    var b = document.getElementById('offlineBanner');
    if (b) b.classList.add('show');
  }
  if (!sb) {
    showAuth();
    return;
  }
  sb.auth.onAuthStateChange(function (_event, session) {
    var nextUser = session && session.user ? session.user : null;
    var changed = (!currentUser && nextUser) || (currentUser && !nextUser) || (currentUser && nextUser && currentUser.id !== nextUser.id);
    currentUser = nextUser;
    if (currentUser) {
      if (changed || document.getElementById('authScreen').style.display !== 'none') {
        showApp();
      }
    } else {
      showAuth();
    }
  });

  sb.auth.getSession().then(function (res) {
    var session = res && res.data ? res.data.session : null;
    currentUser = session && session.user ? session.user : null;
    if (currentUser) showApp();
    else showAuth();
  }).catch(function () {
    showAuth();
  });
})();
