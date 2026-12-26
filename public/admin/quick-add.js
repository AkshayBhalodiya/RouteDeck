/**
 * Quick add places: pick a destination, tick suggested places around it, add them all.
 * Each place is saved as a draft, filled from Geoapify + Wikipedia (no photos).
 * Depends on admin.js globals: $, api, escapeHtml, showToast, destinationsCache, loadPlaces,
 * and place-editor.js: openPlaceModal.
 */

const QA_GROUPS = [
  ['sights', 'Sights & museums'],
  ['temples', 'Temples & worship'],
  ['nature', 'Lakes, parks & nature'],
  ['food', 'Food & cafes'],
  ['shopping', 'Markets & shopping'],
  ['activities', 'Activities'],
];
const QA_BATCH = 5;

/** { destId, group, step: idle|loading|list|adding|done|error, results, picked:Set, error, progress, outcome } */
const qa = { destId: '', group: 'sights', step: 'idle', results: [], picked: new Set(), error: '', progress: 0, outcome: [] };

const qaLabel = (v) => String(v || 'Tourist attraction').toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const qaKm = (m) => (typeof m === 'number' ? (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`) : '');

async function openQuickAdd(destId = '') {
  try {
    if (destinationsCache.length === 0) destinationsCache = (await api('/admin/destinations?limit=100')).data;
  } catch (err) {
    showToast(err.message, true);
    return;
  }
  Object.assign(qa, { destId: destId || qa.destId || '', step: 'idle', results: [], picked: new Set(), error: '', outcome: [] });
  if (!destinationsCache.some((d) => d.id === qa.destId)) qa.destId = destinationsCache[0]?.id || '';
  $('quick-add-modal').classList.remove('hidden');
  qaRender();
  if (qa.destId) qaLoad();
}

function qaClose() {
  if (qa.step === 'adding') return;
  $('quick-add-modal').classList.add('hidden');
  if (qa.outcome.some((r) => r.status === 'added') && typeof loadPlaces === 'function' && !$('tab-places')?.classList.contains('hidden')) {
    loadPlaces();
    if (typeof refreshBrowse === 'function') refreshBrowse();
  }
}

async function qaLoad() {
  qa.step = 'loading';
  qa.results = [];
  qa.picked = new Set();
  qa.outcome = [];
  qaRender();
  try {
    const res = await api(`/admin/destinations/${encodeURIComponent(qa.destId)}/place-suggestions?group=${qa.group}`);
    qa.results = res.data.results;
    qa.step = 'list';
  } catch (err) {
    qa.step = 'error';
    qa.error = err.message;
  }
  qaRender();
}

async function qaAdd() {
  const ids = [...qa.picked];
  if (!ids.length) return;
  qa.step = 'adding';
  qa.progress = 0;
  qa.outcome = [];
  qaRender();
  for (let i = 0; i < ids.length; i += QA_BATCH) {
    const part = ids.slice(i, i + QA_BATCH);
    try {
      const res = await api(`/admin/destinations/${encodeURIComponent(qa.destId)}/places/quick-add`, {
        method: 'POST',
        body: JSON.stringify({ placeIds: part }),
      });
      qa.outcome.push(...res.data.results);
    } catch (err) {
      const byId = new Map(qa.results.map((r) => [r.placeId, r.name]));
      part.forEach((placeId) => qa.outcome.push({ placeId, status: 'failed', name: byId.get(placeId), reason: err.message }));
      if (/limit is used up|refused the key|not set up/i.test(err.message)) {
        ids.slice(i + QA_BATCH).forEach((placeId) =>
          qa.outcome.push({ placeId, status: 'failed', name: byId.get(placeId), reason: 'Not tried: ' + err.message }),
        );
        break;
      }
    }
    qa.progress = Math.min(ids.length, i + QA_BATCH);
    qaRender();
  }
  // Mark the new ones as added in the list, so a second pass does not offer them again.
  const done = new Map(qa.outcome.filter((r) => r.status !== 'failed').map((r) => [r.placeId, r.id || r.existingId]));
  qa.results.forEach((r) => {
    if (done.has(r.placeId)) Object.assign(r, { alreadyAdded: true, existingId: done.get(r.placeId) || r.existingId });
  });
  qa.picked = new Set();
  qa.step = 'done';
  const added = qa.outcome.filter((r) => r.status === 'added').length;
  showToast(`Added ${added} place${added === 1 ? '' : 's'} as drafts`, added === 0);
  qaRender();
}

function qaRender() {
  const dest = destinationsCache.find((d) => d.id === qa.destId);
  $('qa-title').textContent = dest ? `Add places to ${dest.name}` : 'Add places';
  const busy = qa.step === 'loading' || qa.step === 'adding';
  const head = `
    <p class="field-hint qa-intro">Tick the places you want and press Add. Each one is saved as a draft with its name, map pin, category,
      address and, where the map data has them, hours, contact and a Wikipedia description. Add your photos and check the details, then publish.</p>
    <div class="qa-controls">
      <label class="qa-dest">Destination
        <select id="qa-dest" ${busy ? 'disabled' : ''}>
          ${destinationsCache.map((d) => `<option value="${escapeHtml(d.id)}" ${d.id === qa.destId ? 'selected' : ''}>${escapeHtml(d.name)}</option>`).join('')}
        </select>
      </label>
      <div class="qa-groups" role="tablist" aria-label="Kind of place">
        ${QA_GROUPS.map(([k, label]) => `<button type="button" class="qa-chip ${k === qa.group ? 'active' : ''}" data-qa-group="${k}" ${busy ? 'disabled' : ''} role="tab" aria-selected="${k === qa.group}">${escapeHtml(label)}</button>`).join('')}
      </div>
    </div>`;
  $('qa-body').innerHTML = head + qaBody() + qaFooter();
}

function qaBody() {
  if (!destinationsCache.length) return '<p class="empty-state">Add a destination first.</p>';
  if (qa.step === 'loading') return '<p class="qa-status">Looking for places around the destination…</p>';
  if (qa.step === 'error') return `<p class="pe-fetch-error">${escapeHtml(qa.error)}</p>`;
  if (qa.step === 'idle') return '';
  const outcome = qa.outcome.length ? qaOutcome() : '';
  if (qa.step === 'adding') {
    return `${outcome}<p class="qa-status">Adding places… ${qa.progress} of ${qa.picked.size} done. Keep this window open.</p>`;
  }
  if (!qa.results.length) {
    return `${outcome}<p class="empty-state">No places of this kind were found on the map near this destination. Try another kind, or add the place with + Add Place.</p>`;
  }
  const open = qa.results.filter((r) => !r.alreadyAdded);
  const known = open.filter((r) => r.wellKnown).length;
  const rows = qa.results
    .map((r) => {
      const id = escapeHtml(r.placeId);
      return `<label class="qa-row ${r.alreadyAdded ? 'qa-row-done' : ''}">
        <input type="checkbox" data-qa-pick="${id}" ${qa.picked.has(r.placeId) ? 'checked' : ''} ${r.alreadyAdded ? 'disabled' : ''} />
        <span class="qa-name"><strong>${escapeHtml(r.name)}</strong>
          ${r.wellKnown ? '<span class="badge badge-info">Well known</span>' : ''}
          ${r.alreadyAdded ? `<span class="badge badge-success">Already added</span>${r.existingId ? ` <a href="#" data-qa-open="${escapeHtml(r.existingId)}">Open</a>` : ''}` : ''}
          <small>${escapeHtml(qaLabel(r.category))}${r.address ? ` · ${escapeHtml(r.address)}` : ''}</small>
        </span>
        <span class="qa-dist">${escapeHtml(qaKm(r.distanceM))}</span>
      </label>`;
    })
    .join('');
  return `${outcome}
    <div class="qa-list-head">
      <span>${qa.results.length} found · ${open.length} not added yet</span>
      <span class="qa-list-actions">
        ${known ? `<button type="button" class="btn btn-secondary btn-sm" data-qa-select="known">Tick well known (${known})</button>` : ''}
        <button type="button" class="btn btn-secondary btn-sm" data-qa-select="all">Tick all</button>
        <button type="button" class="btn btn-secondary btn-sm" data-qa-select="none">Clear</button>
      </span>
    </div>
    <div class="qa-list">${rows}</div>`;
}

function qaOutcome() {
  const added = qa.outcome.filter((r) => r.status === 'added');
  const skipped = qa.outcome.filter((r) => r.status === 'skipped');
  const failed = qa.outcome.filter((r) => r.status === 'failed');
  const line = (r) => {
    if (r.status === 'added') {
      const extra = r.filled?.length ? ` <small>with ${escapeHtml(r.filled.join(', '))}</small>` : '';
      return `<li>✓ <a href="#" data-qa-open="${escapeHtml(r.id)}">${escapeHtml(r.name)}</a>${extra}</li>`;
    }
    if (r.status === 'skipped') return `<li class="qa-skip">– ${escapeHtml(r.name)}: ${escapeHtml(r.reason)}</li>`;
    return `<li class="qa-fail">✗ ${escapeHtml(r.name || r.placeId)}: ${escapeHtml(r.reason)}</li>`;
  };
  return `<div class="qa-outcome">
    <strong>Added ${added.length} as drafts${skipped.length ? `, skipped ${skipped.length}` : ''}${failed.length ? `, ${failed.length} failed` : ''}.</strong>
    <ul>${[...added, ...skipped, ...failed].map(line).join('')}</ul>
    ${added.length ? '<p class="field-hint">Open each one to add photos, entry fees and tips, then publish it. Wikipedia descriptions are CC BY-SA: rewrite them or keep the credit.</p>' : ''}
  </div>`;
}

function qaFooter() {
  const n = qa.picked.size;
  const canAdd = qa.step === 'list' || qa.step === 'done';
  return `<div class="qa-footer">
    <span class="pe-fetch-credit">Map data: <a href="https://www.geoapify.com/" target="_blank" rel="noopener">Powered by Geoapify</a> ·
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a></span>
    <button type="button" class="btn btn-primary" id="qa-add-btn" ${canAdd && n ? '' : 'disabled'}>${qa.step === 'adding' ? 'Adding…' : `Add ${n || ''} place${n === 1 ? '' : 's'}`.replace('  ', ' ')}</button>
  </div>`;
}

// ==================== EVENTS ====================

$('qa-open-btn').addEventListener('click', () => openQuickAdd());
$('qa-close').addEventListener('click', qaClose);

$('qa-body').addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'qa-dest') {
    qa.destId = t.value;
    qaLoad();
    return;
  }
  if (t.dataset.qaPick) {
    if (t.checked) qa.picked.add(t.dataset.qaPick);
    else qa.picked.delete(t.dataset.qaPick);
    if (qa.step === 'done') qa.step = 'list';
    const btn = $('qa-add-btn');
    const n = qa.picked.size;
    btn.disabled = !n;
    btn.textContent = n ? `Add ${n} place${n === 1 ? '' : 's'}` : 'Add places';
  }
});

$('qa-body').addEventListener('click', (e) => {
  const t = e.target.closest('[data-qa-group],[data-qa-select],[data-qa-open],#qa-add-btn');
  if (!t) return;
  if (t.dataset.qaGroup) {
    qa.group = t.dataset.qaGroup;
    qaLoad();
  } else if (t.dataset.qaSelect) {
    const open = qa.results.filter((r) => !r.alreadyAdded);
    if (t.dataset.qaSelect === 'none') qa.picked = new Set();
    else open.filter((r) => t.dataset.qaSelect === 'all' || r.wellKnown).forEach((r) => qa.picked.add(r.placeId));
    if (qa.step === 'done') qa.step = 'list';
    qaRender();
  } else if (t.dataset.qaOpen) {
    e.preventDefault();
    openPlaceModal(t.dataset.qaOpen);
  } else if (t.id === 'qa-add-btn') {
    qaAdd();
  }
});
