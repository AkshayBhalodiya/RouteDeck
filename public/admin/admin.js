const API_BASE = '/api/v1';
let accessToken = localStorage.getItem('rd_admin_token') || '';
let destinationsCache = [];
let placesCache = [];
let usersCache = [];
let tripsCache = [];
let currentManagedTripId = '';
let placeImages = [];
let currentUser = null;
const isAdmin = () => currentUser?.role === 'ADMIN';
const STAFF_ROLES = ['ADMIN', 'EDITOR'];
const placesQuery = { page: 1, limit: 50 };
let placesMeta = null;
const auditQuery = { page: 1, limit: 50 };
const selectedPlaceIds = new Set();

const $ = (id) => document.getElementById(id);

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg, isError = false) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden', 'toast-success', 'toast-error');
  el.classList.add(isError ? 'toast-error' : 'toast-success');
  setTimeout(() => el.classList.add('hidden'), 3200);
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function toggleMobileSidebar(forceClose = false) {
  const sidebar = $('sidebar');
  const backdrop = $('sidebar-backdrop');
  const open = forceClose ? false : !sidebar.classList.contains('open');
  sidebar.classList.toggle('open', open);
  backdrop.classList.toggle('hidden', !open);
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

const TAB_TITLES = {
  dashboard: 'Dashboard Overview',
  destinations: 'Destinations',
  places: 'Places & Attractions',
  users: 'Users Management',
  trips: 'Trips & Itinerary',
  notifications: 'Notifications & Broadcast',
  ai: 'AI Jobs & Live Integrations',
  audit: 'Audit Logs',
  masterdata: 'Master Data',
};

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('rd_admin_theme', theme);
  const btn = $('theme-toggle-btn');
  if (btn) btn.textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
}

applyTheme(localStorage.getItem('rd_admin_theme') || 'light');

function switchTab(tabName) {
  toggleMobileSidebar(true);
  if ($('topbar-section-title')) {
    $('topbar-section-title').textContent = TAB_TITLES[tabName] || 'Admin Console';
  }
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
  if (tabName === 'notifications') loadNotifications();
  if (tabName === 'ai') loadAiJobs();
  if (tabName === 'audit') loadAuditLogs();
  if (tabName === 'masterdata') loadMasterData();
}

async function initSession() {
  if (!accessToken) {
    $('login-view').classList.remove('hidden');
    $('app-view').classList.add('hidden');
    return;
  }
  try {
    const me = await api('/auth/me');
    if (!STAFF_ROLES.includes(me.data.role)) {
      throw new Error('Admin or editor access required');
    }
    currentUser = me.data;
    document.body.classList.toggle('is-editor', !isAdmin());
    $('admin-email-label').textContent = `${me.data.email}${isAdmin() ? '' : ' · Editor'}`;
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
      isAdmin() ? api('/admin/audit-logs?limit=10') : Promise.resolve({ data: [] }),
    ]);
    $('stat-users').textContent = dash.data.usersCount;
    $('stat-destinations').textContent = dash.data.destinationsCount;
    $('stat-places').textContent = dash.data.placesCount;
    $('stat-trips').textContent = dash.data.tripsCount;
    $('stat-ai').textContent = dash.data.aiJobsCount ?? 0;
    $('stat-notifications').textContent = dash.data.notificationsCount ?? 0;
    $('stat-places-review').textContent = dash.data.placesInReviewCount ?? 0;
    $('stat-places-draft').textContent = dash.data.placesDraftCount ?? 0;

    $('dashboard-audit-body').innerHTML = logs.data.length
      ? logs.data
          .map(
            (l) => `
      <tr>
        <td><span class="badge badge-info">${escapeHtml(l.action)}</span></td>
        <td>${escapeHtml(auditTargetText(l))}</td>
        <td>${escapeHtml(l.actorEmail || String(l.actorId).slice(0, 8) + '…')}</td>
        <td>${escapeHtml(new Date(l.createdAt).toLocaleString())}</td>
      </tr>`,
          )
          .join('')
      : '<tr><td colspan="4" class="empty-state">No recent activity.</td></tr>';
  } catch (err) {
    showToast(err.message);
  }
}

function renderDestinations() {
  const q = ($('filter-destinations')?.value || '').toLowerCase();
  const rows = destinationsCache.filter(
    (d) =>
      d.name.toLowerCase().includes(q) ||
      d.countryCode.toLowerCase().includes(q) ||
      d.slug.toLowerCase().includes(q),
  );
  $('destinations-body').innerHTML = rows.length
    ? rows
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
        .join('')
    : '<tr><td colspan="7" class="empty-state">No destinations found.</td></tr>';
}

async function loadDestinations() {
  try {
    const res = await api('/admin/destinations?limit=100');
    destinationsCache = res.data;
    renderDestinations();
  } catch (err) {
    showToast(err.message, true);
  }
}

const PUBLISH_STATE_BADGE = {
  DRAFT: ['badge-secondary', 'Draft'],
  IN_REVIEW: ['badge-review', 'In review'],
  PUBLISHED: ['badge-success', 'Published'],
};

function publishStateBadge(state) {
  const [cls, label] = PUBLISH_STATE_BADGE[state] || PUBLISH_STATE_BADGE.PUBLISHED;
  return `<span class="badge ${cls}">${label}</span>`;
}

/** Workflow buttons for one place, depending on its state and the signed-in role. */
function placeWorkflowButtons(p) {
  const id = escapeHtml(p.id);
  const state = p.publishState || 'PUBLISHED';
  const btns = [];
  if (state === 'DRAFT') btns.push(`<button class="btn btn-secondary btn-sm" data-place-flow="submit" data-place-id="${id}">Submit for review</button>`);
  if (isAdmin() && state !== 'PUBLISHED') btns.push(`<button class="btn btn-primary btn-sm" data-place-flow="publish" data-place-id="${id}">Publish</button>`);
  if (isAdmin() && state === 'IN_REVIEW') btns.push(`<button class="btn btn-secondary btn-sm" data-place-flow="reject" data-place-id="${id}">Send back</button>`);
  if (isAdmin() && state === 'PUBLISHED') btns.push(`<button class="btn btn-secondary btn-sm" data-place-flow="unpublish" data-place-id="${id}">Unpublish</button>`);
  return btns.join('');
}

function renderPlaces() {
  const destMap = new Map(destinationsCache.map((d) => [d.id, d.name]));
  const rows = placesCache;
  $('places-body').innerHTML = rows.length
    ? rows
        .map(
          (p) => `
      <tr class="${selectedPlaceIds.has(p.id) ? 'row-selected' : ''}">
        <td class="col-check"><input type="checkbox" data-place-check="${escapeHtml(p.id)}" ${selectedPlaceIds.has(p.id) ? 'checked' : ''} aria-label="Select ${escapeHtml(p.name)}" /></td>
        <td>
          <div class="name-with-thumb">
            ${
              p.images && p.images.length
                ? `<img class="table-thumb" src="${escapeHtml(p.images[0])}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'), { className: 'table-thumb table-thumb-empty', textContent: '!', title: 'Cover image could not be loaded' }))" />`
                : '<span class="table-thumb table-thumb-empty" title="No images">—</span>'
            }
            <div><strong>${escapeHtml(p.name)}</strong><br/><small style="color:var(--muted)">${escapeHtml(p.slug)}${p.images && p.images.length > 1 ? ` · ${p.images.length} images` : ''}</small></div>
          </div>
        </td>
        <td>${escapeHtml(p.category)}</td>
        <td>${escapeHtml(destMap.get(p.destinationId) || p.destinationId)}</td>
        <td>${p.rating ?? '-'}</td>
        <td><span class="badge ${p.status === 'ACTIVE' ? 'badge-success' : 'badge-warning'}">${escapeHtml(p.status)}</span></td>
        <td>${publishStateBadge(p.publishState)}${p.reviewNote ? `<small class="workflow-note" title="Note from the reviewer">${escapeHtml(p.reviewNote)}</small>` : ''}</td>
        <td class="actions-cell">
          <button class="btn btn-secondary btn-sm" data-edit-place="${escapeHtml(p.id)}">Edit</button>
          ${placeWorkflowButtons(p)}
          <button class="btn btn-secondary btn-sm" data-place-history="${escapeHtml(p.id)}">History</button>
          ${isAdmin() ? `<button class="btn btn-danger btn-sm" data-del-place="${escapeHtml(p.id)}">Delete</button>` : ''}
        </td>
      </tr>`,
        )
        .join('')
    : '<tr><td colspan="8" class="empty-state">No places found.</td></tr>';
  renderPager('places-pager', placesMeta, (page) => {
    placesQuery.page = page;
    loadPlaces();
  });
  updatePlaceSelectionUi(rows);
}

