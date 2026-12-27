const API_BASE = '/api/v1';
let accessToken = localStorage.getItem('rd_admin_token') || '';
let destinationsCache = [];
let placesCache = [];
let usersCache = [];
let tripsCache = [];
let currentManagedTripId = '';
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
  reports: 'User Reports',
  feedback: 'App Feedback',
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
  if (tabName === 'destinations') {
    loadDestinations();
    if (destBrowse.view === 'browse') loadBrowse();
  }
  if (tabName === 'places') loadPlaces();
  if (tabName === 'users') loadUsers();
  if (tabName === 'trips') loadTrips();
  if (tabName === 'notifications') loadNotifications();
  if (tabName === 'ai') loadAiJobs();
  if (tabName === 'audit') loadAuditLogs();
  if (tabName === 'masterdata') loadMasterData();
  if (tabName === 'reports') loadReports();
  if (tabName === 'feedback') loadFeedback();
}

async function initSession() {
  if (!accessToken) {
    $('login-view').classList.remove('hidden');
    $('app-view').classList.add('hidden');
    return;
  }
  // Start the dashboard's requests now, alongside /auth/me, instead of one after the other.
  // The role comes from the saved token only to decide what to ask for; the server still checks it.
  const role = tokenRole();
  if (STAFF_ROLES.includes(role)) {
    dashboardPrefetch = fetchDashboard(role === 'ADMIN');
    dashboardPrefetch.catch(() => {});
    // After the rest of this file has run: the counts use state declared further down.
    queueMicrotask(() => {
      loadReportCounts();
      loadFeedbackCounts();
    });
  }
  try {
    const me = await api('/auth/me');
    if (!STAFF_ROLES.includes(me.data.role)) {
      throw new Error('Admin or editor access required');
    }
    currentUser = me.data;
    if (me.data.role !== role) dashboardPrefetch = null; // role changed since sign-in: ask again
    document.body.classList.toggle('is-editor', !isAdmin());
    $('admin-email-label').textContent = `${me.data.email}${isAdmin() ? '' : ' · Editor'}`;
    $('login-view').classList.add('hidden');
    $('app-view').classList.remove('hidden');
    switchTab('dashboard');
  } catch {
    dashboardPrefetch = null;
    accessToken = '';
    localStorage.removeItem('rd_admin_token');
    $('login-view').classList.remove('hidden');
    $('app-view').classList.add('hidden');
  }
}

/** Role claim of the saved access token, or null. Used only to start requests early. */
function tokenRole() {
  try {
    const part = accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '='))).role || null;
  } catch {
    return null;
  }
}

/** Requests started at sign-in, before the dashboard tab opens; used once. */
let dashboardPrefetch = null;

function fetchDashboard(admin) {
  return Promise.all([
    api('/admin/dashboard'),
    admin ? api('/admin/audit-logs?limit=10') : Promise.resolve({ data: [] }),
  ]);
}

