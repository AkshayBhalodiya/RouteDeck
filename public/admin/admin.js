const API_BASE = '/api/v1';
let accessToken = localStorage.getItem('rd_admin_token') || '';
let destinationsCache = [];
let placesCache = [];

const $ = (id) => document.getElementById(id);

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 3000);
}

async function api(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    const errMsg =
      json?.error?.details?.[0]?.message ||
      json?.message ||
      `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return json;
}

function switchTab(tabName) {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('hidden', panel.id !== `tab-${tabName}`);
  });

  if (tabName === 'dashboard') loadDashboard();
  if (tabName === 'destinations') loadDestinations();
  if (tabName === 'places') loadPlaces();
  if (tabName === 'users') loadUsers();
  if (tabName === 'trips') loadTrips();
  if (tabName === 'audit') loadAuditLogs();
}

async function initSession() {
  if (!accessToken) {
    $('login-view').classList.remove('hidden');
    $('app-view').classList.add('hidden');
    return;
  }
  try {
    const me = await api('/auth/me');
    if (me.data.role !== 'ADMIN') {
      throw new Error('Administrator privileges required');
    }
    $('admin-email-label').textContent = me.data.email;
    $('login-view').classList.add('hidden');
    $('app-view').classList.remove('hidden');
    switchTab('dashboard');
  } catch {
    accessToken = '';
    localStorage.removeItem('rd_admin_token');
    $('login-view').classList.remove('hidden');
    $('app-view').classList.add('hidden');
  }
}

async function loadDashboard() {
  try {
    const [dash, logs] = await Promise.all([
      api('/admin/dashboard'),
      api('/admin/audit-logs?limit=10'),
    ]);
    $('stat-users').textContent = dash.data.usersCount;
    $('stat-destinations').textContent = dash.data.destinationsCount;
    $('stat-places').textContent = dash.data.placesCount;
    $('stat-trips').textContent = dash.data.tripsCount;

    $('dashboard-audit-body').innerHTML = logs.data
      .map(
        (l) => `
      <tr>
        <td><span class="badge badge-info">${escapeHtml(l.action)}</span></td>
        <td>${escapeHtml(l.targetType)} (${escapeHtml(String(l.targetId).slice(0, 8))}...)</td>
        <td>${escapeHtml(String(l.actorId).slice(0, 8))}...</td>
        <td>${escapeHtml(new Date(l.createdAt).toLocaleString())}</td>
      </tr>`,
      )
      .join('');
  } catch (err) {
    showToast(err.message);
  }
}

async function loadDestinations() {
  try {
    const res = await api('/admin/destinations?limit=100');
    destinationsCache = res.data;
    $('destinations-body').innerHTML = res.data
      .map(
        (d) => `
      <tr>
        <td><strong>${escapeHtml(d.name)}</strong><br/><small style="color:var(--muted)">${escapeHtml(d.slug)}</small></td>
        <td>${escapeHtml(d.type)}</td>
        <td>${escapeHtml(d.countryCode)}</td>
        <td>${escapeHtml(d.localCurrency)}</td>
        <td>${d.featured ? '<span class="badge badge-info">Featured</span>' : '-'}</td>
        <td><span class="badge ${d.status === 'ACTIVE' ? 'badge-success' : 'badge-warning'}">${escapeHtml(d.status)}</span></td>
        <td class="actions-cell">
          <button class="btn btn-secondary btn-sm" data-edit-dest="${escapeHtml(d.id)}">Edit</button>
          <button class="btn btn-danger btn-sm" data-del-dest="${escapeHtml(d.id)}">Delete</button>
        </td>
      </tr>`,
      )
      .join('');
  } catch (err) {
    showToast(err.message);
  }
}

async function loadPlaces() {
  try {
    if (destinationsCache.length === 0) {
      const destRes = await api('/admin/destinations?limit=100');
      destinationsCache = destRes.data;
    }
    const res = await api('/admin/places?limit=100');
    placesCache = res.data;
    const destMap = new Map(destinationsCache.map((d) => [d.id, d.name]));

    $('places-body').innerHTML = res.data
      .map(
        (p) => `
      <tr>
        <td><strong>${escapeHtml(p.name)}</strong><br/><small style="color:var(--muted)">${escapeHtml(p.slug)}</small></td>
        <td>${escapeHtml(p.category)}</td>
        <td>${escapeHtml(destMap.get(p.destinationId) || p.destinationId)}</td>
        <td>${p.rating ?? '-'}</td>
        <td><span class="badge ${p.status === 'ACTIVE' ? 'badge-success' : 'badge-warning'}">${escapeHtml(p.status)}</span></td>
        <td class="actions-cell">
          <button class="btn btn-secondary btn-sm" data-edit-place="${escapeHtml(p.id)}">Edit</button>
          <button class="btn btn-danger btn-sm" data-del-place="${escapeHtml(p.id)}">Delete</button>
        </td>
      </tr>`,
      )
      .join('');
  } catch (err) {
    showToast(err.message);
  }
}

async function loadUsers() {
  try {
    const res = await api('/admin/users?limit=100');
    $('users-body').innerHTML = res.data
      .map(
        (u) => `
      <tr>
        <td>${escapeHtml(u.displayName)}</td>
        <td>${escapeHtml(u.email)}</td>
        <td><span class="badge ${u.role === 'ADMIN' ? 'badge-info' : 'badge-secondary'}">${escapeHtml(u.role)}</span></td>
        <td><span class="badge ${u.accountStatus === 'ACTIVE' ? 'badge-success' : 'badge-danger'}">${escapeHtml(u.accountStatus)}</span></td>
        <td class="actions-cell">
          <button class="btn btn-secondary btn-sm" data-toggle-status="${escapeHtml(u.id)}" data-current-status="${escapeHtml(u.accountStatus)}">
            ${u.accountStatus === 'ACTIVE' ? 'Disable' : 'Activate'}
          </button>
          <button class="btn btn-secondary btn-sm" data-toggle-role="${escapeHtml(u.id)}" data-current-role="${escapeHtml(u.role)}">
            ${u.role === 'ADMIN' ? 'Make User' : 'Make Admin'}
          </button>
        </td>
      </tr>`,
      )
      .join('');
  } catch (err) {
    showToast(err.message);
  }
}

async function loadTrips() {
  try {
    const res = await api('/admin/trips?limit=100');
    $('trips-body').innerHTML = res.data
      .map(
        (t) => `
      <tr>
        <td><strong>${escapeHtml(t.name)}</strong></td>
        <td>${escapeHtml(t.startDate)} → ${escapeHtml(t.endDate)}</td>
        <td>${escapeHtml(t.budgetAmount)} ${escapeHtml(t.budgetCurrency)}</td>
        <td>${escapeHtml(t.travelersCount)}</td>
        <td><span class="badge badge-info">${escapeHtml(t.status)}</span></td>
      </tr>`,
      )
      .join('');
  } catch (err) {
    showToast(err.message);
  }
}

async function loadAuditLogs() {
  try {
    const res = await api('/admin/audit-logs?limit=100');
    $('audit-body').innerHTML = res.data
      .map(
        (l) => `
      <tr>
        <td><span class="badge badge-info">${escapeHtml(l.action)}</span></td>
        <td>${escapeHtml(l.targetType)}</td>
        <td>${escapeHtml(l.targetId)}</td>
        <td>${escapeHtml(l.actorId)}</td>
        <td>${escapeHtml(new Date(l.createdAt).toLocaleString())}</td>
      </tr>`,
      )
      .join('');
  } catch (err) {
    showToast(err.message);
  }
}

function openDestinationModal(dest = null) {
  $('dest-modal-title').textContent = dest ? 'Edit Destination' : 'Add Destination';
  $('dest-id').value = dest?.id || '';
  $('dest-name').value = dest?.name || '';
  $('dest-slug').value = dest?.slug || '';
  $('dest-type').value = dest?.type || 'CITY';
  $('dest-country').value = dest?.countryCode || '';
  $('dest-lat').value = dest?.latitude ?? '';
  $('dest-lon').value = dest?.longitude ?? '';
  $('dest-tz').value = dest?.timezone || 'UTC';
  $('dest-currency').value = dest?.localCurrency || 'USD';
  $('dest-image').value = dest?.imageUrl || '';
  $('dest-desc').value = dest?.description || '';
  $('dest-featured').value = String(Boolean(dest?.featured));
  $('dest-status').value = dest?.status || 'ACTIVE';
  $('destination-modal').classList.remove('hidden');
}

async function openPlaceModal(place = null) {
  if (destinationsCache.length === 0) {
    const res = await api('/admin/destinations?limit=100');
    destinationsCache = res.data;
  }
  $('place-dest').innerHTML = destinationsCache
    .map((d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)} (${escapeHtml(d.countryCode)})</option>`)
    .join('');

  $('place-modal-title').textContent = place ? 'Edit Place' : 'Add Place';
  $('place-id').value = place?.id || '';
  if (place?.destinationId) $('place-dest').value = place.destinationId;
  $('place-name').value = place?.name || '';
  $('place-slug').value = place?.slug || '';
  $('place-category').value = place?.category || 'TOURIST_ATTRACTION';
  $('place-rating').value = place?.rating ?? 4.5;
  $('place-lat').value = place?.latitude ?? '';
  $('place-lon').value = place?.longitude ?? '';
  $('place-desc').value = place?.description || '';
  $('place-modal').classList.remove('hidden');
}