/** Renders "Page x of y" with previous/next buttons into a .pager element. */
function renderPager(elId, meta, onPage) {
  const el = $(elId);
  if (!el) return;
  if (!meta || meta.totalPages <= 1) {
    el.innerHTML = meta && meta.total ? `<span>${meta.total} total</span>` : '';
    return;
  }
  el.innerHTML = `
    <span>${meta.total} total · page ${meta.page} of ${meta.totalPages}</span>
    <button type="button" class="btn btn-secondary btn-sm" data-pager-prev ${meta.page <= 1 ? 'disabled' : ''}>Previous</button>
    <button type="button" class="btn btn-secondary btn-sm" data-pager-next ${meta.page >= meta.totalPages ? 'disabled' : ''}>Next</button>`;
  el.querySelector('[data-pager-prev]').onclick = () => onPage(meta.page - 1);
  el.querySelector('[data-pager-next]').onclick = () => onPage(meta.page + 1);
}

function placesQueryString() {
  const params = new URLSearchParams({ page: placesQuery.page, limit: placesQuery.limit });
  const q = ($('filter-places')?.value || '').trim();
  const state = $('filter-places-state')?.value || '';
  if (q) params.set('q', q);
  if (state) params.set('publishState', state);
  return params.toString();
}

let placesLoadSeq = 0;
async function loadPlaces() {
  const seq = ++placesLoadSeq;
  try {
    if (destinationsCache.length === 0) {
      const destRes = await api('/admin/destinations?limit=100');
      destinationsCache = destRes.data;
    }
    const res = await api(`/admin/places?${placesQueryString()}`);
    if (seq !== placesLoadSeq) return; // a newer search is on its way
    placesCache = res.data;
    placesMeta = res.meta;
    renderPlaces();
  } catch (err) {
    showToast(err.message, true);
  }
}

let placesSearchTimer = null;
function onPlacesFilterChange() {
  clearTimeout(placesSearchTimer);
  placesSearchTimer = setTimeout(() => {
    placesQuery.page = 1;
    loadPlaces();
  }, 250);
}

async function runPlaceWorkflow(action, id) {
  const labels = {
    submit: 'Submitted for review',
    publish: 'Published. The app can now show this place',
    unpublish: 'Unpublished. The app no longer shows this place',
    reject: 'Sent back to draft',
  };
  let body = {};
  if (action === 'reject') {
    const note = prompt('Note for the editor (optional): what needs fixing?');
    if (note === null) return;
    body = { note };
  }
  if (action === 'unpublish' && !confirm('Take this place out of the app? It goes back to Draft.')) return;
  await api(`/admin/places/${id}/${action}`, { method: 'POST', body: JSON.stringify(body) });
  showToast(labels[action]);
  loadPlaces();
}

async function bulkPublishSelected(action) {
  const ids = [...selectedPlaceIds];
  if (!ids.length) return;
  const verb = action === 'publish' ? 'Publish' : 'Unpublish';
  if (!confirm(`${verb} ${ids.length} selected place(s)?`)) return;
  try {
    const res = await api('/admin/places/bulk-publish', { method: 'POST', body: JSON.stringify({ ids, action }) });
    const unchanged = res.data.matched - res.data.changed;
    showToast(`${res.data.changed} place(s) ${action}ed${unchanged ? `, ${unchanged} already in that state` : ''}`);
    selectedPlaceIds.clear();
    loadPlaces();
  } catch (err) {
    showToast(err.message, true);
  }
}

// ==================== AUDIT HELPERS ====================
function auditTargetText(l) {
  if (l.targetLabel) return `${l.targetType}: ${l.targetLabel}`;
  return `${l.targetType} (${String(l.targetId).slice(0, 8)}…)`;
}

function formatAuditValue(v) {
  if (v === null || v === undefined || v === '') return '(empty)';
  if (typeof v === 'string') return v.length > 120 ? `${v.slice(0, 120)}…` : v;
  const json = JSON.stringify(v);
  return json.length > 120 ? `${json.slice(0, 120)}…` : json;
}

function renderChanges(changes) {
  if (!changes || !changes.length) return '';
  return `<ul class="change-list">${changes
    .map(
      (c) => `<li><span class="change-field">${escapeHtml(c.field)}</span>: <span class="change-from">${escapeHtml(formatAuditValue(c.from))}</span> → <span class="change-to">${escapeHtml(formatAuditValue(c.to))}</span></li>`,
    )
    .join('')}</ul>`;
}

function renderAuditDetails(l) {
  if (l.changes?.length) return renderChanges(l.changes);
  if (!l.details) return '<span style="color:var(--muted)">-</span>';
  const d = { ...l.details };
  delete d.ids;
  return `<small style="color:var(--muted)">${escapeHtml(formatAuditValue(d))}</small>`;
}

async function openPlaceHistory(id) {
  const place = placesCache.find((p) => p.id === id);
  $('place-history-title').textContent = `History: ${place ? place.name : 'place'}`;
  $('place-history-content').innerHTML = '<p class="empty-state">Loading…</p>';
  $('place-history-modal').classList.remove('hidden');
  try {
    const res = await api(`/admin/places/${id}/history?limit=100`);
    $('place-history-content').innerHTML = res.data.length
      ? res.data
          .map(
            (l) => `
        <div class="history-entry">
          <div class="history-meta">${escapeHtml(new Date(l.createdAt).toLocaleString())} · ${escapeHtml(l.actorEmail || l.actorId)}${l.actorRole ? ` (${escapeHtml(l.actorRole.toLowerCase())})` : ''}</div>
          <span class="badge badge-info">${escapeHtml(l.action)}</span>
          ${l.details?.note ? `<div class="workflow-note">${escapeHtml(l.details.note)}</div>` : ''}
          ${renderChanges(l.changes)}
        </div>`,
          )
          .join('')
      : '<p class="empty-state">No changes recorded yet. Changes made before the audit log existed are not listed.</p>';
  } catch (err) {
    $('place-history-content').innerHTML = `<p class="empty-state">${escapeHtml(err.message)}</p>`;
  }
}