async function loadDashboard() {
  const prefetched = dashboardPrefetch;
  dashboardPrefetch = null;
  // The counts load beside the stats, not after them (at sign-in they have already started).
  if (!prefetched) {
    loadReportCounts();
    loadFeedbackCounts();
  }
  try {
    const [dash, logs] = await (prefetched || fetchDashboard(isAdmin()));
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
  const show = $('filter-destinations-source')?.value || '';
  const rows = destinationsCache.filter(
    (d) =>
      (d.name.toLowerCase().includes(q) ||
        d.countryCode.toLowerCase().includes(q) ||
        d.slug.toLowerCase().includes(q)) &&
      (show !== 'auto' || d.autoAdded) &&
      (show !== 'review' || (d.autoAdded && !d.reviewedAt)),
  );
  // Auto-added lists: the most used first, so the ones people actually open get checked first.
  if (show) rows.sort((a, b) => demand(b) - demand(a));
  const toReview = destinationsCache.filter((d) => d.autoAdded && !d.reviewedAt).length;
  const reviewOpt = document.querySelector('#filter-destinations-source option[value="review"]');
  if (reviewOpt) reviewOpt.textContent = `Auto-added, to review: ${toReview} (most used first)`;
  $('destinations-body').innerHTML = rows.length
    ? rows
        .map(
          (d) => `
      <tr>
        <td><strong>${escapeHtml(d.name)}</strong>${autoAddedBadge(d)}<br/><small style="color:var(--muted)">${escapeHtml(d.slug)}</small>${autoFillNote(d)}</td>
        <td>${escapeHtml(d.type)}</td>
        <td>${escapeHtml(d.countryCode)}</td>
        <td>${escapeHtml(d.localCurrency)}</td>
        <td>${d.featured ? '<span class="badge badge-info">Featured</span>' : '-'}</td>
        <td><span class="badge ${d.status === 'ACTIVE' ? 'badge-success' : 'badge-warning'}">${escapeHtml(d.status)}</span></td>
        <td class="actions-cell">
          ${d.autoAdded && !d.reviewedAt ? `<button class="btn btn-secondary btn-sm" data-review-dest="${escapeHtml(d.id)}" title="You checked the details and places">Mark reviewed</button>` : ''}
          <button class="btn btn-primary btn-sm" data-add-places="${escapeHtml(d.id)}">Add places</button>
          <button class="btn btn-secondary btn-sm" data-edit-dest="${escapeHtml(d.id)}">Edit</button>
          <button class="btn btn-danger btn-sm" data-del-dest="${escapeHtml(d.id)}">Delete</button>
        </td>
      </tr>`,
        )
        .join('')
    : '<tr><td colspan="7" class="empty-state">No destinations found.</td></tr>';
}

/** Destinations added by app search, not by the team. */
function autoAddedBadge(d) {
  if (!d.autoAdded) return '';
  return d.reviewedAt
    ? ' <span class="badge badge-info" title="Added by app search, reviewed">Auto-added</span>'
    : ' <span class="badge badge-warning" title="Added by app search. Users can already see it and its places. Check them, then press Mark reviewed.">Auto-added, to review</span>';
}

/** How much app users use a destination: opens, plus trips planned for it (worth more). */
function demand(d) {
  return (d.viewCount || 0) + 5 * (d.tripCount || 0);
}

function autoFillNote(d) {
  const f = d.autoFill;
  if (!d.autoAdded) return '';
  const parts = [`${f?.added || 0} places added`];
  if (!f?.finishedAt) parts.push('still adding');
  parts.push(`${d.viewCount || 0} opens`, `${d.tripCount || 0} trips`);
  if (f?.failed) parts.push(`${f.failed} failed`);
  return `<br/><small style="color:var(--muted)">${escapeHtml(parts.join(', '))}</small>`;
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
        <td>${completenessCell(p.completeness)}</td>
        <td>${verifiedCell(p)}</td>
        <td class="actions-cell">
          <button class="btn btn-secondary btn-sm" data-edit-place="${escapeHtml(p.id)}">Edit</button>
          <button class="btn btn-secondary btn-sm" data-place-verify="${escapeHtml(p.id)}" title="Checked today: set the last verified date">Verify</button>
          ${placeWorkflowButtons(p)}
          <button class="btn btn-secondary btn-sm" data-place-history="${escapeHtml(p.id)}">History</button>
          ${isAdmin() ? `<button class="btn btn-danger btn-sm" data-del-place="${escapeHtml(p.id)}">Delete</button>` : ''}
        </td>
      </tr>`,
        )
        .join('')
    : '<tr><td colspan="10" class="empty-state">No places found.</td></tr>';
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

/** Filters shared by the list, the quality summary and the export. */
function placesFilterParams({ quality = true } = {}) {
  const params = new URLSearchParams();
  const q = ($('filter-places')?.value || '').trim();
  const state = $('filter-places-state')?.value || '';
  if (q) params.set('q', q);
  if (state) params.set('publishState', state);
  if (quality) {
    if (placesQualityFilter.missing.size) params.set('missing', [...placesQualityFilter.missing].join(','));
    if (placesQualityFilter.unverified) params.set('unverified', 'true');
  }
  return params;
}

function placesQueryString() {
  const params = placesFilterParams();
  params.set('page', placesQuery.page);
  params.set('limit', placesQuery.limit);
  return params.toString();
}

// ==================== PLACES: DATA QUALITY (C2) ====================
const QUALITY_LABELS = {
  description: 'Description',
  address: 'Address',
  photos: 'Photos',
  hours: 'Opening hours',
  price: 'Entry fee',
  visit: 'Visit info',
  tags: 'Tags / facilities',
  tips: 'Tips / rules',
  contact: 'Contact / links',
};
/** Chips shown in the quality bar, in this order. Each one filters by "missing". */
const QUALITY_CHIPS = [
  ['hours', 'Missing hours'],
  ['price', 'Missing price'],
  ['photos', 'No photos'],
  ['description', 'Missing description'],
  ['address', 'Missing address'],
  ['visit', 'Missing visit info'],
  ['tags', 'No tags'],
  ['tips', 'No tips'],
  ['contact', 'No contact'],
];
const placesQualityFilter = { missing: new Set(), unverified: false };
let placesQuality = null;

function completenessCell(c) {
  if (!c) return '-';
  const pct = c.score / c.total;
  const cls = pct >= 0.8 ? 'good' : pct >= 0.5 ? 'mid' : 'low';
  const tip = c.missing.length ? `Missing: ${c.missing.map((m) => QUALITY_LABELS[m] || m).join(', ')}` : 'All sections filled';
  return `<span class="completeness completeness-${cls}" title="${escapeHtml(tip)}">
    <span class="completeness-bar"><span style="width:${Math.round(pct * 100)}%"></span></span>${c.score}/${c.total}</span>`;
}

function verifiedCell(p) {
  if (!p.lastVerifiedAt) return '<span class="verified-stale" title="Never verified">Never</span>';
  const d = new Date(p.lastVerifiedAt);
  const text = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  return p.verificationStale
    ? `<span class="verified-stale" title="Not verified in the last 6 months">${escapeHtml(text)}</span>`
    : `<span class="verified-ok" title="Last verified">${escapeHtml(text)}</span>`;
}

function renderPlaceQuality() {
  const el = $('places-quality');
  if (!el) return;
  const qd = placesQuality;
  if (!qd) {
    el.innerHTML = '';
    return;
  }
  const chip = (attrs, label, count, active) =>
    `<button type="button" class="quality-chip ${active ? 'active' : ''}" ${attrs} aria-pressed="${active}">
      ${escapeHtml(label)} <span class="quality-count">${count}</span></button>`;
  const anyActive = placesQualityFilter.missing.size > 0 || placesQualityFilter.unverified;
  el.innerHTML = `
    <span class="quality-summary" title="Average completeness of the places in the current search">
      <strong>${qd.averageScore}/${qd.sections}</strong> average · ${qd.complete} of ${qd.total} complete</span>
    ${QUALITY_CHIPS.map(([key, label]) =>
      chip(`data-quality-missing="${key}"`, label, qd.missing[key] ?? 0, placesQualityFilter.missing.has(key)),
    ).join('')}
    ${chip('data-quality-unverified', 'Not verified in 6 months', qd.unverified, placesQualityFilter.unverified)}
    ${anyActive ? '<button type="button" class="btn btn-secondary btn-sm" data-quality-clear>Clear filters</button>' : ''}`;
}

let placeQualitySeq = 0;
async function loadPlaceQuality() {
  const seq = ++placeQualitySeq;
  try {
    const res = await api(`/admin/places/quality?${placesFilterParams({ quality: false })}`);
    if (seq !== placeQualitySeq) return;
    placesQuality = res.data;
    renderPlaceQuality();
  } catch (err) {
    showToast(err.message, true);
  }
}

$('places-quality').addEventListener('click', (e) => {
  const missing = e.target.closest('[data-quality-missing]');
  const unverified = e.target.closest('[data-quality-unverified]');
  const clear = e.target.closest('[data-quality-clear]');
  if (!missing && !unverified && !clear) return;
  if (missing) {
    const key = missing.dataset.qualityMissing;
    if (placesQualityFilter.missing.has(key)) placesQualityFilter.missing.delete(key);
    else placesQualityFilter.missing.add(key);
  }
  if (unverified) placesQualityFilter.unverified = !placesQualityFilter.unverified;
  if (clear) {
    placesQualityFilter.missing.clear();
    placesQualityFilter.unverified = false;
  }
  renderPlaceQuality();
  placesQuery.page = 1;
  loadPlaces({ quality: false });
});

async function verifyPlaces(ids) {
  if (!ids.length) return null;
  if (ids.length === 1) {
    const res = await api(`/admin/places/${ids[0]}/verify`, { method: 'POST', body: '{}' });
    showToast('Marked as verified today');
    return res.data;
  }
  const res = await api('/admin/places/bulk-verify', { method: 'POST', body: JSON.stringify({ ids }) });
  showToast(`${res.data.verified} place(s) marked as verified today`);
  return res.data;
}

async function verifySelectedPlaces() {
  const ids = [...selectedPlaceIds];
  if (!ids.length || !confirm(`Mark ${ids.length} selected place(s) as verified today? Only do this if their details were checked.`)) return;
  try {
    await verifyPlaces(ids);
    selectedPlaceIds.clear();
    loadPlaces();
  } catch (err) {
    showToast(err.message, true);
  }
}

// ==================== PLACES: EXPORT (C2) ====================
function openExportModal() {
  const parts = [];
  const q = ($('filter-places')?.value || '').trim();
  const state = $('filter-places-state')?.value || '';
  if (q) parts.push(`matching "${q}"`);
  if (state) parts.push(`in state ${PUBLISH_STATE_BADGE[state]?.[1] || state}`);
  placesQualityFilter.missing.forEach((m) => parts.push(`missing ${(QUALITY_LABELS[m] || m).toLowerCase()}`));
  if (placesQualityFilter.unverified) parts.push('not verified in 6 months');
  const total = placesMeta?.total ?? '?';
  $('export-scope').textContent = parts.length
    ? `Exports the ${total} place(s) in the current list: ${parts.join(', ')}.`
    : `Exports all ${total} place(s). Use the search and filters first to export fewer.`;
  $('export-modal').classList.remove('hidden');
}

async function downloadFile(path, fallbackName) {
  const headers = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const res = await fetch(`${API_BASE}${path}`, { headers });
  if (!res.ok) {
    let msg = `Download failed (${res.status})`;
    try {
      const json = await res.json();
      msg = json?.error?.details?.[0]?.message || json?.message || msg;
    } catch (_) {
      /* not JSON */
    }
    throw new Error(msg);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || fallbackName;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('places-export-btn').addEventListener('click', openExportModal);
$('close-export-modal').addEventListener('click', () => $('export-modal').classList.add('hidden'));
$('export-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const entity = $('export-entity').value;
  const format = $('export-format').value;
  const params = placesFilterParams();
  params.set('format', format);
  const btn = $('export-submit');
  btn.disabled = true;
  btn.textContent = 'Preparing…';
  try {
    await downloadFile(`/admin/export/${entity}?${params}`, `routedeck-${entity}.${format}`);
    $('export-modal').classList.add('hidden');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Download';
  }
});

let placesLoadSeq = 0;
async function loadPlaces({ quality = true } = {}) {
  const seq = ++placesLoadSeq;
  if (quality) loadPlaceQuality();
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
  const states = destinationsCache.filter((d) => (d.type === 'STATE' || d.type === 'TOURIST_REGION') && d.id !== dest?.id);
  $('dest-parent').innerHTML = `<option value="">None</option>` + states
    .map((d) => `<option value="${escapeHtml(d.id)}" ${d.id === dest?.parentDestinationId ? 'selected' : ''}>${escapeHtml(d.name)} (${escapeHtml(d.countryCode)})</option>`)
    .join('');
  $('dest-lat').value = dest?.latitude ?? '';
  $('dest-lon').value = dest?.longitude ?? '';
  $('dest-tz').value = dest?.timezone || 'UTC';
  $('dest-currency').value = dest?.localCurrency || 'USD';
  $('dest-image').value = dest?.imageUrl || '';
  const credit = dest?.imageCredit;
  $('dest-image-credit').classList.toggle('hidden', !credit?.text);
  $('dest-image-credit').textContent = credit?.text
    ? `Free photo from Wikipedia: ${credit.text}. Paste your own image link to replace it.`
    : '';
  $('dest-desc').value = dest?.description || '';
  $('dest-featured').value = String(Boolean(dest?.featured));
  $('dest-status').value = dest?.status || 'ACTIVE';
  const season = dest?.bestTimeToVisit || {};
  document.querySelectorAll('#destination-form [data-months]').forEach((box) => {
    const picked = season[box.dataset.months] || [];
    box.innerHTML = MONTHS_SHORT.map((label, i) => {
      const m = i + 1;
      const on = picked.includes(m);
      return `<label class="pe-chip ${on ? 'on' : ''}"><input type="checkbox" value="${m}" ${on ? 'checked' : ''} />${label}</label>`;
    }).join('');
  });
  $('dest-avoid-reason').value = season.avoidReason || '';
  $('dest-season-note').value = season.note || '';
  $('destination-modal').classList.remove('hidden');
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

document.querySelectorAll('#destination-form [data-months]').forEach((box) => {
  box.addEventListener('change', (e) => {
    const chip = e.target.closest('.pe-chip');
    if (chip) chip.classList.toggle('on', e.target.checked);
  });
});

/** The "When to go" fields as the API's bestTimeToVisit, or null when empty. */
function readDestinationSeason() {
  const out = {};
  document.querySelectorAll('#destination-form [data-months]').forEach((box) => {
    const list = [...box.querySelectorAll('input:checked')].map((i) => Number(i.value));
    if (list.length) out[box.dataset.months] = list;
  });
  const reason = $('dest-avoid-reason').value.trim();
  const note = $('dest-season-note').value.trim();
  if (reason) out.avoidReason = reason;
  if (note) out.note = note;
  return Object.keys(out).length ? out : null;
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
$('filter-destinations-source').addEventListener('change', renderDestinations);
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
$('places-verify-selected-btn').addEventListener('click', verifySelectedPlaces);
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
    parentDestinationId: $('dest-parent').value || null,
    latitude: parseFloat($('dest-lat').value),
    longitude: parseFloat($('dest-lon').value),
    timezone: $('dest-tz').value.trim(),
    localCurrency: $('dest-currency').value.trim().toUpperCase(),
    // Empty clears the photo when editing; the app then shows its plain picture.
    imageUrl: $('dest-image').value.trim() || (id ? null : undefined),
    description: $('dest-desc').value.trim(),
    featured: $('dest-featured').value === 'true',
    status: $('dest-status').value,
    bestTimeToVisit: readDestinationSeason(),
  };
  try {
    if (id) {
      await api(`/admin/destinations/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
      showToast('Destination updated');
    } else {
      const created = await api('/admin/destinations', { method: 'POST', body: JSON.stringify(payload) });
      showToast('Destination created');
      // Straight on to picking its places.
      $('destination-modal').classList.add('hidden');
      await loadDestinations();
      refreshBrowse();
      if (created?.data?.id) openQuickAdd(created.data.id);
      return;
    }
    $('destination-modal').classList.add('hidden');
    loadDestinations();
    refreshBrowse();
  } catch (err) {
    showToast(err.message);
  }
});

