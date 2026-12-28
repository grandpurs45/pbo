const state = {
  connected: false,
  readOnly: false,
  resources: [],
  order: [],
  onboot: {},
  initialOrder: [],
  initialOnboot: {},
  startupDelays: {},
  draggedId: null,
  busy: null,
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

function api(path, options = {}) {
  return fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    ...options,
  }).then(async (response) => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `Erreur HTTP ${response.status}`);
    }
    return data;
  });
}

function showToast(message, kind = 'info') {
  const toast = $('#toast');
  toast.textContent = message;
  toast.className = `toast ${kind}`;
  toast.hidden = false;
  setTimeout(() => {
    toast.hidden = true;
  }, 4500);
}

function setBusy(action) {
  state.busy = action;
  syncActionButtons();
}

function syncActionButtons(changes = currentChanges()) {
  const busy = state.busy;
  const busyLabels = {
    connect: 'Connexion...',
    reload: 'Actualisation...',
    apply: 'Application...',
    logout: 'Déconnexion...',
  };

  $('#connect-btn').disabled = busy !== null;
  $('#connect-btn').textContent = busy === 'connect' ? busyLabels.connect : 'Se connecter';

  $('#reload-btn').disabled = busy !== null;
  $('#reload-btn').textContent = busy === 'reload' ? busyLabels.reload : 'Actualiser';

  $('#logout-btn').disabled = busy !== null;
  $('#logout-btn').textContent = busy === 'logout' ? busyLabels.logout : 'Déconnexion';
  $('#reset-btn').disabled = busy !== null || changes.length === 0;
  $('#apply-btn').disabled = busy !== null || changes.length === 0 || state.readOnly;
  $$('[data-startup-delay-id]').forEach((input) => {
    input.disabled = busy !== null || state.readOnly;
  });
  $$('[data-onboot-id]').forEach((input) => {
    input.disabled = busy !== null || state.readOnly;
  });

  $('#busy-badge').hidden = busy === null;
  $('#busy-badge').textContent = busy !== null ? busyLabels[busy] : '';
}

function formToObject(form) {
  const formData = new FormData(form);
  const data = Object.fromEntries(formData.entries());
  data.verifySsl = formData.has('verifySsl');
  data.readOnly = formData.has('readOnly');
  return data;
}

function setConnected(session) {
  state.connected = session.connected;
  state.readOnly = session.mode === 'read-only' || session.readOnly === true;
  $('#connect-panel').hidden = state.connected;
  $('#workspace').hidden = !state.connected;
  $('#logout-btn').hidden = !state.connected;
  $('#mode-badge').hidden = !state.connected;
  $('#mode-badge').textContent = state.readOnly ? 'Lecture seule' : 'Écriture';
  $('#mode-badge').className = `badge ${state.readOnly ? 'readonly' : 'write'}`;
  $('#session-state').textContent = state.connected
    ? `Connecté à ${session.baseUrl || 'Proxmox'}`
    : 'Non connecté';
}

async function loadVersion() {
  try {
    const data = await api('/api/version');
    $('#app-version').textContent = `v${data.version}`;
  } catch (error) {
    $('#app-version').textContent = 'vdev';
  }
}

function filteredResources() {
  const query = $('#search').value.trim().toLowerCase();
  const type = $('#type-filter').value;
  const node = $('#node-filter').value;
  const onboot = $('#onboot-filter').value;

  const orderedIds = [
    ...state.order.filter((id) => state.onboot[id]),
    ...state.order.filter((id) => !state.onboot[id]),
  ];

  return orderedIds
    .map((id) => state.resources.find((resource) => resource.id === id))
    .filter(Boolean)
    .filter((resource) => type === 'all' || resource.type === type)
    .filter((resource) => node === 'all' || resource.node === node)
    .filter((resource) => {
      if (onboot === 'all') return true;
      return state.onboot[resource.id] === (onboot === 'on');
    })
    .filter((resource) => {
      if (query === '') return true;
      return [
        resource.name,
        resource.node,
        String(resource.vmid),
        resource.type,
      ].some((value) => value.toLowerCase().includes(query));
    });
}