function renderUsers() {
  const q = ($('filter-users')?.value || '').toLowerCase();
  const rows = usersCache.filter(
    (u) =>
      u.displayName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q),
  );
  $('users-body').innerHTML = rows.length
    ? rows
        .map(
          (u) => `
      <tr>
        <td>${escapeHtml(u.displayName)}</td>
        <td>${escapeHtml(u.email)}</td>
        <td>
          <select class="filter-select" data-user-role="${escapeHtml(u.id)}" aria-label="Role of ${escapeHtml(u.email)}" ${currentUser && currentUser.id === u.id ? 'disabled title="You cannot change your own role"' : ''}>
            ${['USER', 'EDITOR', 'ADMIN'].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${r === 'USER' ? 'User' : r === 'EDITOR' ? 'Editor' : 'Admin'}</option>`).join('')}
          </select>
        </td>
        <td><span class="badge ${u.accountStatus === 'ACTIVE' ? 'badge-success' : 'badge-danger'}">${escapeHtml(u.accountStatus)}</span></td>
        <td class="actions-cell">
          <button class="btn btn-secondary btn-sm" data-toggle-status="${escapeHtml(u.id)}" data-current-status="${escapeHtml(u.accountStatus)}">
            ${u.accountStatus === 'ACTIVE' ? 'Disable' : 'Activate'}
          </button>
          <button class="btn btn-danger btn-sm" data-del-user="${escapeHtml(u.id)}">Delete</button>
        </td>
      </tr>`,
        )
        .join('')
    : '<tr><td colspan="5" class="empty-state">No users found.</td></tr>';
}

async function loadUsers() {
  try {
    const res = await api('/admin/users?limit=100');
    usersCache = res.data;
    renderUsers();
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderTrips() {
  const q = ($('filter-trips')?.value || '').toLowerCase();
  const rows = tripsCache.filter(
    (t) =>
      t.name.toLowerCase().includes(q) ||
      t.status.toLowerCase().includes(q),
  );
  $('trips-body').innerHTML = rows.length
    ? rows
        .map(
          (t) => `
      <tr>
        <td><strong>${escapeHtml(t.name)}</strong></td>
        <td>${escapeHtml(t.startDate)} → ${escapeHtml(t.endDate)}</td>
        <td>${escapeHtml(t.budgetAmount)} ${escapeHtml(t.budgetCurrency)}</td>
        <td>${escapeHtml(t.travelersCount)}</td>
        <td><span class="badge badge-info">${escapeHtml(t.status)}</span></td>
        <td class="actions-cell">
          <button class="btn btn-primary btn-sm" data-manage-trip="${escapeHtml(t.id)}">Manage</button>
          <button class="btn btn-secondary btn-sm" data-edit-trip="${escapeHtml(t.id)}">Edit</button>
          <button class="btn btn-danger btn-sm" data-del-trip="${escapeHtml(t.id)}">Delete</button>
        </td>
      </tr>`,
        )
        .join('')
    : '<tr><td colspan="6" class="empty-state">No trips found.</td></tr>';
}

async function loadTrips() {
  try {
    const res = await api('/admin/trips?limit=100');
    tripsCache = res.data;
    renderTrips();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function openManageTripModal(tripId) {
  currentManagedTripId = tripId;
  try {
    const res = await api(`/admin/trips/${tripId}/details`);
    const { trip, days, items, notes, expenses } = res.data;
    $('td-title').textContent = `Manage: ${trip.name}`;

    const dayOptions = days
      .map((d) => `<option value="${escapeHtml(d.id)}">Day ${d.dayNumber}: ${escapeHtml(d.title)}</option>`)
      .join('');

    $('td-content').innerHTML = `
      <div class="card" style="margin-bottom:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
          <h4>Itinerary Days (${days.length}) & Items (${items.length})</h4>
          <button type="button" class="btn btn-secondary btn-sm" data-open-import="itineraries" data-import-trip-id="${escapeHtml(trip.id)}" data-import-trip-name="${escapeHtml(trip.name)}">Import CSV / Excel</button>
        </div>
        <form id="td-add-day-form" style="display:flex; gap:8px; margin-bottom:10px;">
          <input id="td-day-num" type="number" min="1" placeholder="Day #" style="width:90px" required />
          <input id="td-day-title" placeholder="Day Title (e.g. Explore North Goa)" required />
          <button type="submit" class="btn btn-primary btn-sm">+ Day</button>
        </form>
        ${
          days.length > 0
            ? `<form id="td-add-item-form" style="display:flex; gap:8px; margin-bottom:12px;">
                <select id="td-item-day" style="width:180px">${dayOptions}</select>
                <input id="td-item-name" placeholder="Activity / Place name" required />
                <button type="submit" class="btn btn-secondary btn-sm">+ Item</button>
              </form>`
            : ''
        }
        ${days
          .map(
            (d) => `
          <div style="border-top:1px solid var(--border); padding:8px 0;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <strong>Day ${d.dayNumber}: ${escapeHtml(d.title)}</strong>
              <button class="btn btn-danger btn-sm" data-td-del-day="${escapeHtml(d.id)}">Remove Day</button>
            </div>
            <ul style="margin:6px 0 0 18px; color:var(--muted); font-size:13px;">
              ${items
                .filter((i) => i.itineraryDayId === d.id)
                .map(
                  (i) => `<li>${escapeHtml(i.name)} <button class="btn btn-danger btn-sm" style="padding:1px 6px; font-size:11px; margin-left:6px;" data-td-del-item="${escapeHtml(i.id)}">x</button></li>`,
                )
                .join('')}
            </ul>
          </div>`,
          )
          .join('')}
      </div>

      <div class="card" style="margin-bottom:14px;">
        <h4 style="margin-bottom:10px;">Trip Notes (${notes.length})</h4>
        <form id="td-add-note-form" style="display:flex; gap:8px; margin-bottom:10px;">
          <input id="td-note-title" placeholder="Note Title" required />
          <input id="td-note-content" placeholder="Content" required />
          <button type="submit" class="btn btn-primary btn-sm">+ Note</button>
        </form>
        ${notes
          .map(
            (n) => `
          <div style="display:flex; justify-content:space-between; align-items:center; padding:6px 0; border-top:1px solid var(--border); font-size:13px;">
            <div><strong>${escapeHtml(n.title)}</strong> (${escapeHtml(n.visibility)}): ${escapeHtml(n.content)}</div>
            <button class="btn btn-danger btn-sm" data-td-del-note="${escapeHtml(n.id)}">x</button>
          </div>`,
          )
          .join('')}
      </div>

      <div class="card">
        <h4 style="margin-bottom:10px;">Expenses (${expenses.length})</h4>
        <form id="td-add-exp-form" style="display:flex; gap:8px; margin-bottom:10px;">
          <input id="td-exp-title" placeholder="Expense Title" required />
          <input id="td-exp-amount" type="number" min="0" step="any" placeholder="Amount" style="width:110px" required />
          <input id="td-exp-date" type="date" style="width:140px" required />
          <button type="submit" class="btn btn-primary btn-sm">+ Expense</button>
        </form>
        ${expenses
          .map(
            (ex) => `
          <div style="display:flex; justify-content:space-between; align-items:center; padding:6px 0; border-top:1px solid var(--border); font-size:13px;">
            <div><strong>${escapeHtml(ex.title)}</strong> — ${escapeHtml(ex.amount)} ${escapeHtml(ex.currency)} (${escapeHtml(ex.expenseDate)})</div>
            <button class="btn btn-danger btn-sm" data-td-del-exp="${escapeHtml(ex.id)}">x</button>
          </div>`,
          )
          .join('')}
      </div>
    `;

    $('trip-details-modal').classList.remove('hidden');
  } catch (err) {
    showToast(err.message);
  }
}

async function loadNotifications() {
  try {
    const res = await api('/admin/notifications?limit=100');
    $('notifications-body').innerHTML = res.data
      .map(
        (n) => `
      <tr>
        <td><strong>${escapeHtml(n.title)}</strong></td>
        <td>${escapeHtml(n.message)}</td>
        <td><span class="badge badge-info">${escapeHtml(n.type)}</span></td>
        <td>${escapeHtml(String(n.userId).slice(0, 8))}...</td>
        <td>${n.isRead ? 'Yes' : 'No'}</td>
        <td><button class="btn btn-danger btn-sm" data-del-notif="${escapeHtml(n.id)}">Delete</button></td>
      </tr>`,
      )
      .join('');
  } catch (err) {
    showToast(err.message);
  }
}

async function loadAiJobs() {
  try {
    const res = await api('/admin/ai-jobs?limit=50');
    $('ai-jobs-body').innerHTML = res.data
      .map(
        (j) => `
      <tr>
        <td>${escapeHtml(String(j.id).slice(0, 12))}...</td>
        <td><span class="badge ${j.status === 'COMPLETED' ? 'badge-success' : 'badge-warning'}">${escapeHtml(j.status)}</span></td>
        <td>${escapeHtml(j.provider || '-')} / ${escapeHtml(j.aiModel || '-')}</td>
        <td>v${escapeHtml(j.revisionNumber)}</td>
        <td>${escapeHtml(new Date(j.createdAt).toLocaleString())}</td>
        <td><button class="btn btn-danger btn-sm" data-del-ai="${escapeHtml(j.id)}">Delete</button></td>
      </tr>`,
      )
      .join('');
  } catch (err) {
    showToast(err.message);
  }
}

async function loadAuditLogs() {
  try {
    const params = new URLSearchParams({ page: auditQuery.page, limit: auditQuery.limit });
    const q = ($('filter-audit')?.value || '').trim();
    const type = $('filter-audit-type')?.value || '';
    if (q) params.set('q', q);
    if (type) params.set('targetType', type);
    const res = await api(`/admin/audit-logs?${params}`);
    $('audit-body').innerHTML = res.data.length
      ? res.data
          .map(
            (l) => `
      <tr>
        <td style="white-space:nowrap">${escapeHtml(new Date(l.createdAt).toLocaleString())}</td>
        <td>${escapeHtml(l.actorEmail || l.actorId)}${l.actorRole ? `<br/><small style="color:var(--muted)">${escapeHtml(l.actorRole.toLowerCase())}</small>` : ''}</td>
        <td><span class="badge badge-info">${escapeHtml(l.action)}</span></td>
        <td>${escapeHtml(auditTargetText(l))}</td>
        <td>${renderAuditDetails(l)}</td>
      </tr>`,
          )
          .join('')
      : '<tr><td colspan="5" class="empty-state">No matching entries.</td></tr>';
    renderPager('audit-pager', res.meta, (page) => {
      auditQuery.page = page;
      loadAuditLogs();
    });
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

  // Categories come from Master Data: active ones, plus the place's current one if it was turned off.
  try {
    const cats = (await api('/admin/master-data?kind=CATEGORY')).data;
    $('place-category').innerHTML = cats
      .filter((c) => c.active || c.value === place?.category)
      .map((c) => `<option value="${escapeHtml(c.value)}">${escapeHtml(c.icon && !/^[\x00-\x7F]+$/.test(c.icon) ? `${c.icon} ` : '')}${escapeHtml(c.label)}${c.active ? '' : ' (turned off)'}</option>`)
      .join('');
  } catch (err) {
    showToast(err.message, true);
  }

  $('place-modal-title').textContent = place ? 'Edit Place' : 'Add Place';
  $('place-id').value = place?.id || '';
  if (place?.destinationId) $('place-dest').value = place.destinationId;
  $('place-name').value = place?.name || '';
  $('place-slug').value = place?.slug || '';
  $('place-category').value = place?.category || $('place-category').options[0]?.value || '';
  $('place-rating').value = place?.rating ?? 4.5;
  $('place-lat').value = place?.latitude ?? '';
  $('place-lon').value = place?.longitude ?? '';
  $('place-desc').value = place?.description || '';
  placeImages = Array.isArray(place?.images) ? [...place.images] : [];
  $('place-image-url').value = '';
  renderPlaceImages();
  $('place-modal').classList.remove('hidden');
}

function renderPlaceImages() {
  $('place-images-count').textContent = placeImages.length ? `(${placeImages.length})` : '';
  $('place-images-list').innerHTML = placeImages.length
    ? placeImages
        .map(
          (url, i) => `
      <div class="image-tile${i === 0 ? ' is-cover' : ''}">
        <img src="${escapeHtml(url)}" alt="" loading="lazy" onerror="this.parentElement.classList.add('broken')" />
        <span class="image-broken-label">Can't load</span>
        ${i === 0 ? '<span class="image-cover-badge">Cover</span>' : ''}
        <div class="image-tile-actions">
          ${i > 0 ? `<button type="button" title="Make cover" data-img-cover="${i}">★</button>` : ''}
          ${i > 0 ? `<button type="button" title="Move left" data-img-left="${i}">‹</button>` : ''}
          ${i < placeImages.length - 1 ? `<button type="button" title="Move right" data-img-right="${i}">›</button>` : ''}
          <button type="button" title="Remove" data-img-remove="${i}">✕</button>
        </div>
      </div>`,
        )
        .join('')
    : '<div class="image-list-empty">No images yet</div>';
}

function addPlaceImagesFromInput() {
  const parts = $('place-image-url').value.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return;
  const invalid = [];
  let added = 0;
  for (const url of parts) {
    if (!/^https?:\/\/\S+$/i.test(url)) {
      invalid.push(url);
      continue;
    }
    if (!placeImages.includes(url)) {
      placeImages.push(url);
      added++;
    }
  }
  $('place-image-url').value = invalid.join('\n');
  renderPlaceImages();
  if (invalid.length) showToast('Image URLs must start with http:// or https://', true);
  else if (!added) showToast('That image is already added', true);
}

async function openTripModal(trip = null) {
  if (destinationsCache.length === 0) {
    const res = await api('/admin/destinations?limit=100');
    destinationsCache = res.data;
  }
  if (usersCache.length === 0) {
    const res = await api('/admin/users?limit=100');
    usersCache = res.data;
  }
  $('trip-owner').innerHTML = usersCache
    .map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.displayName)} (${escapeHtml(u.email)})</option>`)
    .join('');
  $('trip-dest').innerHTML = destinationsCache
    .map((d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)}</option>`)
    .join('');

  $('trip-modal-title').textContent = trip ? 'Edit Trip' : 'Create Trip';
  $('trip-id').value = trip?.id || '';
  $('trip-owner-dest-row').classList.toggle('hidden', Boolean(trip));
  $('trip-name').value = trip?.name || '';
  $('trip-start').value = trip?.startDate || '2027-01-10';
  $('trip-end').value = trip?.endDate || '2027-01-15';
  $('trip-budget').value = trip?.budgetAmount ?? 30000;
  $('trip-currency').value = trip?.budgetCurrency || 'INR';
  $('trip-status').value = trip?.status || 'PLANNING';
  $('trip-modal').classList.remove('hidden');
}

// Event Listeners
$('toggle-password-btn').addEventListener('click', () => {
  const input = $('login-password');
  const isPass = input.type === 'password';
  input.type = isPass ? 'text' : 'password';
  $('toggle-password-btn').textContent = isPass ? 'Hide' : 'Show';
});

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').classList.add('hidden');
  const submitBtn = $('login-submit-btn');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Signing in...';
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
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Sign In to Console';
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

$('menu-toggle-btn').addEventListener('click', () => toggleMobileSidebar());
$('sidebar-backdrop').addEventListener('click', () => toggleMobileSidebar(true));
$('theme-toggle-btn').addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  applyTheme(current === 'dark' ? 'light' : 'dark');
});
$('filter-destinations').addEventListener('input', renderDestinations);
$('filter-places').addEventListener('input', onPlacesFilterChange);
$('filter-places-state').addEventListener('change', onPlacesFilterChange);
let auditSearchTimer = null;
$('filter-audit').addEventListener('input', () => {
  clearTimeout(auditSearchTimer);
  auditSearchTimer = setTimeout(() => {
    auditQuery.page = 1;
    loadAuditLogs();
  }, 250);
});
$('filter-audit-type').addEventListener('change', () => {
  auditQuery.page = 1;
  loadAuditLogs();
});
$('close-place-history-modal').addEventListener('click', () => $('place-history-modal').classList.add('hidden'));
$('places-publish-selected-btn').addEventListener('click', () => bulkPublishSelected('publish'));
$('places-unpublish-selected-btn').addEventListener('click', () => bulkPublishSelected('unpublish'));
$('users-body').addEventListener('change', async (e) => {
  const id = e.target.dataset?.userRole;
  if (!id) return;
  const role = e.target.value;
  try {
    await api(`/admin/users/${id}/role`, { method: 'PATCH', body: JSON.stringify({ role }) });
    showToast(`Role updated to ${role.toLowerCase()}`);
  } catch (err) {
    showToast(err.message, true);
  }
  loadUsers();
});
$('filter-users').addEventListener('input', renderUsers);
$('filter-trips').addEventListener('input', renderTrips);

$('dest-name').addEventListener('input', () => {
  if (!$('dest-id').value) $('dest-slug').value = slugify($('dest-name').value);
});
$('place-name').addEventListener('input', () => {
  if (!$('place-id').value) $('place-slug').value = slugify($('place-name').value);
});

$('refresh-dashboard-btn').addEventListener('click', loadDashboard);
$('add-destination-btn').addEventListener('click', () => openDestinationModal());
$('close-dest-modal').addEventListener('click', () => $('destination-modal').classList.add('hidden'));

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
      await api(`/admin/destinations/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
      showToast('Destination updated');
    } else {
      await api('/admin/destinations', { method: 'POST', body: JSON.stringify(payload) });
      showToast('Destination created');
    }
    $('destination-modal').classList.add('hidden');
    loadDestinations();
  } catch (err) {
    showToast(err.message);
  }
});