$('add-place-btn').addEventListener('click', () => openPlaceModal());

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
  $('places-verify-selected-btn').classList.toggle('hidden', n === 0);
  $('places-verify-selected-btn').textContent = `Mark verified (${n})`;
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

// Free Wikipedia photos for destinations and places without one (about 7 s per call).
async function findFreePhotos(destinationId) {
  const btn = $('free-photos-btn');
  const total = { destinationsAdded: 0, placesAdded: 0, creditsAdded: 0, notFound: 0 };
  btn.disabled = true;
  try {
    for (let round = 0; round < 60; round++) {
      btn.textContent = round ? `Finding photos… (${total.destinationsAdded + total.placesAdded} added)` : 'Finding photos…';
      const res = await api('/admin/photos/free', { method: 'POST', body: JSON.stringify(destinationId ? { destinationId } : {}) });
      const r = res.data;
      Object.keys(total).forEach((k) => (total[k] += r[k] || 0));
      if (r.done) break;
    }
    const parts = [];
    if (total.destinationsAdded) parts.push(`${total.destinationsAdded} destination photos`);
    if (total.placesAdded) parts.push(`${total.placesAdded} place photos`);
    if (total.creditsAdded) parts.push(`credits for ${total.creditsAdded} places`);
    showToast(
      parts.length
        ? `Added ${parts.join(', ')}${total.notFound ? `. ${total.notFound} had no free photo on Wikipedia` : ''}.`
        : total.notFound
          ? `No free photo found on Wikipedia for the ${total.notFound} left without one.`
          : 'Everything without a photo has already been looked at.',
    );
    loadDestinations();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Find free photos';
  }
}
$('free-photos-btn')?.addEventListener('click', () => findFreePhotos());