// Event Listeners
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').classList.add('hidden');
  try {
    const res = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: $('login-email').value,
        password: $('login-password').value,
        deviceName: 'Admin Web UI',
      }),
    });
    accessToken = res.data.accessToken;
    localStorage.setItem('rd_admin_token', accessToken);
    await initSession();
  } catch (err) {
    $('login-error').textContent = err.message;
    $('login-error').classList.remove('hidden');
  }
});

$('logout-btn').addEventListener('click', () => {
  accessToken = '';
  localStorage.removeItem('rd_admin_token');
  initSession();
});

document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

$('refresh-dashboard-btn').addEventListener('click', loadDashboard);
$('add-destination-btn').addEventListener('click', () => openDestinationModal());
$('close-dest-modal').addEventListener('click', () =>
  $('destination-modal').classList.add('hidden'),
);

$('destination-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('dest-id').value;
  const payload = {
    name: $('dest-name').value.trim(),
    slug: $('dest-slug').value.trim().toLowerCase(),
    type: $('dest-type').value,
    countryCode: $('dest-country').value.trim().toUpperCase(),
    latitude: parseFloat($('dest-lat').value),
    longitude: parseFloat($('dest-lon').value),
    timezone: $('dest-tz').value.trim(),
    localCurrency: $('dest-currency').value.trim().toUpperCase(),
    imageUrl: $('dest-image').value.trim() || undefined,
    description: $('dest-desc').value.trim(),
    featured: $('dest-featured').value === 'true',
    status: $('dest-status').value,
  };

  try {
    if (id) {
      await api(`/admin/destinations/${id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      showToast('Destination updated');
    } else {
      await api('/admin/destinations', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast('Destination created');
    }
    $('destination-modal').classList.add('hidden');
    loadDestinations();
  } catch (err) {
    showToast(err.message);
  }
});

$('add-place-btn').addEventListener('click', () => openPlaceModal());
$('close-place-modal').addEventListener('click', () =>
  $('place-modal').classList.add('hidden'),
);

$('place-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('place-id').value;
  const payload = {
    destinationId: $('place-dest').value,
    name: $('place-name').value.trim(),
    slug: $('place-slug').value.trim().toLowerCase(),
    category: $('place-category').value,
    rating: parseFloat($('place-rating').value),
    latitude: parseFloat($('place-lat').value),
    longitude: parseFloat($('place-lon').value),
    description: $('place-desc').value.trim(),
  };

  try {
    if (id) {
      await api(`/admin/places/${id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      showToast('Place updated');
    } else {
      await api('/admin/places', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast('Place created');
    }
    $('place-modal').classList.add('hidden');
    loadPlaces();
  } catch (err) {
    showToast(err.message);
  }
});

// Delegated table actions
document.addEventListener('click', async (e) => {
  const editDestId = e.target.dataset.editDest;
  if (editDestId) {
    const dest = destinationsCache.find((d) => d.id === editDestId);
    if (dest) openDestinationModal(dest);
  }

  const delDestId = e.target.dataset.delDest;
  if (delDestId && confirm('Delete or deactivate this destination?')) {
    try {
      await api(`/admin/destinations/${delDestId}`, { method: 'DELETE' });
      showToast('Destination removed');
      loadDestinations();
    } catch (err) {
      showToast(err.message);
    }
  }

  const editPlaceId = e.target.dataset.editPlace;
  if (editPlaceId) {
    const place = placesCache.find((p) => p.id === editPlaceId);
    if (place) openPlaceModal(place);
  }

  const delPlaceId = e.target.dataset.delPlace;
  if (delPlaceId && confirm('Delete or deactivate this place?')) {
    try {
      await api(`/admin/places/${delPlaceId}`, { method: 'DELETE' });
      showToast('Place removed');
      loadPlaces();
    } catch (err) {
      showToast(err.message);
    }
  }

  const statusUserId = e.target.dataset.toggleStatus;
  if (statusUserId) {
    const nextStatus =
      e.target.dataset.currentStatus === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
    try {
      await api(`/admin/users/${statusUserId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ accountStatus: nextStatus }),
      });
      showToast(`User status updated to ${nextStatus}`);
      loadUsers();
    } catch (err) {
      showToast(err.message);
    }
  }

  const roleUserId = e.target.dataset.toggleRole;
  if (roleUserId) {
    const nextRole =
      e.target.dataset.currentRole === 'ADMIN' ? 'USER' : 'ADMIN';
    try {
      await api(`/admin/users/${roleUserId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      showToast(`User role updated to ${nextRole}`);
      loadUsers();
    } catch (err) {
      showToast(err.message);
    }
  }
});

initSession();