$('add-place-btn').addEventListener('click', () => openPlaceModal());
$('close-place-modal').addEventListener('click', () => $('place-modal').classList.add('hidden'));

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
    images: placeImages,
  };
  if ($('place-image-url').value.trim()) {
    showToast('Click "Add" to add the pasted image URL, or clear the field', true);
    return;
  }
  try {
    if (id) {
      await api(`/admin/places/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
      showToast('Place updated');
    } else {
      await api('/admin/places', { method: 'POST', body: JSON.stringify(payload) });
      showToast('Place created as a draft. Submit or publish it from the list');
    }
    $('place-modal').classList.add('hidden');
    loadPlaces();
  } catch (err) {
    showToast(err.message);
  }
});

$('place-image-add').addEventListener('click', addPlaceImagesFromInput);
$('place-image-url').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    addPlaceImagesFromInput();
  }
});
$('place-images-list').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const ds = btn.dataset;
  const move = (from, to) => placeImages.splice(to, 0, placeImages.splice(from, 1)[0]);
  if (ds.imgRemove !== undefined) placeImages.splice(Number(ds.imgRemove), 1);
  if (ds.imgCover !== undefined) move(Number(ds.imgCover), 0);
  if (ds.imgLeft !== undefined) move(Number(ds.imgLeft), Number(ds.imgLeft) - 1);
  if (ds.imgRight !== undefined) move(Number(ds.imgRight), Number(ds.imgRight) + 1);
  renderPlaceImages();
});

// ==================== PLACES: BULK DELETE ====================
let visiblePlaceIds = [];

function updatePlaceSelectionUi(rows) {
  if (rows) visiblePlaceIds = rows.map((p) => p.id);
  const n = selectedPlaceIds.size;
  const btn = $('places-delete-selected-btn');
  btn.classList.toggle('hidden', n === 0);
  btn.textContent = `Delete selected (${n})`;
  $('places-publish-selected-btn').classList.toggle('hidden', n === 0);
  $('places-publish-selected-btn').textContent = `Publish selected (${n})`;
  $('places-unpublish-selected-btn').classList.toggle('hidden', n === 0);
  $('places-unpublish-selected-btn').textContent = `Unpublish selected (${n})`;
  const all = $('places-select-all');
  const shownSelected = visiblePlaceIds.filter((id) => selectedPlaceIds.has(id)).length;
  all.checked = visiblePlaceIds.length > 0 && shownSelected === visiblePlaceIds.length;
  all.indeterminate = shownSelected > 0 && shownSelected < visiblePlaceIds.length;
}

function bulkDeleteMessage(r) {
  const parts = [];
  if (r.deleted) parts.push(`${r.deleted} deleted`);
  if (r.deactivated) parts.push(`${r.deactivated} deactivated (used in trip itineraries)`);
  return parts.join(', ') || 'No places matched';
}

$('places-body').addEventListener('change', (e) => {
  const id = e.target.dataset?.placeCheck;
  if (!id) return;
  if (e.target.checked) selectedPlaceIds.add(id);
  else selectedPlaceIds.delete(id);
  e.target.closest('tr').classList.toggle('row-selected', e.target.checked);
  updatePlaceSelectionUi();
});

$('places-select-all').addEventListener('change', (e) => {
  visiblePlaceIds.forEach((id) => (e.target.checked ? selectedPlaceIds.add(id) : selectedPlaceIds.delete(id)));
  renderPlaces();
});

$('places-delete-selected-btn').addEventListener('click', async () => {
  const ids = [...selectedPlaceIds];
  if (!ids.length) return;
  try {
    const preview = await api('/admin/places/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ ids, dryRun: true }),
    });
    const p = preview.data;
    let msg = `Delete ${ids.length} selected place(s)?`;
    if (p.deactivated) msg += `\n\n${p.deactivated} of them are used in trip itineraries and will be deactivated instead of deleted.`;
    msg += '\n\nThis cannot be undone.';
    if (!confirm(msg)) return;
    const res = await api('/admin/places/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) });
    selectedPlaceIds.clear();
    showToast(bulkDeleteMessage(res.data));
    loadPlaces();
  } catch (err) {
    showToast(err.message, true);
  }
});

let placesDeleteCountSeq = 0;
async function refreshPlacesDeleteSummary() {
  const seq = ++placesDeleteCountSeq;
  const destinationId = $('places-delete-scope').value;
  $('places-delete-summary').textContent = 'Counting…';
  $('places-delete-submit').disabled = true;
  try {
    const res = await api('/admin/places/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ all: true, dryRun: true, ...(destinationId ? { destinationId } : {}) }),
    });
    if (seq !== placesDeleteCountSeq) return;
    const r = res.data;
    $('places-delete-summary').dataset.matched = String(r.matched);
    $('places-delete-summary').innerHTML = r.matched
      ? `<strong>${r.matched} place(s)</strong> will be removed: ${r.deleted} permanently deleted` +
        (r.deactivated ? `, <strong>${r.deactivated}</strong> deactivated instead because trips use them in their itineraries` : '') +
        '. This cannot be undone.'
      : 'There are no places to delete here.';
    updatePlacesDeleteSubmit();
  } catch (err) {
    if (seq === placesDeleteCountSeq) $('places-delete-summary').textContent = err.message;
  }
}

function updatePlacesDeleteSubmit() {
  const matched = Number($('places-delete-summary').dataset.matched || 0);
  $('places-delete-submit').disabled = !(matched > 0 && $('places-delete-confirm').value.trim() === 'DELETE');
}

$('places-delete-all-btn').addEventListener('click', async () => {
  try {
    if (destinationsCache.length === 0) {
      const destRes = await api('/admin/destinations?limit=100');
      destinationsCache = destRes.data;
    }
  } catch (err) {
    showToast(err.message, true);
  }
  $('places-delete-scope').innerHTML =
    '<option value="">All places (every destination)</option>' +
    destinationsCache
      .map((d) => `<option value="${escapeHtml(d.id)}">Only places in ${escapeHtml(d.name)} (${escapeHtml(d.countryCode)})</option>`)
      .join('');
  $('places-delete-confirm').value = '';
  $('places-delete-summary').dataset.matched = '0';
  $('places-delete-modal').classList.remove('hidden');
  refreshPlacesDeleteSummary();
});

$('close-places-delete-modal').addEventListener('click', () => $('places-delete-modal').classList.add('hidden'));
$('places-delete-scope').addEventListener('change', refreshPlacesDeleteSummary);
$('places-delete-confirm').addEventListener('input', updatePlacesDeleteSubmit);

$('places-delete-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  e.stopPropagation();
  if ($('places-delete-confirm').value.trim() !== 'DELETE') return;
  const destinationId = $('places-delete-scope').value;
  const btn = $('places-delete-submit');
  btn.disabled = true;
  btn.textContent = 'Deleting…';
  try {
    const res = await api('/admin/places/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ all: true, ...(destinationId ? { destinationId } : {}) }),
    });
    $('places-delete-modal').classList.add('hidden');
    selectedPlaceIds.clear();
    showToast(bulkDeleteMessage(res.data));
    loadPlaces();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.textContent = 'Delete places';
    updatePlacesDeleteSubmit();
  }
});

$('add-user-btn').addEventListener('click', () => $('user-modal').classList.remove('hidden'));
$('close-user-modal').addEventListener('click', () => $('user-modal').classList.add('hidden'));

$('user-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        displayName: $('user-name').value.trim(),
        email: $('user-email').value.trim(),
        password: $('user-password').value,
        role: $('user-role').value,
      }),
    });
    showToast('User created');
    $('user-modal').classList.add('hidden');
    $('user-form').reset();
    loadUsers();
  } catch (err) {
    showToast(err.message);
  }
});

$('add-trip-btn').addEventListener('click', () => openTripModal());
$('close-trip-modal').addEventListener('click', () => $('trip-modal').classList.add('hidden'));
$('close-td-modal').addEventListener('click', () => $('trip-details-modal').classList.add('hidden'));

$('trip-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('trip-id').value;
  try {
    if (id) {
      await api(`/admin/trips/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: $('trip-name').value.trim(),
          startDate: $('trip-start').value,
          endDate: $('trip-end').value,
          budgetAmount: parseFloat($('trip-budget').value),
          budgetCurrency: $('trip-currency').value.trim().toUpperCase(),
          status: $('trip-status').value,
        }),
      });
      showToast('Trip updated');
    } else {
      await api('/admin/trips', {
        method: 'POST',
        body: JSON.stringify({
          ownerId: $('trip-owner').value,
          destinationId: $('trip-dest').value,
          name: $('trip-name').value.trim(),
          startDate: $('trip-start').value,
          endDate: $('trip-end').value,
          budgetAmount: parseFloat($('trip-budget').value),
          budgetCurrency: $('trip-currency').value.trim().toUpperCase(),
          status: $('trip-status').value,
        }),
      });
      showToast('Trip created');
    }
    $('trip-modal').classList.add('hidden');
    loadTrips();
  } catch (err) {
    showToast(err.message);
  }
});