function plannedOrders() {
  const automatic = state.order.filter((id) => state.onboot[id]);
  const initial = state.initialOrder.filter((id) => state.onboot[id]);
  if (automatic.every((id, index) => id === initial[index])) {
    return new Map();
  }

  return new Map(automatic.map((id, index) => [id, index + 1]));
}

function plannedDelay(resource) {
  return Object.hasOwn(state.startupDelays, resource.id)
    ? state.startupDelays[resource.id]
    : resource.startup.up;
}

function currentChanges() {
  const orders = plannedOrders();
  return state.order
    .map((id) => {
      const resource = state.resources.find((item) => item.id === id);
      if (!resource) return null;
      const currentOrder = resource.startup.order;
      const nextOrder = orders.get(id) ?? currentOrder;
      const nextOnboot = state.onboot[id];
      const currentOnboot = Boolean(resource.onboot);
      const orderChanged = nextOnboot && currentOrder !== nextOrder;
      const onbootChanged = currentOnboot !== nextOnboot;
      const up = plannedDelay(resource);
      const upChanged = nextOnboot && resource.startup.up !== up;
      if (!orderChanged && !onbootChanged && !upChanged) return null;
      return {
        type: resource.type,
        node: resource.node,
        vmid: resource.vmid,
        name: resource.name,
        from: currentOrder,
        order: nextOrder,
        currentOnboot,
        onboot: nextOnboot,
        orderChanged,
        onbootChanged,
        currentUp: resource.startup.up,
        up,
        upChanged,
      };
    })
    .filter(Boolean);
}

function resetLocalChanges() {
  const changes = currentChanges();
  if (changes.length === 0) {
    return;
  }

  if (!confirm(`Annuler ${changes.length} modification(s) locale(s) non appliquée(s) ?`)) {
    return;
  }

  state.order = [...state.initialOrder];
  state.onboot = { ...state.initialOnboot };
  state.startupDelays = {};
  renderResources();
  showToast('Modifications locales annulées.');
}

function confirmDiscardLocalChanges(actionLabel) {
  const changes = currentChanges();
  if (changes.length === 0) {
    return true;
  }

  return confirm(`${changes.length} modification(s) locale(s) non appliquée(s) seront perdues. ${actionLabel} ?`);
}

function displayOrder(order) {
  return order ?? 'Non défini';
}

function displayDelay(delay) {
  return delay === null ? 'Non défini' : `${delay} s`;
}

function buildApplyPayload(changes) {
  return changes.map((change) => {
    const payload = {
      type: change.type,
      node: change.node,
      vmid: change.vmid,
    };

    if (change.orderChanged) {
      payload.order = change.order;
    }

    if (change.upChanged) {
      payload.up = change.up;
    }

    if (change.onbootChanged) {
      payload.onboot = change.onboot;
    }

    return payload;
  });
}

function buildApplySummary(changes) {
  const startupChanges = changes.filter((change) => change.orderChanged).length;
  const delayChanges = changes.filter((change) => change.upChanged).length;
  const onbootChanges = changes.filter((change) => change.onbootChanged).length;
  const lines = [
    'Appliquer les modifications dans Proxmox ?',
    '',
    `${changes.length} ressource(s) modifiée(s)`,
    `${startupChanges} changement(s) d'ordre startup`,
    `${delayChanges} changement(s) de délai de démarrage`,
    `${onbootChanges} changement(s) de démarrage automatique`,
    '',
    ...changes.slice(0, 8).map((change) => {
      const details = [];
      if (change.orderChanged) {
        details.push(`ordre ${displayOrder(change.from)} -> ${change.order}`);
      }
      if (change.upChanged) {
        details.push(`délai ${displayDelay(change.currentUp)} -> ${displayDelay(change.up)}`);
      }
      if (change.onbootChanged) {
        details.push(`${change.currentOnboot ? 'Auto' : 'Manuel'} -> ${change.onboot ? 'Auto' : 'Manuel'}`);
      }
      return `- ${change.name} (${change.type.toUpperCase()} ${change.vmid}) : ${details.join(', ')}`;
    }),
  ];

  if (changes.length > 8) {
    lines.push(`- ... ${changes.length - 8} autre(s) ressource(s)`);
  }

  return lines.join('\n');
}