// Delegated table actions
document.addEventListener('click', async (e) => {
  const ds = e.target.dataset;
  try {
    if (ds.addPlaces) openQuickAdd(ds.addPlaces);
    if (ds.reviewDest) {
      await api(`/admin/destinations/${ds.reviewDest}/review`, { method: 'POST' });
      showToast('Marked as reviewed');
      loadDestinations();
      refreshBrowse();
    }
    if (ds.editDest) {
      const dest = destinationsCache.find((d) => d.id === ds.editDest) || browseDestById(ds.editDest);
      if (dest) openDestinationModal(dest);
    }
    if (ds.delDest && confirm('Delete or deactivate this destination?')) {
      await api(`/admin/destinations/${ds.delDest}`, { method: 'DELETE' });
      showToast('Destination removed');
      loadDestinations();
      refreshBrowse();
    }
    if (ds.editPlace) openPlaceModal(ds.editPlace);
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
    if (ds.placeVerify) {
      await verifyPlaces([ds.placeVerify]);
      loadPlaces();
    }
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
      'Rows whose slug already exists are skipped, unless you tick "Update places that already exist".',
    group: 'places',
    canUpdate: true,
    after: () => loadPlaces(),
  },
  hours: {
    title: 'Import Opening Hours',
    desc:
      'One row per opening period: placeSlug, day (MON…SUN), open and close (HH:mm). Use closed=true for a closed day, ' +
      'or a date (YYYY-MM-DD) for a holiday closure. All hours of each place in the file are replaced.',
    group: 'places',
    after: () => loadPlaces(),
  },
  prices: {
    title: 'Import Prices',
    desc:
      'One row per price: placeSlug, label, amount, currency (defaults to the destination currency). Use isFree=true for a free place. ' +
      'The entry fee of each place in the file is replaced.',
    group: 'places',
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
  renderImportKind();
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

/** Places, hours and prices share one modal with a switch at the top. */
function renderImportKind() {
  const cfg = IMPORT_CONFIG[importState.entity];
  const grouped = !!cfg.group;
  $('import-kind').classList.toggle('hidden', !grouped);
  document.querySelectorAll('[data-import-kind]').forEach((b) => b.classList.toggle('active', b.dataset.importKind === importState.entity));
  $('import-update-wrap').classList.toggle('hidden', !cfg.canUpdate);
  $('import-update').checked = false;
}

$('import-kind').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-import-kind]');
  if (!btn || importState.busy || btn.dataset.importKind === importState.entity) return;
  const file = importState.file;
  openImportModal(btn.dataset.importKind);
  if (file) setImportFile(file);
});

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
  updated: ['badge-success', 'Updated'],
  valid: ['badge-info', 'Valid'],
  skipped: ['badge-warning', 'Skipped'],
  error: ['badge-danger', 'Error'],
};