$('send-notif-btn').addEventListener('click', async () => {
  if (usersCache.length === 0) {
    const res = await api('/admin/users?limit=100');
    usersCache = res.data;
  }
  $('notif-user').innerHTML =
    '<option value="">-- Broadcast to ALL Active Users --</option>' +
    usersCache
      .map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.displayName)} (${escapeHtml(u.email)})</option>`)
      .join('');
  $('notif-modal').classList.remove('hidden');
});
$('close-notif-modal').addEventListener('click', () => $('notif-modal').classList.add('hidden'));

$('notif-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const userId = $('notif-user').value || undefined;
    await api('/admin/notifications', {
      method: 'POST',
      body: JSON.stringify({
        userId,
        title: $('notif-title').value.trim(),
        message: $('notif-message').value.trim(),
      }),
    });
    showToast('Notification sent');
    $('notif-modal').classList.add('hidden');
    $('notif-form').reset();
    loadNotifications();
  } catch (err) {
    showToast(err.message);
  }
});

$('run-weather-test').addEventListener('click', async () => {
  try {
    const res = await api(
      `/weather/current?latitude=${encodeURIComponent($('test-weather-lat').value)}&longitude=${encodeURIComponent($('test-weather-lon').value)}`,
    );
    $('integration-output').textContent = JSON.stringify(res.data, null, 2);
  } catch (err) {
    $('integration-output').textContent = err.message;
  }
});

$('run-curr-test').addEventListener('click', async () => {
  try {
    const res = await api(
      `/currency/convert?amount=${encodeURIComponent($('test-curr-amount').value)}&from=${encodeURIComponent($('test-curr-from').value)}&to=${encodeURIComponent($('test-curr-to').value)}`,
    );
    $('integration-output').textContent = JSON.stringify(res.data, null, 2);
  } catch (err) {
    $('integration-output').textContent = err.message;
  }
});

// Delegated form submits inside Manage Trip Modal
document.addEventListener('submit', async (e) => {
  if (e.target.id === 'td-add-day-form') {
    e.preventDefault();
    try {
      await api(`/admin/trips/${currentManagedTripId}/itinerary/days`, {
        method: 'POST',
        body: JSON.stringify({
          dayNumber: parseInt($('td-day-num').value, 10),
          title: $('td-day-title').value.trim(),
        }),
      });
      openManageTripModal(currentManagedTripId);
    } catch (err) {
      showToast(err.message);
    }
  }
  if (e.target.id === 'td-add-item-form') {
    e.preventDefault();
    try {
      await api(`/admin/trips/${currentManagedTripId}/itinerary/items`, {
        method: 'POST',
        body: JSON.stringify({
          dayId: $('td-item-day').value,
          name: $('td-item-name').value.trim(),
        }),
      });
      openManageTripModal(currentManagedTripId);
    } catch (err) {
      showToast(err.message);
    }
  }
  if (e.target.id === 'td-add-note-form') {
    e.preventDefault();
    try {
      await api(`/admin/trips/${currentManagedTripId}/notes`, {
        method: 'POST',
        body: JSON.stringify({
          title: $('td-note-title').value.trim(),
          content: $('td-note-content').value.trim(),
        }),
      });
      openManageTripModal(currentManagedTripId);
    } catch (err) {
      showToast(err.message);
    }
  }
  if (e.target.id === 'td-add-exp-form') {
    e.preventDefault();
    try {
      await api(`/admin/trips/${currentManagedTripId}/expenses`, {
        method: 'POST',
        body: JSON.stringify({
          title: $('td-exp-title').value.trim(),
          category: 'OTHER',
          amount: parseFloat($('td-exp-amount').value),
          currency: 'INR',
          expenseDate: $('td-exp-date').value,
        }),
      });
      openManageTripModal(currentManagedTripId);
    } catch (err) {
      showToast(err.message);
    }
  }
});

// Delegated table actions
document.addEventListener('click', async (e) => {
  const ds = e.target.dataset;
  try {
    if (ds.editDest) {
      const dest = destinationsCache.find((d) => d.id === ds.editDest);
      if (dest) openDestinationModal(dest);
    }
    if (ds.delDest && confirm('Delete or deactivate this destination?')) {
      await api(`/admin/destinations/${ds.delDest}`, { method: 'DELETE' });
      showToast('Destination removed');
      loadDestinations();
    }
    if (ds.editPlace) {
      const place = placesCache.find((p) => p.id === ds.editPlace);
      if (place) openPlaceModal(place);
    }
    if (ds.delPlace && confirm('Delete or deactivate this place?')) {
      await api(`/admin/places/${ds.delPlace}`, { method: 'DELETE' });
      showToast('Place removed');
      loadPlaces();
    }
    if (ds.toggleStatus) {
      const next = ds.currentStatus === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
      await api(`/admin/users/${ds.toggleStatus}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ accountStatus: next }),
      });
      showToast(`User status updated to ${next}`);
      loadUsers();
    }
    if (ds.placeFlow) await runPlaceWorkflow(ds.placeFlow, ds.placeId);
    if (ds.placeHistory) openPlaceHistory(ds.placeHistory);
    if (ds.delUser && confirm('Soft-delete this user?')) {
      await api(`/admin/users/${ds.delUser}`, { method: 'DELETE' });
      showToast('User deleted');
      loadUsers();
    }
    if (ds.manageTrip) openManageTripModal(ds.manageTrip);
    if (ds.editTrip) {
      const trip = tripsCache.find((t) => t.id === ds.editTrip);
      if (trip) openTripModal(trip);
    }
    if (ds.delTrip && confirm('Soft-delete this trip?')) {
      await api(`/admin/trips/${ds.delTrip}`, { method: 'DELETE' });
      showToast('Trip deleted');
      loadTrips();
    }
    if (ds.tdDelDay) {
      await api(`/admin/trips/${currentManagedTripId}/itinerary/days/${ds.tdDelDay}`, { method: 'DELETE' });
      openManageTripModal(currentManagedTripId);
    }
    if (ds.tdDelItem) {
      await api(`/admin/trips/${currentManagedTripId}/itinerary/items/${ds.tdDelItem}`, { method: 'DELETE' });
      openManageTripModal(currentManagedTripId);
    }
    if (ds.tdDelNote) {
      await api(`/admin/trips/${currentManagedTripId}/notes/${ds.tdDelNote}`, { method: 'DELETE' });
      openManageTripModal(currentManagedTripId);
    }
    if (ds.tdDelExp) {
      await api(`/admin/trips/${currentManagedTripId}/expenses/${ds.tdDelExp}`, { method: 'DELETE' });
      openManageTripModal(currentManagedTripId);
    }
    if (ds.delNotif) {
      await api(`/admin/notifications/${ds.delNotif}`, { method: 'DELETE' });
      showToast('Notification deleted');
      loadNotifications();
    }
    if (ds.delAi) {
      await api(`/admin/ai-jobs/${ds.delAi}`, { method: 'DELETE' });
      showToast('AI job deleted');
      loadAiJobs();
    }
  } catch (err) {
    showToast(err.message);
  }
});