function showApplyResults(data) {
  const lines = [
    `Application terminée : ${data.success} succès, ${data.failed} échec(s).`,
    '',
    ...data.results.map((result) => {
      const target = `${result.type.toUpperCase()} ${result.vmid} (${result.node})`;
      return result.status === 'success'
        ? `OK  ${target}`
        : `ERR ${target} : ${result.error || 'Erreur inconnue'}`;
    }),
  ];

  alert(lines.join('\n'));
}

function renderNodeFilter() {
  const current = $('#node-filter').value;
  const nodes = [...new Set(state.resources.map((resource) => resource.node))].sort();
  $('#node-filter').innerHTML = '<option value="all">Tous</option>' +
    nodes.map((node) => `<option value="${escapeHtml(node)}">${escapeHtml(node)}</option>`).join('');
  $('#node-filter').value = nodes.includes(current) ? current : 'all';
}

function renderResources() {
  const resources = filteredResources();
  const orders = plannedOrders();
  const list = $('#resource-list');
  list.innerHTML = resources.map((resource) => {
    const onboot = Boolean(state.onboot[resource.id]);
    const order = onboot ? orders.get(resource.id) ?? resource.startup.order : null;
    return `
      <article class="resource-row" data-id="${escapeHtml(resource.id)}">
        ${onboot ? '<div class="drag-handle" draggable="true" aria-hidden="true">::</div>' : '<div aria-hidden="true"></div>'}
        <div class="order">${escapeHtml(order ?? '-')}</div>
        <div>
          <strong>${escapeHtml(resource.name)}</strong>
          <p>${resource.type.toUpperCase()} ${resource.vmid} · ${escapeHtml(resource.node)}</p>
        </div>
        <span class="status ${escapeHtml(resource.status)}">${escapeHtml(resource.status)}</span>
        <label class="onboot-toggle" title="Démarrage automatique au boot Proxmox">
          <input type="checkbox" data-onboot-id="${escapeHtml(resource.id)}" ${onboot ? 'checked' : ''}>
          <span>${onboot ? 'Auto' : 'Manuel'}</span>
        </label>
        <div class="startup">
          ${onboot ? `<label class="startup-delay">
            <span>Attendre avant le suivant (s)</span>
            <input type="text" inputmode="numeric" maxlength="10"
              data-startup-delay-id="${escapeHtml(resource.id)}"
              aria-label="Attendre avant le suivant (secondes) : ${escapeHtml(resource.name)}"
              placeholder="-" value="${escapeHtml(plannedDelay(resource) ?? '')}">
          </label>` : ''}
        </div>
      </article>
    `;
  }).join('');

  renderEmptyState(resources.length);
  $('#resource-count').textContent = `${resources.length} ressource${resources.length > 1 ? 's' : ''}`;
  bindOnbootToggles();
  bindStartupDelays();
  bindDrag();
  renderPreview();
}

function renderEmptyState(visibleCount) {
  const emptyState = $('#empty-state');
  emptyState.hidden = visibleCount > 0;

  if (visibleCount > 0) {
    emptyState.innerHTML = '';
    return;
  }

  if (state.resources.length === 0) {
    emptyState.innerHTML = `
      <strong>Aucune ressource retournée par Proxmox.</strong>
      <p>Si la connexion fonctionne, vérifiez les permissions du token Proxmox.</p>
      <ul>
        <li>ACL utilisateur : <code>pbo@pve</code></li>
        <li>ACL token : <code>pbo@pve!pbo</code></li>
      </ul>
      <p>Voir <code>docs/PROXMOX-API-TOKEN.md</code>.</p>
    `;
    return;
  }

  emptyState.innerHTML = `
    <strong>Aucune ressource ne correspond aux filtres.</strong>
    <p>Modifiez la recherche, le type, le node ou le filtre de démarrage automatique.</p>
  `;
}