function renderImportResults(r) {
  const summary = r.dryRun
    ? `<span class="badge badge-info">${r.valid} ready to import</span>`
    : [
        r.created || !r.updated ? `<span class="badge badge-success">${r.created} created</span>` : '',
        r.updated ? `<span class="badge badge-success">${r.updated} updated</span>` : '',
      ].join(' ');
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
    if (IMPORT_CONFIG[importState.entity].canUpdate && $('import-update').checked) params.set('mode', 'update');
    const qs = params.toString() ? `?${params}` : '';
    const res = await apiUpload(`/admin/import/${importState.entity}${qs}`, importState.file);
    renderImportResults(res.data);
    if (!dryRun) {
      const { created, failed } = res.data;
      const updated = res.data.updated || 0;
      showToast(
        `Imported ${created} record(s)${updated ? `, updated ${updated}` : ''}${failed ? `, ${failed} failed` : ''}`,
        created + updated === 0 && failed > 0,
      );
      if (created + updated > 0) IMPORT_CONFIG[importState.entity].after();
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


// ==================== USER REPORTS QUEUE (C5) ====================
const REPORT_TYPES = {
  WRONG_HOURS: { label: 'Wrong hours', tab: 'hours' },
  WRONG_PRICE: { label: 'Wrong price', tab: 'fee' },
  CLOSED: { label: 'Closed', tab: 'basic' },
  WRONG_LOCATION: { label: 'Wrong location', tab: 'location' },
  OTHER: { label: 'Other', tab: 'basic' },
};
const REPORT_STATUS_BADGE = {
  OPEN: ['badge-warning', 'Open'],
  RESOLVED: ['badge-success', 'Resolved'],
  DISMISSED: ['badge-secondary', 'Dismissed'],
};
const reportsQuery = { page: 1, limit: 30, status: 'OPEN', type: '' };
let reportsCache = [];
let reportsSummary = null;
const reportClose = { report: null, status: '' };

/** Open count for the sidebar badge and the dashboard card. */
async function loadReportCounts() {
  try {
    const res = await api(`/admin/place-reports/summary?status=${reportsQuery.status || 'OPEN'}`);
    reportsSummary = res.data;
    const open = res.data.byStatus.OPEN || 0;
    const badge = $('nav-reports-count');
    badge.textContent = open > 99 ? '99+' : String(open);
    badge.classList.toggle('hidden', open === 0);
    if ($('stat-reports-open')) $('stat-reports-open').textContent = open;
    renderReportTypeFilter();
  } catch (err) {
    /* counts are a nice-to-have; the list shows its own errors */
  }
}

function renderReportTypeFilter() {
  const el = $('reports-type-filter');
  if (!el || !reportsSummary) return;
  const counts = reportsQuery.status ? reportsSummary.byType : null;
  const chip = (type, label) => {
    const active = reportsQuery.type === type;
    const n = counts ? (type ? counts[type] ?? 0 : Object.values(counts).reduce((a, b) => a + b, 0)) : null;
    return `<button type="button" class="quality-chip ${active ? 'active' : ''}" data-report-type="${type}" aria-pressed="${active}">
      ${escapeHtml(label)}${n === null ? '' : ` <span class="quality-count">${n}</span>`}</button>`;
  };
  el.innerHTML = chip('', 'All types') + Object.entries(REPORT_TYPES).map(([t, cfg]) => chip(t, cfg.label)).join('');
}

function renderReports() {
  const rows = reportsCache;
  $('reports-body').innerHTML = rows.length
    ? rows
        .map((r) => {
          const type = REPORT_TYPES[r.type] || { label: r.type };
          const [cls, label] = REPORT_STATUS_BADGE[r.status] || ['badge-secondary', r.status];
          const id = escapeHtml(r.id);
          const placeGone = !r.placeName;
          const closedInfo = r.status !== 'OPEN'
            ? `<small class="report-meta">${escapeHtml(r.resolvedByEmail || '')}${r.resolvedAt ? ` · ${escapeHtml(new Date(r.resolvedAt).toLocaleDateString())}` : ''}</small>${r.adminNote ? `<small class="workflow-note" title="Staff note">${escapeHtml(r.adminNote)}</small>` : ''}`
            : '';
          const actions = [];
          if (!placeGone) {
            actions.push(`<button class="btn btn-secondary btn-sm" data-report-open="${id}" title="Open the place in the editor">Open place</button>`);
            if (r.status === 'OPEN') actions.push(`<button class="btn btn-primary btn-sm" data-report-fix="${id}" title="Open the editor on the ${escapeHtml(type.label.toLowerCase())} section">Fix</button>`);
          }
          if (r.status === 'OPEN') {
            actions.push(`<button class="btn btn-secondary btn-sm" data-report-resolve="${id}">Resolve</button>`);
            actions.push(`<button class="btn btn-secondary btn-sm" data-report-dismiss="${id}">Dismiss</button>`);
          } else {
            actions.push(`<button class="btn btn-secondary btn-sm" data-report-reopen="${id}">Reopen</button>`);
          }
          return `<tr>
            <td style="white-space:nowrap">${escapeHtml(new Date(r.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}</td>
            <td>${placeGone ? '<span style="color:var(--muted)">Place deleted</span>' : `<strong>${escapeHtml(r.placeName)}</strong><br/><small style="color:var(--muted)">${escapeHtml(r.placeSlug || '')}${r.placeStatus && r.placeStatus !== 'ACTIVE' ? ` · ${escapeHtml(r.placeStatus)}` : ''}</small>`}</td>
            <td><span class="badge badge-report badge-report-${escapeHtml(r.type.toLowerCase())}">${escapeHtml(type.label)}</span></td>
            <td class="report-message">${r.message ? escapeHtml(r.message) : '<span style="color:var(--muted)">No message</span>'}</td>
            <td>${escapeHtml(r.reporterEmail || 'Deleted user')}</td>
            <td><span class="badge ${cls}">${label}</span>${closedInfo}</td>
            <td class="actions-cell">${actions.join('')}</td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="7" class="empty-state">${reportsQuery.status === 'OPEN' ? 'No open reports. Nice work.' : 'No reports found.'}</td></tr>`;
  renderPager('reports-pager', reportsMeta, (page) => {
    reportsQuery.page = page;
    loadReports();
  });
}

let reportsMeta = null;
let reportsLoadSeq = 0;
async function loadReports() {
  const seq = ++reportsLoadSeq;
  const params = new URLSearchParams({ page: reportsQuery.page, limit: reportsQuery.limit });
  if (reportsQuery.status) params.set('status', reportsQuery.status);
  if (reportsQuery.type) params.set('type', reportsQuery.type);
  loadReportCounts();
  try {
    const res = await api(`/admin/place-reports?${params}`);
    if (seq !== reportsLoadSeq) return;
    reportsCache = res.data;
    reportsMeta = res.meta;
    renderReports();
  } catch (err) {
    showToast(err.message, true);
  }
}

function openReportCloseModal(report, status) {
  reportClose.report = report;
  reportClose.status = status;
  const resolving = status === 'RESOLVED';
  $('report-close-title').textContent = resolving ? 'Resolve report' : 'Dismiss report';
  $('report-close-submit').textContent = resolving ? 'Resolve' : 'Dismiss';
  $('report-close-note').value = '';
  $('report-close-note').placeholder = resolving ? 'What was fixed' : 'Why nothing needed fixing';
  $('report-close-summary').innerHTML = `
    <strong>${escapeHtml(report.placeName || 'Deleted place')}</strong> · ${escapeHtml(REPORT_TYPES[report.type]?.label || report.type)}
    ${report.message ? `<p>${escapeHtml(report.message)}</p>` : ''}`;
  $('report-close-modal').classList.remove('hidden');
  $('report-close-note').focus();
}

async function setReportStatus(id, status, adminNote) {
  const body = { status };
  if (adminNote !== undefined) body.adminNote = adminNote;
  await api(`/admin/place-reports/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  const labels = { RESOLVED: 'Report resolved', DISMISSED: 'Report dismissed', OPEN: 'Report reopened' };
  showToast(labels[status]);
  loadReports();
}

$('reports-status-switch').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-report-status]');
  if (!btn) return;
  reportsQuery.status = btn.dataset.reportStatus;
  reportsQuery.page = 1;
  document.querySelectorAll('[data-report-status]').forEach((b) => b.classList.toggle('active', b === btn));
  loadReports();
});

$('reports-type-filter').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-report-type]');
  if (!btn) return;
  reportsQuery.type = btn.dataset.reportType;
  reportsQuery.page = 1;
  renderReportTypeFilter();
  loadReports();
});

$('reports-body').addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const ds = btn.dataset;
  const report = reportsCache.find((r) => r.id === (ds.reportOpen || ds.reportFix || ds.reportResolve || ds.reportDismiss || ds.reportReopen));
  if (!report) return;
  try {
    if (ds.reportOpen) openPlaceModal(report.placeId);
    if (ds.reportFix) openPlaceModal(report.placeId, { tab: REPORT_TYPES[report.type]?.tab || 'basic', report });
    if (ds.reportResolve) openReportCloseModal(report, 'RESOLVED');
    if (ds.reportDismiss) openReportCloseModal(report, 'DISMISSED');
    if (ds.reportReopen) await setReportStatus(report.id, 'OPEN');
  } catch (err) {
    showToast(err.message, true);
  }
});

$('close-report-close-modal').addEventListener('click', () => $('report-close-modal').classList.add('hidden'));
$('report-close-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { report, status } = reportClose;
  if (!report) return;
  const btn = $('report-close-submit');
  btn.disabled = true;
  try {
    await setReportStatus(report.id, status, $('report-close-note').value.trim() || undefined);
    $('report-close-modal').classList.add('hidden');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

document.addEventListener('click', (e) => {
  const card = e.target.closest('[data-goto-tab]');
  if (card) switchTab(card.dataset.gotoTab);
});

// ==================== APP FEEDBACK ====================
const FEEDBACK_TYPES = {
  SUGGESTION: 'Suggestion',
  PROBLEM: 'Problem',
  PRAISE: 'Praise',
  OTHER: 'Other',
};
const FEEDBACK_STATUS_BADGE = {
  NEW: ['badge-warning', 'New'],
  PLANNED: ['badge-info', 'Planned'],
  DONE: ['badge-success', 'Done'],
  DISMISSED: ['badge-secondary', 'Dismissed'],
};
const FEEDBACK_ACTION_LABELS = { PLANNED: 'Mark as planned', DONE: 'Mark as done', DISMISSED: 'Dismiss feedback' };
const feedbackQuery = { page: 1, limit: 30, status: 'NEW', type: '' };
let feedbackCache = [];
let feedbackMeta = null;
let feedbackSummary = null;
let feedbackLoadSeq = 0;
const feedbackNote = { item: null, status: '' };

async function loadFeedbackCounts() {
  try {
    const res = await api(`/admin/feedback/summary?status=${feedbackQuery.status || 'NEW'}`);
    feedbackSummary = res.data;
    const fresh = res.data.byStatus.NEW || 0;
    const badge = $('nav-feedback-count');
    badge.textContent = fresh;
    badge.classList.toggle('hidden', !fresh);
    const r = res.data.rating;
    $('feedback-rating-summary').textContent = r && r.count ? `Average rating ${r.average} of 5 from ${r.count} ${r.count === 1 ? 'rating' : 'ratings'}.` : '';
    renderFeedbackTypeFilter();
  } catch {
    /* counts are a nicety; the table still loads */
  }
}

function renderFeedbackTypeFilter() {
  const el = $('feedback-type-filter');
  if (!el || !feedbackSummary) return;
  const counts = feedbackQuery.status ? feedbackSummary.byType : null;
  const chip = (type, label) => {
    const active = feedbackQuery.type === type;
    const n = counts ? (type ? counts[type] ?? 0 : Object.values(counts).reduce((a, b) => a + b, 0)) : null;
    return `<button type="button" class="quality-chip ${active ? 'active' : ''}" data-feedback-type="${type}" aria-pressed="${active}">
      ${escapeHtml(label)}${n !== null ? ` <span class="quality-count">${n}</span>` : ''}</button>`;
  };
  el.innerHTML = chip('', 'All types') + Object.entries(FEEDBACK_TYPES).map(([t, label]) => chip(t, label)).join('');
}

function renderFeedback() {
  const rows = feedbackCache;
  $('feedback-body').innerHTML = rows.length
    ? rows
        .map((f) => {
          const id = escapeHtml(f.id);
          const [cls, label] = FEEDBACK_STATUS_BADGE[f.status] || ['badge-secondary', f.status];
          const meta = [f.screen, f.appVersion && `v${f.appVersion}`, f.device].filter(Boolean).map(escapeHtml).join(' · ');
          const handled = f.status !== 'NEW'
            ? `<small class="report-meta">${escapeHtml(f.handledByEmail || '')}${f.handledAt ? ` · ${escapeHtml(new Date(f.handledAt).toLocaleDateString())}` : ''}</small>${f.adminNote ? `<small class="workflow-note" title="Staff note">${escapeHtml(f.adminNote)}</small>` : ''}`
            : '';
          const actions = [];
          if (f.status !== 'PLANNED' && f.status !== 'DONE') actions.push(`<button class="btn btn-secondary btn-sm" data-feedback-set="PLANNED" data-id="${id}">Planned</button>`);
          if (f.status !== 'DONE') actions.push(`<button class="btn btn-primary btn-sm" data-feedback-set="DONE" data-id="${id}">Done</button>`);
          if (f.status === 'NEW') actions.push(`<button class="btn btn-secondary btn-sm" data-feedback-set="DISMISSED" data-id="${id}">Dismiss</button>`);
          if (f.status !== 'NEW') actions.push(`<button class="btn btn-secondary btn-sm" data-feedback-reopen="${id}">Reopen</button>`);
          return `<tr>
            <td style="white-space:nowrap">${escapeHtml(new Date(f.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}</td>
            <td><span class="badge badge-secondary">${escapeHtml(FEEDBACK_TYPES[f.type] || f.type)}</span></td>
            <td class="report-message">${escapeHtml(f.message)}${meta ? `<small class="report-meta">${meta}</small>` : ''}</td>
            <td>${f.rating ? `${'\u2605'.repeat(f.rating)}<span style="color:var(--muted)">${'\u2605'.repeat(5 - f.rating)}</span>` : '<span style="color:var(--muted)">-</span>'}</td>
            <td>${escapeHtml(f.userName || '')}<small class="report-meta">${escapeHtml(f.userEmail || 'Deleted user')}</small></td>
            <td><span class="badge ${cls}">${label}</span>${handled}</td>
            <td class="actions-cell">${actions.join('')}</td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="7" class="empty-state">${feedbackQuery.status === 'NEW' ? 'No new feedback.' : 'No feedback found.'}</td></tr>`;
  renderPager('feedback-pager', feedbackMeta, (page) => {
    feedbackQuery.page = page;
    loadFeedback();
  });
}

async function loadFeedback() {
  const seq = ++feedbackLoadSeq;
  const params = new URLSearchParams({ page: feedbackQuery.page, limit: feedbackQuery.limit });
  if (feedbackQuery.status) params.set('status', feedbackQuery.status);
  if (feedbackQuery.type) params.set('type', feedbackQuery.type);
  loadFeedbackCounts();
  try {
    const res = await api(`/admin/feedback?${params}`);
    if (seq !== feedbackLoadSeq) return;
    feedbackCache = res.data;
    feedbackMeta = res.meta;
    renderFeedback();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function setFeedbackStatus(id, status, adminNote) {
  const body = { status };
  if (adminNote !== undefined) body.adminNote = adminNote;
  await api(`/admin/feedback/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  const labels = { PLANNED: 'Marked as planned', DONE: 'Marked as done', DISMISSED: 'Feedback dismissed', NEW: 'Feedback reopened' };
  showToast(labels[status] || 'Feedback updated');
  loadFeedback();
}

$('feedback-status-switch').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-feedback-status]');
  if (!btn) return;
  feedbackQuery.status = btn.dataset.feedbackStatus;
  feedbackQuery.page = 1;
  document.querySelectorAll('[data-feedback-status]').forEach((b) => b.classList.toggle('active', b === btn));
  loadFeedback();
});

$('feedback-type-filter').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-feedback-type]');
  if (!btn) return;
  feedbackQuery.type = btn.dataset.feedbackType;
  feedbackQuery.page = 1;
  renderFeedbackTypeFilter();
  loadFeedback();
});

$('feedback-body').addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const ds = btn.dataset;
  const item = feedbackCache.find((f) => f.id === (ds.id || ds.feedbackReopen));
  if (!item) return;
  try {
    if (ds.feedbackReopen) return await setFeedbackStatus(item.id, 'NEW');
    feedbackNote.item = item;
    feedbackNote.status = ds.feedbackSet;
    $('feedback-note-title').textContent = FEEDBACK_ACTION_LABELS[ds.feedbackSet];
    $('feedback-note-text').value = item.adminNote || '';
    $('feedback-note-summary').innerHTML = `<strong>${escapeHtml(FEEDBACK_TYPES[item.type] || item.type)}</strong><p>${escapeHtml(item.message)}</p>`;
    $('feedback-note-modal').classList.remove('hidden');
    $('feedback-note-text').focus();
  } catch (err) {
    showToast(err.message, true);
  }
});