// ==================== CSV / EXCEL IMPORT ====================
const IMPORT_CONFIG = {
  destinations: {
    title: 'Import Destinations',
    desc:
      'Create many destinations at once. Required columns: name, type, countryCode, latitude, longitude. ' +
      'Rows whose slug already exists are skipped.',
    after: () => loadDestinations(),
  },
  places: {
    title: 'Import Places & Attractions',
    desc:
      'Create many places at once. Required columns: name, destinationSlug (or destinationId), category, latitude, longitude. ' +
      'Rows whose slug already exists are skipped.',
    after: () => loadPlaces(),
  },
  trips: {
    title: 'Import Trips',
    desc:
      'Create trips for users. Required columns: name, ownerEmail (or ownerId), destinationSlug (or destinationId), startDate, endDate (YYYY-MM-DD).',
    after: () => loadTrips(),
  },
  itineraries: {
    title: 'Import Itineraries',
    desc:
      'Add itinerary days and items. One row per item: tripId (or exact tripName), dayNumber, dayTitle, itemName or placeSlug, itemType, startTime, endTime… ' +
      'Days that do not exist yet are created automatically.',
    after: () => {
      loadTrips();
      if (importState.tripId && !$('trip-details-modal').classList.contains('hidden')) {
        openManageTripModal(importState.tripId);
      }
    },
  },
};