function renderPreview() {
  const changes = currentChanges();
  const orders = plannedOrders();
  const changedIds = new Set(changes.map((change) => `${change.type}-${change.vmid}`));
  const previewItems = filteredResources()
    .filter((resource) => Boolean(state.onboot[resource.id]))
    .map((resource) => {
      const order = orders.get(resource.id) ?? resource.startup.order;
      return {
        id: resource.id,
        type: resource.type,
        node: resource.node,
        vmid: resource.vmid,
        name: resource.name,
        from: resource.startup.order,
        order,
        currentOnboot: Boolean(resource.onboot),
        onboot: Boolean(state.onboot[resource.id]),
        currentUp: resource.startup.up,
        up: plannedDelay(resource),
        changed: changedIds.has(resource.id),
      };
    });

  $('#change-count').textContent = `${changes.length} modification${changes.length > 1 ? 's' : ''}`;
  $('#preview-list').innerHTML = previewItems.length === 0
    ? '<p class="empty">Aucune ressource en démarrage automatique à prévisualiser.</p>'
    : previewItems.map((item) => `
        <div class="preview-item ${item.changed ? 'changed' : 'unchanged'}">
          <div class="preview-name">
            <strong>${escapeHtml(item.name)}</strong>
            <span>${item.type.toUpperCase()} ${item.vmid} · ${escapeHtml(item.node)}</span>
          </div>
          <div class="preview-flow" aria-label="Ordre et délai avant et après">
            <div class="preview-order current">
              <small>Actuel</small>
              <strong>${escapeHtml(displayOrder(item.from))}</strong>
              <span>${item.currentOnboot ? 'Auto' : 'Manuel'}</span>
              <span>Délai : ${escapeHtml(displayDelay(item.currentUp))}</span>
            </div>
            <span class="preview-arrow">→</span>
            <div class="preview-order next">
              <small>Après</small>
              <strong>${escapeHtml(displayOrder(item.order))}</strong>
              <span>${item.onboot ? 'Auto' : 'Manuel'}</span>
              <span>Délai : ${escapeHtml(displayDelay(item.up))}</span>
            </div>
          </div>
          ${item.changed ? '<span class="preview-badge">Modifié</span>' : ''}
        </div>
      `).join('');

  syncActionButtons(changes);
}

function bindOnbootToggles() {
  $$('[data-onboot-id]').forEach((input) => {
    input.addEventListener('change', () => {
      state.onboot[input.dataset.onbootId] = input.checked;
      renderResources();
    });
  });
}

function bindStartupDelays() {
  $$('[data-startup-delay-id]').forEach((input) => {
    const id = input.dataset.startupDelayId;
    const resource = state.resources.find((item) => item.id === id);
    input.addEventListener('input', () => {
      const value = input.value.trim();
      const delay = value === '' ? null : Number(value);
      if (delay !== null && (!/^\d+$/.test(value) || delay > 2147483647)) {
        input.setCustomValidity('Saisissez un délai entier entre 0 et 2 147 483 647 secondes.');
        input.reportValidity();
        return;
      }

      input.setCustomValidity('');
      state.startupDelays[id] = delay;
      renderPreview();
    });

    input.addEventListener('blur', () => {
      input.value = plannedDelay(resource) ?? '';
      input.setCustomValidity('');
    });
  });
}