$('close-feedback-note-modal').addEventListener('click', () => $('feedback-note-modal').classList.add('hidden'));
$('feedback-note-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { item, status } = feedbackNote;
  if (!item) return;
  const btn = $('feedback-note-submit');
  btn.disabled = true;
  try {
    await setFeedbackStatus(item.id, status, $('feedback-note-text').value.trim());
    $('feedback-note-modal').classList.add('hidden');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

// ==================== DESTINATIONS: BROWSE LIKE THE APP ====================
// India > state > city > places, the same path a traveller takes in the app.
// The flat table stays one click away under "List".
const destBrowse = { view: 'browse', state: null, city: null, items: [], loading: false, seq: 0 };

function destThumb(url, label) {
  return url
    ? `<div class="bcard-img" style="background-image:url('${escapeHtml(url)}')"></div>`
    : `<div class="bcard-img bcard-img-empty">${escapeHtml((label || '?').slice(0, 1))}</div>`;
}

function renderCrumbs() {
  const parts = [`<button type="button" class="crumb" data-crumb="root">India</button>`];
  if (destBrowse.state) parts.push(`<button type="button" class="crumb" data-crumb="state">${escapeHtml(destBrowse.state.name)}</button>`);
  if (destBrowse.city) parts.push(`<span class="crumb crumb-current">${escapeHtml(destBrowse.city.name)}</span>`);
  $('dest-crumbs').innerHTML = destBrowse.view === 'browse' ? parts.join('<span class="crumb-sep">›</span>') : '';
}

async function loadBrowse() {
  const seq = ++destBrowse.seq;
  destBrowse.loading = true;
  renderBrowse();
  try {
    let items;
    if (destBrowse.city) {
      items = (await api(`/admin/places?destinationId=${encodeURIComponent(destBrowse.city.id)}&limit=100`)).data;
    } else if (destBrowse.state) {
      items = (await api(`/admin/destinations?parentId=${encodeURIComponent(destBrowse.state.id)}&limit=100`)).data;
      items.sort((a, b) => (a.stateRank ?? 999) - (b.stateRank ?? 999) || a.name.localeCompare(b.name));
    } else {
      const [states, cities] = await Promise.all([
        api('/admin/destinations?type=STATE&country=IN&limit=100'),
        api('/admin/destinations?type=CITY&limit=100'),
      ]);
      const stateIds = new Set(states.data.map((d) => d.id));
      items = {
        states: states.data.sort((a, b) => a.name.localeCompare(b.name)),
        // Cities not filed under one of our states, so they don't get lost.
        loose: cities.data.filter((c) => !c.parentDestinationId || !stateIds.has(c.parentDestinationId)),
      };
    }
    if (seq !== destBrowse.seq) return;
    destBrowse.items = items;
  } catch (err) {
    showToast(err.message, true);
    destBrowse.items = [];
  } finally {
    if (seq === destBrowse.seq) {
      destBrowse.loading = false;
      renderBrowse();
    }
  }
}

function destCard(d, sub) {
  return `
    <div class="bcard" data-open-dest="${escapeHtml(d.id)}" tabindex="0" role="button">
      ${destThumb(d.imageUrl || (d.images || [])[0], d.name)}
      <div class="bcard-body">
        <div class="bcard-title">${escapeHtml(d.name)}${d.status !== 'ACTIVE' ? ' <span class="badge badge-warning">Inactive</span>' : ''}</div>
        <div class="bcard-sub">${escapeHtml(sub)}</div>
      </div>
    </div>`;
}

function placeCard(p) {
  return `
    <div class="bcard">
      ${destThumb((p.images || [])[0], p.name)}
      <div class="bcard-body">
        <div class="bcard-title">${escapeHtml(p.name)}</div>
        <div class="bcard-sub">${escapeHtml((p.category || '').toLowerCase().replace(/_/g, ' '))}${p.rating ? ` · ★ ${escapeHtml(String(p.rating))}` : ''}</div>
        <div class="bcard-badges">${publishStateBadge(p.publishState)}</div>
        <div class="bcard-actions">
          <button class="btn btn-secondary btn-sm" data-edit-place="${escapeHtml(p.id)}">Edit</button>
          ${placeWorkflowButtons(p)}
        </div>
      </div>
    </div>`;
}

function browseHeader(title, desc, buttons) {
  return `<div class="browse-head"><div><h3>${escapeHtml(title)}</h3><p class="page-desc">${escapeHtml(desc)}</p></div><div class="toolbar">${buttons}</div></div>`;
}

function renderBrowse() {
  renderCrumbs();
  const el = $('dest-browse');
  if (!el) return;
  if (destBrowse.loading) {
    el.innerHTML = '<div class="empty-state">Loading…</div>';
    return;
  }
  const q = ($('filter-destinations')?.value || '').trim().toLowerCase();
  const match = (x) => !q || x.name.toLowerCase().includes(q);
  const grid = (cards, empty) => (cards.length ? `<div class="bgrid">${cards.join('')}</div>` : `<div class="empty-state">${empty}</div>`);

  if (destBrowse.city) {
    const c = destBrowse.city;
    const places = destBrowse.items.filter(match);
    el.innerHTML =
      browseHeader(c.name, `${destBrowse.items.length} places${destBrowse.items.length >= 100 ? ' (first 100; use Places for all)' : ''}`,
        `<button class="btn btn-secondary btn-sm" data-edit-dest="${escapeHtml(c.id)}">Edit city</button>
         <button class="btn btn-primary btn-sm" data-add-places="${escapeHtml(c.id)}">Add places</button>`) +
      grid(places.map(placeCard), 'No places yet. Press Add places to pick some.');
    return;
  }
  if (destBrowse.state) {
    const s = destBrowse.state;
    const cities = destBrowse.items.filter(match);
    el.innerHTML =
      browseHeader(s.name, `${destBrowse.items.length} cities, in the order the app suggests them`,
        `<button class="btn btn-secondary btn-sm" data-edit-dest="${escapeHtml(s.id)}">Edit state</button>
         <button class="btn btn-primary btn-sm" data-find-cities="${escapeHtml(s.id)}" title="Finds the towns travellers visit in this state (free map and Wikipedia data) and adds them">Find cities</button>`) +
      grid(cities.map((d) => destCard(d, d.autoFill?.added ? `${d.autoFill.added} places` : d.type)), 'No cities yet. Press Find cities.');
    return;
  }
  const { states = [], loose = [] } = destBrowse.items || {};
  el.innerHTML =
    browseHeader('States', `${states.length} states`, '') +
    grid(states.filter(match).map((d) => destCard(d, 'State')), 'No states yet. Add one with + Add Destination (type State).') +
    (loose.length
      ? browseHeader('Cities without a state', 'Edit one and pick its state so it shows up under it', '') +
        grid(loose.filter(match).map((d) => destCard(d, d.countryCode)), 'None match.')
      : '');
}

function openBrowseDest(id) {
  if (destBrowse.state) {
    destBrowse.city = destBrowse.items.find((d) => d.id === id) || null;
  } else {
    const { states = [], loose = [] } = destBrowse.items || {};
    const s = states.find((d) => d.id === id);
    if (s) destBrowse.state = s;
    else destBrowse.city = loose.find((d) => d.id === id) || null;
  }
  $('filter-destinations').value = '';
  loadBrowse();
}

/** A destination shown in the browse view (the list's cache holds only the first 100). */
function browseDestById(id) {
  const { states = [], loose = [] } = Array.isArray(destBrowse.items) ? {} : destBrowse.items || {};
  const pool = [destBrowse.state, destBrowse.city, ...states, ...loose, ...(Array.isArray(destBrowse.items) ? destBrowse.items : [])];
  return pool.find((d) => d && d.id === id) || null;
}

function setDestView(view) {
  destBrowse.view = view;
  document.querySelectorAll('[data-dest-view]').forEach((b) => b.classList.toggle('active', b.dataset.destView === view));
  $('dest-browse').classList.toggle('hidden', view !== 'browse');
  $('dest-list').classList.toggle('hidden', view !== 'list');
  $('filter-destinations-source').classList.toggle('hidden', view !== 'list');
  renderCrumbs();
  if (view === 'browse') loadBrowse();
}

/** Called after a place or destination changes, so the open browse level shows it. */
function refreshBrowse() {
  if (destBrowse.view === 'browse' && !$('tab-destinations').classList.contains('hidden')) loadBrowse();
}

async function findCities(stateId, btn) {
  btn.disabled = true;
  btn.textContent = 'Finding cities…';
  try {
    // The first call looks the towns up and adds them; a few more calls finish a big state.
    for (let i = 0; i < 5; i++) {
      const res = await api(`/destinations/${stateId}/cities`, { method: 'POST' });
      if (res.data?.done !== false) break;
    }
    showToast('Cities updated');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    loadBrowse();
  }
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-dest-view],[data-crumb],[data-open-dest],[data-find-cities]');
  if (!t) return;
  if (t.dataset.destView) setDestView(t.dataset.destView);
  if (t.dataset.crumb === 'root') {
    destBrowse.state = null;
    destBrowse.city = null;
    loadBrowse();
  }
  if (t.dataset.crumb === 'state') {
    destBrowse.city = null;
    loadBrowse();
  }
  if (t.dataset.openDest) openBrowseDest(t.dataset.openDest);
  if (t.dataset.findCities) findCities(t.dataset.findCities, t);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.dataset?.openDest) openBrowseDest(e.target.dataset.openDest);
});
$('filter-destinations')?.addEventListener('input', () => {
  if (destBrowse.view === 'browse') renderBrowse();
});