const importState = { entity: '', tripId: '', file: null, busy: false };

function openImportModal(entity, tripId = '', tripName = '') {
  const cfg = IMPORT_CONFIG[entity];
  if (!cfg) return;
  importState.entity = entity;
  importState.tripId = tripId;
  importState.file = null;
  $('import-title').textContent = tripName ? `Import Itinerary — ${tripName}` : cfg.title;
  $('import-desc').textContent = tripId
    ? 'All rows are added to this trip, so the tripId / tripName columns can be left empty. Required: dayNumber. Add itemName to create an item on that day.'
    : cfg.desc;
  $('import-file').value = '';
  $('import-file-label').textContent = 'Choose a .csv or .xlsx file';
  $('import-results').innerHTML = '';
  updateImportButtons();
  $('import-modal').classList.remove('hidden');
}

function updateImportButtons() {
  const disabled = !importState.file || importState.busy;
  $('import-validate-btn').disabled = disabled;
  $('import-submit-btn').disabled = disabled;
}

function setImportFile(file) {
  if (!file) return;
  if (!/\.(csv|xlsx)$/i.test(file.name)) {
    showToast('Please choose a .csv or .xlsx file', true);
    return;
  }
  importState.file = file;
  $('import-file-label').textContent = `${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)`;
  $('import-results').innerHTML = '';
  updateImportButtons();
}

async function apiUpload(path, file) {
  const fd = new FormData();
  fd.append('file', file);
  const headers = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const res = await fetch(`${API_BASE}${path}`, { method: 'POST', headers, body: fd });
  let json = {};
  try {
    json = await res.json();
  } catch (_) {
    /* non-JSON error */
  }
  if (!res.ok || !json.success) {
    throw new Error(json?.error?.details?.[0]?.message || json?.message || `Upload failed (${res.status})`);
  }
  return json;
}