function bindDrag() {
  $$('.resource-row').forEach((row) => {
    const targetId = row.dataset.id;
    if (!state.onboot[targetId]) return;

    row.addEventListener('dragstart', (event) => {
      if (state.readOnly || state.busy !== null) {
        event.preventDefault();
        return;
      }
      state.draggedId = row.dataset.id;
      row.classList.add('dragging');
    });

    row.addEventListener('dragend', () => {
      state.draggedId = null;
      row.classList.remove('dragging');
    });

    row.addEventListener('dragover', (event) => {
      if (state.draggedId) event.preventDefault();
    });

    row.addEventListener('drop', (event) => {
      event.preventDefault();
      if (state.busy !== null || !state.draggedId || state.draggedId === targetId) return;

      const from = state.order.indexOf(state.draggedId);
      const to = state.order.indexOf(targetId);
      if (from < 0 || to < 0) return;

      state.order.splice(from, 1);
      state.order.splice(to, 0, state.draggedId);
      state.draggedId = null;
      renderResources();
    });
  });
}

async function loadResources() {
  const data = await api('/api/resources');
  state.resources = data.resources;
  state.order = data.resources.map((resource) => resource.id);
  state.onboot = Object.fromEntries(data.resources.map((resource) => [resource.id, Boolean(resource.onboot)]));
  state.initialOrder = [...state.order];
  state.initialOnboot = { ...state.onboot };
  state.startupDelays = {};
  renderNodeFilter();
  renderResources();
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function syncAuthFields() {
  const tokenMode = $('#auth-mode').value === 'token';
  $$('.password-auth').forEach((field) => {
    field.hidden = tokenMode;
  });
  $$('.token-auth').forEach((field) => {
    field.hidden = !tokenMode;
  });
}

$('#auth-mode').addEventListener('change', () => {
  syncAuthFields();
});

$('#connect-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    setBusy('connect');
    const data = await api('/api/connect', {
      method: 'POST',
      body: JSON.stringify(formToObject(event.currentTarget)),
    });
    setConnected(data);
    await loadResources();
    showToast('Connexion établie.');
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    setBusy(null);
  }
});

$('#logout-btn').addEventListener('click', async () => {
  if (!confirmDiscardLocalChanges('Se déconnecter')) {
    return;
  }

  try {
    setBusy('logout');
    await api('/api/logout', { method: 'POST', body: '{}' });
    state.resources = [];
    state.order = [];
    state.onboot = {};
    state.initialOrder = [];
    state.initialOnboot = {};
    state.startupDelays = {};
    setConnected({ connected: false });
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    setBusy(null);
  }
});

$('#reload-btn').addEventListener('click', async () => {
  if (!confirmDiscardLocalChanges('Actualiser depuis Proxmox')) {
    return;
  }

  try {
    setBusy('reload');
    await loadResources();
    showToast('Ressources actualisées.');
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    setBusy(null);
  }
});

$('#reset-btn').addEventListener('click', resetLocalChanges);

$('#apply-btn').addEventListener('click', async () => {
  try {
    const changes = currentChanges();
    if (changes.length === 0) {
      return;
    }

    if (!confirm(buildApplySummary(changes))) {
      return;
    }

    const payload = buildApplyPayload(changes);
    setBusy('apply');
    const data = await api('/api/startup', {
      method: 'PUT',
      body: JSON.stringify({ changes: payload }),
    });
    showToast(`${data.success} succès, ${data.failed} échec(s).`, data.failed > 0 ? 'error' : 'info');
    showApplyResults(data);
    await loadResources();
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    setBusy(null);
  }
});

['search', 'type-filter', 'node-filter', 'onboot-filter'].forEach((id) => {
  $(`#${id}`).addEventListener('input', renderResources);
});

window.addEventListener('beforeunload', (event) => {
  if (currentChanges().length === 0) {
    return;
  }

  event.preventDefault();
  event.returnValue = '';
});

loadVersion();
syncAuthFields();

api('/api/session')
  .then(async (session) => {
    setConnected(session);
    if (session.connected) {
      await loadResources();
    }
  })
  .catch(() => setConnected({ connected: false }));