async function downloadImportTemplate(format) {
  try {
    const headers = {};
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    const res = await fetch(`${API_BASE}/admin/import/templates/${importState.entity}?format=${format}`, { headers });
    if (!res.ok) throw new Error(`Could not download template (${res.status})`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `routedeck-${importState.entity}-template.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    showToast(err.message, true);
  }
}

const IMPORT_STATUS_BADGE = {
  created: ['badge-success', 'Created'],
  valid: ['badge-info', 'Valid'],
  skipped: ['badge-warning', 'Skipped'],
  error: ['badge-danger', 'Error'],
};

function renderImportResults(r) {
  const summary = r.dryRun
    ? `<span class="badge badge-info">${r.valid} ready to import</span>`
    : `<span class="badge badge-success">${r.created} created</span>`;
  const rows = r.rows
    .map((row) => {
      const [cls, text] = IMPORT_STATUS_BADGE[row.status] || ['badge-secondary', row.status];
      return `<tr>
        <td>${row.row}</td>
        <td><span class="badge ${cls}">${text}</span></td>
        <td>${escapeHtml(row.label || '-')}</td>
        <td style="color:var(--muted)">${escapeHtml(row.message || '')}</td>
      </tr>`;
    })
    .join('');
  $('import-results').innerHTML = `
    <div class="import-summary">
      ${r.dryRun ? '<span class="badge badge-secondary">Validation only — nothing saved</span>' : ''}
      ${summary}
      ${r.skipped ? `<span class="badge badge-warning">${r.skipped} skipped</span>` : ''}
      ${r.failed ? `<span class="badge badge-danger">${r.failed} with errors</span>` : ''}
      <span class="badge badge-secondary">${r.totalRows} rows</span>
    </div>
    <div class="import-results-table">
      <table>
        <thead><tr><th>Row</th><th>Status</th><th>Record</th><th>Details</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

async function runImport(dryRun) {
  if (!importState.file || importState.busy) return;
  importState.busy = true;
  updateImportButtons();
  const btn = dryRun ? $('import-validate-btn') : $('import-submit-btn');
  const original = btn.textContent;
  btn.textContent = dryRun ? 'Validating…' : 'Importing…';
  try {
    const params = new URLSearchParams();
    if (dryRun) params.set('dryRun', 'true');
    if (importState.entity === 'itineraries' && importState.tripId) params.set('tripId', importState.tripId);
    const qs = params.toString() ? `?${params}` : '';
    const res = await apiUpload(`/admin/import/${importState.entity}${qs}`, importState.file);
    renderImportResults(res.data);
    if (!dryRun) {
      const { created, failed } = res.data;
      showToast(`Imported ${created} record(s)${failed ? `, ${failed} failed` : ''}`, created === 0 && failed > 0);
      if (created > 0) IMPORT_CONFIG[importState.entity].after();
    }
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.textContent = original;
    importState.busy = false;
    updateImportButtons();
  }
}

document.addEventListener('click', (e) => {
  const opener = e.target.closest('[data-open-import]');
  if (opener) {
    openImportModal(opener.dataset.openImport, opener.dataset.importTripId || '', opener.dataset.importTripName || '');
    return;
  }
  const tpl = e.target.closest('[data-import-template]');
  if (tpl) downloadImportTemplate(tpl.dataset.importTemplate);
});

$('close-import-modal').addEventListener('click', () => $('import-modal').classList.add('hidden'));
$('import-file').addEventListener('change', (e) => setImportFile(e.target.files[0]));
$('import-validate-btn').addEventListener('click', () => runImport(true));
$('import-form').addEventListener('submit', (e) => {
  e.preventDefault();
  e.stopPropagation();
  runImport(false);
});
['dragenter', 'dragover'].forEach((evt) =>
  $('import-drop').addEventListener(evt, (e) => {
    e.preventDefault();
    $('import-drop').classList.add('dragover');
  }),
);
['dragleave', 'drop'].forEach((evt) =>
  $('import-drop').addEventListener(evt, (e) => {
    e.preventDefault();
    $('import-drop').classList.remove('dragover');
  }),
);
$('import-drop').addEventListener('drop', (e) => setImportFile(e.dataTransfer.files[0]));

initSession();

// ==================== MASTER DATA (C4) ====================
let masterKind = 'CATEGORY';
let masterCache = [];
const MASTER_KIND_LABEL = { CATEGORY: 'category', TAG: 'tag', FACILITY: 'facility' };

/** Emoji are shown as-is; anything else is an icon name for the app. */
function renderMasterIcon(icon) {
  if (!icon) return '<span style="color:var(--muted)">-</span>';
  return /^[\x00-\x7F]+$/.test(icon)
    ? `<span class="master-icon-name">${escapeHtml(icon)}</span>`
    : `<span class="master-icon">${escapeHtml(icon)}</span>`;
}

function renderMasterData() {
  const q = ($('filter-master')?.value || '').toLowerCase();
  const rows = masterCache.filter((m) => !q || m.label.toLowerCase().includes(q) || m.value.toLowerCase().includes(q));
  $('master-body').innerHTML = rows.length
    ? rows
        .map(
          (m) => `
      <tr class="${m.active ? '' : 'row-inactive'}">
        <td>${m.sortOrder}</td>
        <td>${renderMasterIcon(m.icon)}</td>
        <td><strong>${escapeHtml(m.label)}</strong></td>
        <td><code>${escapeHtml(m.value)}</code></td>
        <td>${m.usageCount ? `${m.usageCount} place${m.usageCount === 1 ? '' : 's'}` : '<span style="color:var(--muted)">none</span>'}</td>
        <td><label class="switch" title="${m.active ? 'Turn off' : 'Turn on'}"><input type="checkbox" data-master-toggle="${escapeHtml(m.id)}" ${m.active ? 'checked' : ''} aria-label="${escapeHtml(m.label)} active" /><span></span></label></td>
        <td class="actions-cell">
          <button class="btn btn-secondary btn-sm" data-master-edit="${escapeHtml(m.id)}">Edit</button>
          <button class="btn btn-danger btn-sm" data-master-del="${escapeHtml(m.id)}" ${m.usageCount ? 'disabled title="In use: turn it off instead"' : ''}>Delete</button>
        </td>
      </tr>`,
        )
        .join('')
    : '<tr><td colspan="7" class="empty-state">Nothing here yet.</td></tr>';
}

async function loadMasterData() {
  document.querySelectorAll('[data-master-kind]').forEach((b) => b.classList.toggle('active', b.dataset.masterKind === masterKind));
  try {
    const res = await api(`/admin/master-data?kind=${masterKind}&withUsage=true`);
    masterCache = res.data;
    renderMasterData();
  } catch (err) {
    showToast(err.message, true);
  }
}

function openMasterModal(item = null) {
  const kindName = MASTER_KIND_LABEL[masterKind];
  $('master-modal-title').textContent = item ? `Edit ${kindName}` : `Add ${kindName}`;
  $('master-id').value = item?.id || '';
  $('master-kind').value = item?.kind || masterKind;
  $('master-label').value = item?.label || '';
  $('master-value').value = item?.value || '';
  $('master-value').disabled = !!item;
  $('master-value-hint').textContent = item
    ? 'The code is stored on places, so it cannot be changed.'
    : 'Stored on places and sent to the app. Made from the label if empty. It cannot be changed later.';
  $('master-icon').value = item?.icon || '';
  $('master-order').value = item ? item.sortOrder : '';
  $('master-active').checked = item ? item.active : true;
  $('master-modal').classList.remove('hidden');
  $('master-label').focus();
}

document.querySelectorAll('[data-master-kind]').forEach((btn) =>
  btn.addEventListener('click', () => {
    masterKind = btn.dataset.masterKind;
    $('filter-master').value = '';
    loadMasterData();
  }),
);
$('filter-master').addEventListener('input', renderMasterData);
$('add-master-btn').addEventListener('click', () => openMasterModal());
$('close-master-modal').addEventListener('click', () => $('master-modal').classList.add('hidden'));
$('master-value').addEventListener('input', (e) => {
  e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
});

$('master-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('master-id').value;
  const order = $('master-order').value;
  const body = {
    label: $('master-label').value.trim(),
    icon: $('master-icon').value.trim(),
    active: $('master-active').checked,
    ...(order !== '' ? { sortOrder: Number(order) } : {}),
  };
  try {
    if (id) {
      await api(`/admin/master-data/${id}`, { method: 'PUT', body: JSON.stringify(body) });
      showToast('Saved');
    } else {
      const value = $('master-value').value.trim();
      await api('/admin/master-data', {
        method: 'POST',
        body: JSON.stringify({ ...body, kind: $('master-kind').value, ...(value ? { value } : {}), ...(body.icon ? {} : { icon: undefined }) }),
      });
      showToast('Added');
    }
    $('master-modal').classList.add('hidden');
    loadMasterData();
  } catch (err) {
    showToast(err.message, true);
  }
});

$('master-body').addEventListener('change', async (e) => {
  const id = e.target.dataset?.masterToggle;
  if (!id) return;
  try {
    await api(`/admin/master-data/${id}`, { method: 'PUT', body: JSON.stringify({ active: e.target.checked }) });
    showToast(e.target.checked ? 'Turned on' : 'Turned off. Places that already use it keep it');
  } catch (err) {
    showToast(err.message, true);
  }
  loadMasterData();
});

$('master-body').addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const item = masterCache.find((m) => m.id === (btn.dataset.masterEdit || btn.dataset.masterDel));
  if (!item) return;
  if (btn.dataset.masterEdit) openMasterModal(item);
  if (btn.dataset.masterDel && confirm(`Delete "${item.label}"? This cannot be undone.`)) {
    try {
      await api(`/admin/master-data/${item.id}`, { method: 'DELETE' });
      showToast('Deleted');
      loadMasterData();
    } catch (err) {
      showToast(err.message, true);
    }
  }
});
