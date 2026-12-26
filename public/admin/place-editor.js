/* Place editor (Part C1): one form split into tabs.
 * Depends on admin.js globals: $, api, escapeHtml, showToast, slugify, destinationsCache,
 * accessToken, isAdmin, loadPlaces, API_BASE.
 */

const PE_SECTIONS = [
  ['basic', 'Basic'],
  ['location', 'Location'],
  ['media', 'Media'],
  ['hours', 'Opening hours'],
  ['fee', 'Entry fee'],
  ['visit', 'Visit info'],
  ['tags', 'Tags & facilities'],
  ['tips', 'Tips & rules'],
  ['contact', 'Contact & links'],
  ['preview', 'Preview'],
];

/** Which tab shows a server error for a given field path. */
const PE_FIELD_TAB = {
  destinationId: 'basic', name: 'basic', slug: 'basic', category: 'basic', description: 'basic',
  shortDescription: 'basic', status: 'basic', statusNote: 'basic', rating: 'basic', reviewCount: 'basic',
  address: 'location', latitude: 'location', longitude: 'location',
  media: 'media', images: 'media',
  openingHours: 'hours',
  entryFee: 'fee',
  visitDuration: 'visit', bestTimeToVisit: 'visit',
  tags: 'tags', facilities: 'tags',
  tips: 'tips', rules: 'tips',
  contactInfo: 'contact', website: 'contact', bookingUrl: 'contact',
};

const PE_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

function peMonthsRow(label, months) {
  if (!months.length) return '';
  const text = [...months].sort((a, b) => a - b).map((m) => peEnumLabel('months', m).slice(0, 3)).join(', ');
  return `<div class="ap-kv"><span>${escapeHtml(label)}</span><span>${escapeHtml(text)}</span></div>`;
}

function peCrowdPreview(v) {
  const busy = peParseRanges(v.busyHours).ranges;
  const quiet = peParseRanges(v.quietHours).ranges;
  const row = (label, text) => (text ? `<div class="ap-kv"><span>${label}</span><span>${escapeHtml(text)}</span></div>` : '');
  return [
    row('Quiet', quiet.map((r) => `${r.from}–${r.to}`).join(', ')),
    row('Busy', busy.map((r) => `${r.from}–${r.to}`).join(', ')),
    row('Busiest days', PE_DAYS.filter((d) => v.busyDays.includes(d)).map((d) => peEnumLabel('days', d).slice(0, 3)).join(', ')),
    v.crowdNote ? `<div class="ap-note">${escapeHtml(v.crowdNote)}</div>` : '',
  ].join('');
}

/** [{from,to}] -> "10:00-13:00, 16:00-18:00". */
function peRangesToText(ranges) {
  return (ranges || []).map((r) => `${r.from}-${r.to}`).join(', ');
}

/** "10:00-13:00, 9:30 - 10:00" -> { ranges: [{from,to}], bad: [pieces that don't parse] }. */
function peParseRanges(text) {
  const ranges = [];
  const bad = [];
  const pad = (t) => (t.length === 4 ? `0${t}` : t);
  String(text || '')
    .split(/[,;|]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .forEach((piece) => {
      const m = piece.match(/^(\d{1,2}:\d{2})\s*[-–to]+\s*(\d{1,2}:\d{2})$/);
      const from = m && pad(m[1]);
      const to = m && pad(m[2]);
      const ok = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
      if (m && ok(from) && ok(to) && from < to) ranges.push({ from, to });
      else bad.push(piece);
    });
  return { ranges, bad };
}
const PE_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const PE_MIN_W = 600;
const PE_MIN_H = 400;
const PE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const PE_PHONE = /^\+(?=(?:[\s().-]*\d){8,15}[\s().-]*$)[\d\s().-]+$/;
const PE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const pe = {
  id: '',
  place: null,
  form: null,
  enums: null,
  master: { CATEGORY: [], TAG: [], FACILITY: [] },
  tab: 'basic',
  map: null,
  marker: null,
  dirty: false,
  saving: false,
  errors: [],
  uploads: 0,
  /** "Fetch details": { step: idle|searching|results|loading|review|done, results, details, picks, error } */
  fetch: { step: 'idle' },
};

// ==================== HELPERS ====================

const peIsHttps = (v) => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !!u.hostname && u.hostname.includes('.');
  } catch {
    return false;
  }
};

function peGet(path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), pe.form);
}

function peSet(path, value) {
  const keys = path.split('.');
  let o = pe.form;
  keys.slice(0, -1).forEach((k) => {
    if (o[k] == null) o[k] = {};
    o = o[k];
  });
  o[keys[keys.length - 1]] = value;
  pe.dirty = true;
}

const peDest = () => destinationsCache.find((d) => d.id === pe.form.basic.destinationId);
const peEnumLabel = (list, value) => (pe.enums?.[list] || []).find((o) => o.value === value)?.label || value;
const peMasterLabel = (kind, value) => pe.master[kind].find((m) => m.value === value)?.label || value;
const peIsEmoji = (icon) => icon && !/^[\x00-\x7F]+$/.test(icon);

function peEmptyDay() {
  return { closed: false, periods: [] };
}

// ==================== LOAD / STATE ====================

function peFormFromPlace(p) {
  const contact = p?.contactInfo && typeof p.contactInfo === 'object' ? p.contactInfo : {};
  const weekly = {};
  PE_DAYS.forEach((d) => (weekly[d] = peEmptyDay()));
  (p?.openingHours?.weekly || []).forEach((w) => {
    weekly[w.day] = { closed: !!w.closed, periods: (w.periods || []).map((x) => ({ ...x })) };
  });
  const fee = p?.entryFee;
  return {
    basic: {
      destinationId: p?.destinationId || destinationsCache[0]?.id || '',
      name: p?.name || '',
      slug: p?.slug || '',
      category: p?.category || '',
      shortDescription: p?.shortDescription || '',
      description: p?.description || '',
      status: p?.status || 'ACTIVE',
      statusNote: p?.statusNote || '',
      rating: p?.rating ?? '',
    },
    location: {
      address: p?.address || '',
      latitude: p?.latitude ?? null,
      longitude: p?.longitude ?? null,
    },
    media: (p?.media || []).map((m) => ({
      url: m.url,
      caption: m.caption || '',
      credit: m.credit || '',
      isCover: !!m.isCover,
      source: m.source || '',
      sourceUrl: m.sourceUrl || '',
      licenseUrl: m.licenseUrl || '',
    })),
    hours: {
      timezone: p?.openingHours?.timezone || '',
      weekly,
      specialDays: (p?.openingHours?.specialDays || []).map((d) => ({
        date: d.date,
        closed: !!d.closed,
        periods: (d.periods || []).map((x) => ({ ...x })),
        note: d.note || '',
      })),
      note: p?.openingHours?.note || '',
    },
    fee: {
      mode: !fee ? 'unknown' : fee.isFree ? 'free' : 'paid',
      prices: (fee?.prices || []).map((x) => ({ ...x })),
      note: fee?.note || '',
    },
    visit: {
      minMinutes: p?.visitDuration?.minMinutes ?? '',
      maxMinutes: p?.visitDuration?.maxMinutes ?? '',
      timeOfDay: [...(p?.bestTimeToVisit?.timeOfDay || [])],
      months: [...(p?.bestTimeToVisit?.months || [])],
      note: p?.bestTimeToVisit?.note || '',
      peakMonths: [...(p?.bestTimeToVisit?.peakMonths || [])],
      avoidMonths: [...(p?.bestTimeToVisit?.avoidMonths || [])],
      avoidReason: p?.bestTimeToVisit?.avoidReason || '',
      busyDays: [...(p?.bestTimeToVisit?.busyDays || [])],
      busyHours: peRangesToText(p?.bestTimeToVisit?.busyHours),
      quietHours: peRangesToText(p?.bestTimeToVisit?.quietHours),
      crowdNote: p?.bestTimeToVisit?.crowdNote || '',
    },
    tags: [...(p?.tags || [])],
    facilities: [...(p?.facilities || [])],
    tips: [...(p?.tips || [])],
    rules: [...(p?.rules || [])],
    contact: {
      phone: contact.phone || '',
      email: contact.email || '',
      website: contact.website || '',
      bookingUrl: p?.bookingUrl || '',
    },
    /** Where "Fetch details" got the data from (saved as provider / providerPlaceId). */
    source: p?.provider ? { provider: p.provider, providerPlaceId: p.providerPlaceId || null } : null,
  };
}

async function peLoadLists() {
  const jobs = [];
  if (!pe.enums) jobs.push(api('/meta/place-enums').then((r) => (pe.enums = r.data)));
  jobs.push(
    api('/admin/master-data').then((r) => {
      pe.master = { CATEGORY: [], TAG: [], FACILITY: [] };
      r.data.forEach((m) => pe.master[m.kind].push(m));
    }),
  );
  if (destinationsCache.length === 0) {
    jobs.push(api('/admin/destinations?limit=100').then((r) => (destinationsCache = r.data)));
  }
  await Promise.all(jobs);
}

/** Opens the editor: openPlaceModal() for a new place, openPlaceModal(id) to edit. */
/**
 * Opens the editor. opts.tab picks the first tab; opts.report (from the user reports queue)
 * shows the report above the form and offers to resolve it after saving.
 */
async function openPlaceModal(placeOrId = null, opts = {}) {
  const id = typeof placeOrId === 'string' ? placeOrId : placeOrId?.id || '';
  try {
    await peLoadLists();
    pe.place = id ? (await api(`/admin/places/${id}`)).data : null;
  } catch (err) {
    showToast(err.message, true);
    return;
  }
  pe.id = id;
  pe.form = peFormFromPlace(pe.place);
  if (!pe.form.basic.category) {
    pe.form.basic.category = pe.master.CATEGORY.find((c) => c.active)?.value || '';
  }
  pe.dirty = false;
  pe.errors = [];
  pe.tab = PE_SECTIONS.some(([k]) => k === opts.tab) ? opts.tab : 'basic';
  pe.report = opts.report && pe.place ? opts.report : null;
  pe.fetch = { step: 'idle' };
  peRenderShell();
  $('place-modal').classList.remove('hidden');
}

// ==================== SHELL ====================

function peRenderShell() {
  const p = pe.place;
  $('place-modal-title').textContent = p ? `Edit: ${p.name}` : 'Add Place';
  const state = p?.publishState || 'DRAFT';
  $('pe-subtitle').innerHTML = p
    ? `${publishStateBadge(state)} <span>${escapeHtml(p.slug)}</span>${p.lastVerifiedAt ? ` · verified ${escapeHtml(new Date(p.lastVerifiedAt).toLocaleDateString())}` : ''}`
    : 'New places start as a draft. The app only shows published places.';
  const note = $('pe-review-note');
  note.classList.toggle('hidden', !p?.reviewNote);
  note.textContent = p?.reviewNote ? `Note from the reviewer: ${p.reviewNote}` : '';
  const rep = $('pe-report-note');
  rep.classList.toggle('hidden', !pe.report);
  rep.innerHTML = pe.report
    ? `<strong>User report: ${escapeHtml(REPORT_TYPES[pe.report.type]?.label || pe.report.type)}</strong>${pe.report.message ? ` · ${escapeHtml(pe.report.message)}` : ''}
       <span class="pe-report-meta">${escapeHtml(new Date(pe.report.createdAt).toLocaleDateString())}. After you save, you can resolve the report.</span>`
    : '';

  $('pe-verify').classList.toggle('hidden', !p);
  $('pe-save-submit').classList.toggle('hidden', state !== 'DRAFT');
  $('pe-save-publish').classList.toggle('hidden', !isAdmin() || state === 'PUBLISHED');
  $('pe-save').textContent = p ? 'Save' : 'Save as draft';

  $('pe-panels').innerHTML = PE_SECTIONS.map(
    ([key]) => `<section class="pe-panel ${key === pe.tab ? '' : 'hidden'}" id="pe-panel-${key}" role="tabpanel" aria-labelledby="pe-tab-${key}"></section>`,
  ).join('');
  pe.map = null;
  pe.marker = null;
  PE_SECTIONS.forEach(([key]) => peRenderPanel(key));
  peBuildTabs();
  peRenderTabs();
  peRenderErrors();
}

function peSectionFilled(key) {
  const f = pe.form;
  switch (key) {
    case 'basic':
      return !!(f.basic.shortDescription.trim() && f.basic.description.trim());
    case 'location':
      return !!(f.location.address.trim() && f.location.latitude != null);
    case 'media':
      return f.media.length > 0;
    case 'hours':
      return PE_DAYS.some((d) => f.hours.weekly[d].closed || f.hours.weekly[d].periods.length);
    case 'fee':
      return f.fee.mode !== 'unknown';
    case 'visit':
      return f.visit.minMinutes !== '' || f.visit.maxMinutes !== '' || f.visit.timeOfDay.length > 0 || f.visit.months.length > 0;
    case 'tags':
      return f.tags.length > 0 || f.facilities.length > 0;
    case 'tips':
      return f.tips.some((t) => t.trim()) || f.rules.some((t) => t.trim());
    case 'contact':
      return !!(f.contact.phone || f.contact.email || f.contact.website || f.contact.bookingUrl);
    default:
      return false;
  }
}

/** Builds the tab buttons once per open; peRenderTabs only updates them, so a click is never lost to a re-render. */
function peBuildTabs() {
  $('pe-tabs').innerHTML = PE_SECTIONS.map(
    ([key, label], i) => `<button type="button" role="tab" id="pe-tab-${key}" class="pe-tab" data-pe-tab="${key}">
      <span class="pe-tab-num">${i + 1}</span><span class="pe-tab-label">${label}</span><span class="pe-dot"></span></button>`,
  ).join('');
}

function peRenderTabs() {
  const errorTabs = new Set(pe.errors.map((e) => e.tab));
  const dataTabs = PE_SECTIONS.filter(([k]) => k !== 'preview');
  const filled = dataTabs.filter(([k]) => peSectionFilled(k)).length;
  $('pe-completeness').textContent = `${filled}/${dataTabs.length} sections filled`;
  PE_SECTIONS.forEach(([key]) => {
    const btn = $(`pe-tab-${key}`);
    if (!btn) return;
    btn.classList.toggle('active', key === pe.tab);
    btn.setAttribute('aria-selected', String(key === pe.tab));
    const dot = btn.querySelector('.pe-dot');
    const state = errorTabs.has(key) ? 'error' : key !== 'preview' && peSectionFilled(key) ? 'ok' : '';
    dot.className = `pe-dot${state ? ` pe-dot-${state}` : ''}`;
    dot.textContent = state === 'error' ? '!' : state === 'ok' ? '✓' : '';
    dot.title = state === 'error' ? 'Has errors' : state === 'ok' ? 'Filled' : '';
  });
}

function peShowTab(key) {
  pe.tab = key;
  document.querySelectorAll('.pe-panel').forEach((el) => el.classList.toggle('hidden', el.id !== `pe-panel-${key}`));
  if (key === 'preview') peRenderPanel('preview');
  if (key === 'location') peInitMap();
  peRenderTabs();
}

function peRenderPanel(key) {
  const el = $(`pe-panel-${key}`);
  if (!el) return;
  if (key === 'location' && pe.map) return; // keep the live map
  el.innerHTML = PE_RENDERERS[key]();
  if (key === 'location' && pe.tab === 'location') peInitMap();
}

// ==================== PANELS ====================

const field = (label, inner, hint = '', extra = '') =>
  `<div class="form-group ${extra}"><label>${label}</label>${inner}${hint ? `<small class="field-hint">${hint}</small>` : ''}</div>`;

const PE_RENDERERS = {
  basic() {
    const b = pe.form.basic;
    const cats = pe.master.CATEGORY.filter((c) => c.active || c.value === b.category);
    const statuses = [...(pe.enums?.statuses || [])];
    if (isAdmin() || b.status === 'INACTIVE') statuses.push({ value: 'INACTIVE', label: 'Hidden (inactive)' });
    return `
      <h4 class="pe-h">Basic</h4>
      <div class="form-row">
        ${field('Name', `<input data-bind="basic.name" value="${escapeHtml(b.name)}" maxlength="200" required />`)}
        ${field('Slug', `<input data-bind="basic.slug" value="${escapeHtml(b.slug)}" maxlength="200" required />`, pe.id ? 'Changing the slug changes import/export matching.' : 'Filled from the name.')}
      </div>
      <div class="pe-fetch" id="pe-fetch-box">${peFetchHtml()}</div>
      <div class="form-row">
        ${field('Category', `<select data-bind="basic.category">${cats.map((c) => `<option value="${escapeHtml(c.value)}" ${c.value === b.category ? 'selected' : ''}>${peIsEmoji(c.icon) ? `${escapeHtml(c.icon)} ` : ''}${escapeHtml(c.label)}${c.active ? '' : ' (turned off)'}</option>`).join('')}</select>`)}
        ${field('Destination', `<select data-bind="basic.destinationId">${destinationsCache.map((d) => `<option value="${escapeHtml(d.id)}" ${d.id === b.destinationId ? 'selected' : ''}>${escapeHtml(d.name)} (${escapeHtml(d.countryCode)})</option>`).join('')}</select>`)}
      </div>
      ${field(`Short description <span class="pe-count" data-count-for="basic.shortDescription">${b.shortDescription.length}/200</span>`, `<input data-bind="basic.shortDescription" value="${escapeHtml(b.shortDescription)}" maxlength="200" placeholder="One line shown in lists, e.g. 17th-century fort with a lighthouse" />`)}
      ${field('Long description', `<textarea data-bind="basic.description" rows="6" placeholder="What makes this place worth a visit?">${escapeHtml(b.description)}</textarea>`)}
      <div class="form-row">
        ${field('Status', `<select data-bind="basic.status" data-rerender="basic">${statuses.map((s) => `<option value="${s.value}" ${s.value === b.status ? 'selected' : ''}>${escapeHtml(s.label)}</option>`).join('')}</select>`)}
        ${field('Rating (0-5)', `<input type="number" data-bind="basic.rating" data-type="number" min="0" max="5" step="0.1" value="${escapeHtml(String(b.rating))}" />`)}
      </div>
      ${b.status !== 'ACTIVE' ? field('Status note', `<input data-bind="basic.statusNote" value="${escapeHtml(b.statusNote)}" maxlength="300" placeholder="e.g. Closed for restoration until 15 Jan" />`, 'Shown in the app next to the status.') : ''}
    `;
  },

  location() {
    const l = pe.form.location;
    return `
      <h4 class="pe-h">Location</h4>
      ${field('Address', `<input data-bind="location.address" value="${escapeHtml(l.address)}" maxlength="300" placeholder="Street, area, city" />`)}
      <div class="pe-map-search">
        <input id="pe-map-q" placeholder="Search a place or address to move the pin" />
        <button type="button" class="btn btn-secondary btn-sm" id="pe-map-find">Find</button>
        <button type="button" class="btn btn-secondary btn-sm" id="pe-map-fill" title="Look up the address at the pin">Fill address from pin</button>
      </div>
      <div id="pe-map-results" class="pe-map-results"></div>
      <div id="pe-map" class="pe-map" aria-label="Map: click or drag the pin to set the location"></div>
      <div class="pe-coords" id="pe-coords">${peCoordsText()}</div>
      <small class="field-hint">Click the map or drag the pin. Coordinates are set from the pin and can't be typed.</small>
    `;
  },

  media() {
    const list = pe.form.media;
    return `
      <h4 class="pe-h">Media <span class="label-hint">${list.length ? `(${list.length})` : ''}</span></h4>
      <label class="pe-drop" id="pe-drop">
        <input type="file" id="pe-file" accept="image/jpeg,image/png,image/webp" multiple />
        <strong>Upload photos</strong>
        <span>JPEG, PNG or WebP · up to 4 MB each · at least ${PE_MIN_W}×${PE_MIN_H} px. Drop files here or click.</span>
      </label>
      ${pe.uploads ? `<div class="pe-uploading">Uploading ${pe.uploads} photo${pe.uploads > 1 ? 's' : ''}…</div>` : ''}
      <div class="pe-url-row">
        <input id="pe-media-url" type="url" placeholder="…or paste an https:// image link" />
        <button type="button" class="btn btn-secondary btn-sm" id="pe-media-url-add">Add link</button>
      </div>
      <div class="pe-media-list" id="pe-media-list">
        ${
          list.length
            ? list
                .map(
                  (m, i) => `
          <div class="pe-media-card ${m.isCover ? 'is-cover' : ''}" draggable="true" data-media-index="${i}">
            <div class="pe-media-thumb">
              <img src="${escapeHtml(m.url)}" alt="" loading="lazy" onerror="this.closest('.pe-media-thumb').classList.add('broken')" />
              <span class="pe-media-broken">Can't load</span>
              ${m.isCover ? '<span class="image-cover-badge">Cover</span>' : ''}
              ${m.source === 'wikipedia' ? '<span class="pe-wiki-badge" title="Free photo from Wikipedia. It is replaced when you add your own photo.">Wikipedia</span>' : ''}
              <span class="pe-drag" title="Drag to reorder" aria-hidden="true">⠿</span>
            </div>
            <div class="pe-media-fields">
              <label class="checkbox-row"><input type="radio" name="pe-cover" data-media-cover="${i}" ${m.isCover ? 'checked' : ''} /> Cover photo</label>
              <input data-bind="media.${i}.caption" value="${escapeHtml(m.caption)}" maxlength="300" placeholder="Caption" />
              <input data-bind="media.${i}.credit" value="${escapeHtml(m.credit)}" maxlength="300" placeholder="Credit / licence (required)" class="${m.credit.trim() ? '' : 'pe-required'}" aria-required="true" />
              ${m.sourceUrl ? `<a class="pe-media-source" href="${escapeHtml(m.sourceUrl)}" target="_blank" rel="noopener">Photo page and licence</a>` : ''}
              <div class="pe-media-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-media-move="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move left">←</button>
                <button type="button" class="btn btn-secondary btn-sm" data-media-move="${i}" data-dir="1" ${i === list.length - 1 ? 'disabled' : ''} aria-label="Move right">→</button>
                <button type="button" class="btn btn-danger btn-sm" data-media-remove="${i}">Remove</button>
              </div>
            </div>
          </div>`,
                )
                .join('')
            : '<div class="image-list-empty">No photos yet. The first photo becomes the cover.</div>'
        }
      </div>
    `;
  },

  hours() {
    const h = pe.form.hours;
    const tz = h.timezone || peDest()?.timezone || '';
    const periodsHtml = (path, periods) =>
      periods
        .map(
          (p, i) => `<span class="pe-period">
            <input type="time" data-bind="${path}.${i}.open" value="${escapeHtml(p.open || '')}" aria-label="Opens" />
            <span>–</span>
            <input type="time" data-bind="${path}.${i}.close" value="${escapeHtml(p.close || '')}" aria-label="Closes" />
            <button type="button" class="pe-x" data-period-remove="${path}" data-index="${i}" aria-label="Remove period">×</button>
          </span>`,
        )
        .join('');
    return `
      <h4 class="pe-h">Opening hours</h4>
      ${field('Timezone', `<input data-bind="hours.timezone" value="${escapeHtml(h.timezone)}" placeholder="${escapeHtml(tz || 'e.g. Asia/Kolkata')}" />`, `Times are local to the place. Empty uses the destination's timezone${tz ? ` (${escapeHtml(tz)})` : ''}. A period that closes before it opens runs past midnight.`)}
      <table class="pe-hours">
        <thead><tr><th>Day</th><th>Closed</th><th>Opening periods</th><th></th></tr></thead>
        <tbody>
          ${PE_DAYS.map((d) => {
            const day = h.weekly[d];
            const unknown = !day.closed && !day.periods.length;
            return `<tr>
              <td><strong>${escapeHtml(peEnumLabel('days', d))}</strong></td>
              <td><label class="switch"><input type="checkbox" data-day-closed="${d}" ${day.closed ? 'checked' : ''} aria-label="${d} closed" /><span></span></label></td>
              <td>${
                day.closed
                  ? '<span class="pe-muted">Closed all day</span>'
                  : `${periodsHtml(`hours.weekly.${d}.periods`, day.periods)}
                     ${unknown ? '<span class="pe-muted">Hours not set</span>' : ''}
                     <button type="button" class="btn btn-secondary btn-sm" data-period-add="hours.weekly.${d}.periods" ${day.periods.length >= 6 ? 'disabled' : ''}>+ Period</button>`
              }</td>
              <td><button type="button" class="btn btn-secondary btn-sm" data-copy-day="${d}" title="Use these hours for every day">Copy to all days</button></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
      <div class="pe-sub">
        <div class="pe-sub-head"><strong>Special days and holiday closures</strong>
          <button type="button" class="btn btn-secondary btn-sm" id="pe-special-add">+ Add date</button></div>
        ${
          h.specialDays.length
            ? h.specialDays
                .map(
                  (s, i) => `<div class="pe-special">
              <input type="date" data-bind="hours.specialDays.${i}.date" value="${escapeHtml(s.date || '')}" aria-label="Date" />
              <label class="checkbox-row"><input type="checkbox" data-special-closed="${i}" ${s.closed ? 'checked' : ''} /> Closed</label>
              ${s.closed ? '' : `<span>${periodsHtml(`hours.specialDays.${i}.periods`, s.periods)}<button type="button" class="btn btn-secondary btn-sm" data-period-add="hours.specialDays.${i}.periods">+ Period</button></span>`}
              <input data-bind="hours.specialDays.${i}.note" value="${escapeHtml(s.note)}" maxlength="300" placeholder="Note, e.g. Republic Day" />
              <button type="button" class="pe-x" data-special-remove="${i}" aria-label="Remove date">×</button>
            </div>`,
                )
                .join('')
            : '<p class="pe-muted">None. Add public holidays or one-off closures here.</p>'
        }
      </div>
      ${field('Note', `<input data-bind="hours.note" value="${escapeHtml(h.note)}" maxlength="500" placeholder="e.g. Last entry 30 minutes before closing" />`)}
    `;
  },

  fee() {
    const f = pe.form.fee;
    const currency = peDest()?.localCurrency || 'USD';
    return `
      <h4 class="pe-h">Entry fee</h4>
      <div class="segmented pe-seg">
        ${[['unknown', 'Not known'], ['free', 'Free'], ['paid', 'Paid']]
          .map(([v, l]) => `<button type="button" class="seg-btn ${f.mode === v ? 'active' : ''}" data-fee-mode="${v}">${l}</button>`)
          .join('')}
      </div>
      ${
        f.mode === 'paid'
          ? `<div class="pe-rows">
            ${f.prices
              .map(
                (p, i) => `<div class="pe-row">
              <input data-bind="fee.prices.${i}.label" value="${escapeHtml(p.label || '')}" maxlength="100" placeholder="Label, e.g. Adult (foreign)" />
              <input type="number" data-bind="fee.prices.${i}.amount" data-type="number" value="${escapeHtml(String(p.amount ?? ''))}" min="0" step="0.01" placeholder="Amount" class="pe-amount" />
              <input data-bind="fee.prices.${i}.currency" value="${escapeHtml(p.currency || '')}" maxlength="3" placeholder="${currency}" class="pe-currency" />
              <button type="button" class="pe-x" data-row-remove="fee.prices" data-index="${i}" aria-label="Remove price">×</button>
            </div>`,
              )
              .join('')}
            <button type="button" class="btn btn-secondary btn-sm" data-price-add>+ Add price</button>
          </div>`
          : f.mode === 'free'
            ? '<p class="pe-muted">The app shows this place as free to enter.</p>'
            : '<p class="pe-muted">The app hides the entry fee section.</p>'
      }
      ${f.mode !== 'unknown' ? field('Note', `<input data-bind="fee.note" value="${escapeHtml(f.note)}" maxlength="500" placeholder="e.g. Camera fee ₹25, children under 15 free" />`) : ''}
    `;
  },

  visit() {
    const v = pe.form.visit;
    const monthChips = (label, path, picked) =>
      field(label, `<div class="pe-chips">${(pe.enums?.months || []).map((m) => `<label class="pe-chip ${picked.includes(m.value) ? 'on' : ''}"><input type="checkbox" data-list="${path}" data-type="number" value="${m.value}" ${picked.includes(m.value) ? 'checked' : ''} />${escapeHtml(m.label.slice(0, 3))}</label>`).join('')}</div>`);
    return `
      <h4 class="pe-h">Visit info</h4>
      <div class="form-row">
        ${field('Shortest visit (minutes)', `<input type="number" data-bind="visit.minMinutes" data-type="number" min="1" step="5" value="${escapeHtml(String(v.minMinutes))}" />`)}
        ${field('Longest visit (minutes)', `<input type="number" data-bind="visit.maxMinutes" data-type="number" min="1" step="5" value="${escapeHtml(String(v.maxMinutes))}" />`)}
      </div>
      ${field('Best time of day', `<div class="pe-chips">${(pe.enums?.timeOfDay || []).map((t) => `<label class="pe-chip ${v.timeOfDay.includes(t.value) ? 'on' : ''}"><input type="checkbox" data-list="visit.timeOfDay" value="${t.value}" ${v.timeOfDay.includes(t.value) ? 'checked' : ''} />${escapeHtml(t.label)}</label>`).join('')}</div>`)}
      ${monthChips('Best months', 'visit.months', v.months)}
      ${field('Note', `<input data-bind="visit.note" value="${escapeHtml(v.note)}" maxlength="500" placeholder="e.g. Come at sunset for the views" />`)}
      ${monthChips('Peak season (most crowded)', 'visit.peakMonths', v.peakMonths)}
      ${monthChips('Months to avoid', 'visit.avoidMonths', v.avoidMonths)}
      ${field('Why avoid them', `<input data-bind="visit.avoidReason" value="${escapeHtml(v.avoidReason)}" maxlength="300" placeholder="e.g. Monsoon: boat rides stop" />`)}
      <h4 class="pe-h">Crowds</h4>
      <div class="form-row">
        ${field('Busy hours', `<input data-bind="visit.busyHours" value="${escapeHtml(v.busyHours)}" placeholder="e.g. 10:30-13:00, 16:00-18:00" />`, 'Local time, 24-hour. Separate ranges with commas.')}
        ${field('Quiet hours', `<input data-bind="visit.quietHours" value="${escapeHtml(v.quietHours)}" placeholder="e.g. 09:00-10:30" />`, 'Best hours for fewer people.')}
      </div>
      ${field('Busiest days', `<div class="pe-chips">${PE_DAYS.map((d) => `<label class="pe-chip ${v.busyDays.includes(d) ? 'on' : ''}"><input type="checkbox" data-list="visit.busyDays" value="${d}" ${v.busyDays.includes(d) ? 'checked' : ''} />${escapeHtml(peEnumLabel('days', d).slice(0, 3))}</label>`).join('')}</div>`)}
      ${field('Crowd note', `<input data-bind="visit.crowdNote" value="${escapeHtml(v.crowdNote)}" maxlength="300" placeholder="e.g. Tour buses arrive around 11:00" />`)}
    `;
  },

  tags() {
    const chips = (kind, path, selected) => {
      const items = pe.master[kind].filter((m) => m.active || selected.includes(m.value));
      return items.length
        ? `<div class="pe-chips">${items
            .map(
              (m) => `<label class="pe-chip ${selected.includes(m.value) ? 'on' : ''} ${m.active ? '' : 'off'}" title="${m.active ? '' : 'Turned off in Master Data'}">
            <input type="checkbox" data-list="${path}" value="${escapeHtml(m.value)}" ${selected.includes(m.value) ? 'checked' : ''} />${peIsEmoji(m.icon) ? `${escapeHtml(m.icon)} ` : ''}${escapeHtml(m.label)}</label>`,
            )
            .join('')}</div>`
        : '<p class="pe-muted">No values yet. Add them in Master Data.</p>';
    };
    return `
      <h4 class="pe-h">Tags <span class="label-hint">(${pe.form.tags.length})</span></h4>
      ${chips('TAG', 'tags', pe.form.tags)}
      <h4 class="pe-h" style="margin-top:18px">Facilities <span class="label-hint">(${pe.form.facilities.length})</span></h4>
      ${chips('FACILITY', 'facilities', pe.form.facilities)}
    `;
  },

  tips() {
    const rows = (path, list, placeholder) => `
      <div class="pe-rows">
        ${list
          .map(
            (t, i) => `<div class="pe-row">
          <input data-bind="${path}.${i}" value="${escapeHtml(t)}" maxlength="300" placeholder="${placeholder}" />
          <button type="button" class="pe-x" data-row-remove="${path}" data-index="${i}" aria-label="Remove">×</button>
        </div>`,
          )
          .join('')}
        <button type="button" class="btn btn-secondary btn-sm" data-text-add="${path}" ${list.length >= 30 ? 'disabled' : ''}>+ Add</button>
      </div>`;
    return `
      <h4 class="pe-h">Tips</h4>
      ${rows('tips', pe.form.tips, 'e.g. Buy tickets online to skip the queue')}
      <h4 class="pe-h" style="margin-top:18px">Rules</h4>
      ${rows('rules', pe.form.rules, 'e.g. No drones')}
    `;
  },

  contact() {
    const c = pe.form.contact;
    return `
      <h4 class="pe-h">Contact and links</h4>
      <div class="form-row">
        ${field('Phone', `<input type="tel" data-bind="contact.phone" value="${escapeHtml(c.phone)}" maxlength="40" placeholder="+91 562 222 6431" />`, 'International format: + country code.')}
        ${field('Email', `<input type="email" data-bind="contact.email" value="${escapeHtml(c.email)}" maxlength="200" placeholder="info@example.com" />`)}
      </div>
      ${field('Website', `<input type="url" data-bind="contact.website" value="${escapeHtml(c.website)}" maxlength="2000" placeholder="https://…" />`, 'https only, as the app only opens secure links.')}
      ${field('Booking / tickets link', `<input type="url" data-bind="contact.bookingUrl" value="${escapeHtml(c.bookingUrl)}" maxlength="2000" placeholder="https://…" />`, 'https only.')}
    `;
  },

  preview() {
    return `<h4 class="pe-h">Preview</h4><p class="pe-muted" style="margin-bottom:12px">How the place page looks in the app with the current, unsaved values.</p>${peRenderPreview()}`;
  },
};

// ==================== PREVIEW ====================

function peFormatHm(t) {
  return t || '';
}

function peRenderPreview() {
  const f = pe.form;
  const b = f.basic;
  const cover = f.media.find((m) => m.isCover) || f.media[0];
  const cat = pe.master.CATEGORY.find((c) => c.value === b.category);
  const days = PE_DAYS.map((d) => {
    const day = f.hours.weekly[d];
    if (day.closed) return [d, 'Closed'];
    if (!day.periods.length) return null;
    return [d, day.periods.map((p) => `${peFormatHm(p.open)}–${peFormatHm(p.close)}`).join(', ')];
  }).filter(Boolean);
  const statusLabel = peEnumLabel('statuses', b.status);
  const minutes = (n) => (n >= 60 ? `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}` : `${n} min`);
  const dur =
    f.visit.minMinutes !== '' && f.visit.maxMinutes !== ''
      ? `${minutes(+f.visit.minMinutes)} – ${minutes(+f.visit.maxMinutes)}`
      : f.visit.minMinutes !== ''
        ? `${minutes(+f.visit.minMinutes)}+`
        : f.visit.maxMinutes !== ''
          ? `up to ${minutes(+f.visit.maxMinutes)}`
          : '';
  const section = (title, body) => (body ? `<div class="ap-section"><div class="ap-title">${title}</div>${body}</div>` : '');
  const list = (items) => (items.length ? `<ul class="ap-list">${items.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>` : '');
  const fee =
    f.fee.mode === 'free'
      ? '<div class="ap-fee-free">Free entry</div>'
      : f.fee.mode === 'paid'
        ? f.fee.prices
            .filter((p) => p.label)
            .map((p) => `<div class="ap-kv"><span>${escapeHtml(p.label)}</span><strong>${escapeHtml(String(p.amount ?? ''))} ${escapeHtml((p.currency || '').toUpperCase())}</strong></div>`)
            .join('')
        : '';
  const contact = [
    f.contact.phone && `<span class="ap-btn">📞 Call</span>`,
    f.contact.website && `<span class="ap-btn">🌐 Website</span>`,
    f.contact.email && `<span class="ap-btn">✉️ Email</span>`,
    f.contact.bookingUrl && `<span class="ap-btn ap-btn-primary">Book tickets</span>`,
  ].filter(Boolean);
  return `
    <div class="ap-phone">
      <div class="ap-screen">
        <div class="ap-hero" style="${cover ? `background-image:url('${escapeHtml(encodeURI(cover.url).replace(/'/g, '%27'))}')` : ''}">
          ${cover ? '' : '<span>No photo</span>'}
          ${f.media.length > 1 ? `<span class="ap-count">1/${f.media.length}</span>` : ''}
        </div>
        ${cover?.credit ? `<div class="ap-credit">${escapeHtml(cover.credit)}</div>` : ''}
        <div class="ap-content">
          <div class="ap-chip">${cat && peIsEmoji(cat.icon) ? `${escapeHtml(cat.icon)} ` : ''}${escapeHtml(cat?.label || b.category)}</div>
          <h2 class="ap-name">${escapeHtml(b.name || 'Place name')}</h2>
          ${b.rating !== '' ? `<div class="ap-rating">★ ${escapeHtml(String(b.rating))}</div>` : ''}
          ${b.status !== 'ACTIVE' ? `<div class="ap-status">${escapeHtml(statusLabel)}${b.statusNote ? ` · ${escapeHtml(b.statusNote)}` : ''}</div>` : ''}
          ${b.shortDescription ? `<p class="ap-short">${escapeHtml(b.shortDescription)}</p>` : ''}
          ${b.description ? `<p class="ap-desc">${escapeHtml(b.description)}</p>` : ''}
          ${f.location.address ? `<div class="ap-address">📍 ${escapeHtml(f.location.address)}</div>` : ''}
          ${section('Opening hours', days.length || f.hours.note ? `${days.map(([d, t]) => `<div class="ap-kv"><span>${escapeHtml(peEnumLabel('days', d))}</span><span>${escapeHtml(t)}</span></div>`).join('')}${f.hours.note ? `<div class="ap-note">${escapeHtml(f.hours.note)}</div>` : ''}` : '')}
          ${section('Entry fee', fee ? `${fee}${f.fee.note ? `<div class="ap-note">${escapeHtml(f.fee.note)}</div>` : ''}` : '')}
          ${section('Plan your visit', dur || f.visit.timeOfDay.length || f.visit.months.length || f.visit.peakMonths.length || f.visit.avoidMonths.length ? `${dur ? `<div class="ap-kv"><span>Time needed</span><strong>${dur}</strong></div>` : ''}${f.visit.timeOfDay.length ? `<div class="ap-kv"><span>Best time</span><span>${f.visit.timeOfDay.map((t) => escapeHtml(peEnumLabel('timeOfDay', t))).join(', ')}</span></div>` : ''}${f.visit.months.length ? `<div class="ap-kv"><span>Best months</span><span>${[...f.visit.months].sort((a, b) => a - b).map((m) => escapeHtml(peEnumLabel('months', m).slice(0, 3))).join(', ')}</span></div>` : ''}${f.visit.note ? `<div class="ap-note">${escapeHtml(f.visit.note)}</div>` : ''}${peMonthsRow('Peak season', f.visit.peakMonths)}${peMonthsRow('Avoid', f.visit.avoidMonths)}${f.visit.avoidReason ? `<div class="ap-note">${escapeHtml(f.visit.avoidReason)}</div>` : ''}` : '')}
          ${section('Crowds', peCrowdPreview(f.visit))}
          ${section('Tags', f.tags.length ? `<div class="ap-tags">${f.tags.map((t) => `<span>${escapeHtml(peMasterLabel('TAG', t))}</span>`).join('')}</div>` : '')}
          ${section('Facilities', f.facilities.length ? `<div class="ap-tags">${f.facilities.map((t) => `<span>${escapeHtml(peMasterLabel('FACILITY', t))}</span>`).join('')}</div>` : '')}
          ${section('Tips', list(f.tips.filter((t) => t.trim())))}
          ${section('Rules', list(f.rules.filter((t) => t.trim())))}
          ${contact.length ? `<div class="ap-actions">${contact.join('')}</div>` : ''}
        </div>
      </div>
    </div>`;
}

// ==================== MAP ====================

function peCoordsText() {
  const { latitude, longitude } = pe.form.location;
  return latitude == null
    ? '<span class="pe-required-text">No pin yet: click the map to place it.</span>'
    : `Pin: <strong>${Number(latitude).toFixed(6)}, ${Number(longitude).toFixed(6)}</strong>`;
}

function peSetPin(lat, lng, pan = false) {
  peSet('location.latitude', Number(lat.toFixed(6)));
  peSet('location.longitude', Number(lng.toFixed(6)));
  if (pe.marker) pe.marker.setLatLng([lat, lng]);
  else if (pe.map) {
    pe.marker = L.marker([lat, lng], { draggable: true }).addTo(pe.map);
    pe.marker.on('dragend', () => {
      const p = pe.marker.getLatLng();
      peSetPin(p.lat, p.lng);
    });
  }
  if (pan && pe.map) pe.map.setView([lat, lng], Math.max(pe.map.getZoom(), 16));
  $('pe-coords').innerHTML = peCoordsText();
  peClearErrors('location');
  peRenderTabs();
}

function peInitMap() {
  const el = $('pe-map');
  if (!el) return;
  if (pe.map) {
    setTimeout(() => pe.map.invalidateSize(), 50);
    return;
  }
  if (!window.L) {
    el.innerHTML = '<div class="pe-map-error">The map could not load. Check your internet connection and reopen the place.</div>';
    return;
  }
  const { latitude, longitude } = pe.form.location;
  const dest = peDest();
  const center =
    latitude != null ? [latitude, longitude] : dest ? [dest.latitude, dest.longitude] : [20, 0];
  pe.map = L.map(el).setView(center, latitude != null ? 16 : dest ? 12 : 2);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(pe.map);
  if (latitude != null) {
    pe.marker = null;
    peSetPin(latitude, longitude);
    pe.dirty = false;
  }
  pe.map.on('click', (e) => peSetPin(e.latlng.lat, e.latlng.lng));
  setTimeout(() => pe.map.invalidateSize(), 50);
}

async function peGeocode(q) {
  const box = $('pe-map-results');
  box.innerHTML = '<span class="pe-muted">Searching…</span>';
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`, {
      headers: { Accept: 'application/json' },
    });
    const rows = await res.json();
    box.innerHTML = rows.length
      ? rows
          .map(
            (r) => `<button type="button" class="pe-map-result" data-lat="${escapeHtml(r.lat)}" data-lon="${escapeHtml(r.lon)}" data-name="${escapeHtml(r.display_name)}">${escapeHtml(r.display_name)}</button>`,
          )
          .join('')
      : '<span class="pe-muted">No results. Try a shorter search, or click the map.</span>';
  } catch {
    box.innerHTML = '<span class="pe-muted">Search is unavailable right now. Click the map instead.</span>';
  }
}

async function peReverseGeocode() {
  const { latitude, longitude } = pe.form.location;
  if (latitude == null) return showToast('Place the pin first', true);
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}`, {
      headers: { Accept: 'application/json' },
    });
    const r = await res.json();
    if (!r.display_name) throw new Error();
    peSet('location.address', r.display_name);
    const input = document.querySelector('[data-bind="location.address"]');
    if (input) input.value = r.display_name;
    peRenderTabs();
  } catch {
    showToast('Could not look up the address. Type it instead', true);
  }
}

// ==================== FETCH DETAILS (Geoapify + Wikipedia, via the server) ====================

/** Rows the review step can offer, in the order shown. */
const PE_FETCH_FIELDS = [
  ['name', 'Name'],
  ['category', 'Category'],
  ['shortDescription', 'Short description'],
  ['description', 'Long description'],
  ['address', 'Address'],
  ['pin', 'Map pin'],
  ['media', 'Photo'],
  ['openingHours', 'Opening hours'],
  ['phone', 'Phone'],
  ['email', 'Email'],
  ['website', 'Website'],
  ['facilities', 'Facilities'],
];

function peFetchHtml() {
  const f = pe.fetch;
  const intro = `<div class="pe-fetch-head">
      <button type="button" class="btn btn-secondary btn-sm" id="pe-fetch-btn" ${f.step === 'searching' || f.step === 'loading' ? 'disabled' : ''}>Fetch details</button>
      <small class="field-hint">Looks up the name above on OpenStreetMap (Geoapify) and Wikipedia. You choose what to fill in, then check it and save.</small>
    </div>`;
  if (f.step === 'idle') return intro;
  if (f.step === 'searching' || f.step === 'loading') {
    return `${intro}<div class="pe-muted">${f.step === 'searching' ? 'Searching…' : 'Fetching details…'}</div>`;
  }
  if (f.step === 'error') return `${intro}<div class="pe-fetch-error">${escapeHtml(f.error)}</div>`;
  if (f.step === 'results') {
    return `${intro}<div class="pe-fetch-list">
        <div class="pe-muted">Pick the right place:</div>
        ${f.results
          .map(
            (r, i) => `<button type="button" class="pe-map-result" data-fetch-pick="${i}">
              <strong>${escapeHtml(r.name || r.address)}</strong>${r.address && r.address !== r.name ? ` · ${escapeHtml(r.address)}` : ''}
            </button>`,
          )
          .join('')}
        <button type="button" class="btn btn-secondary btn-sm" id="pe-fetch-cancel">Cancel</button>
      </div>`;
  }
  const attribution = `<div class="pe-fetch-credit">Data: <a href="https://www.geoapify.com/" target="_blank" rel="noopener">Geoapify</a>, © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>${
    f.details?.wikipedia ? `, <a href="${escapeHtml(f.details.wikipedia.url)}" target="_blank" rel="noopener">Wikipedia: ${escapeHtml(f.details.wikipedia.title)}</a>` : ''
  }</div>`;
  const notes = (f.details?.notes || []).length
    ? `<ul class="pe-fetch-notes">${f.details.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>`
    : '';
  if (f.step === 'done') {
    return `${intro}<div class="pe-fetch-done">Filled ${f.applied} field${f.applied === 1 ? '' : 's'}. Check each tab before you save.</div>${notes}${attribution}`;
  }
  // review
  const rows = PE_FETCH_FIELDS.filter(([k]) => k in f.offer);
  return `${intro}<div class="pe-fetch-review">
      <div class="pe-muted">Found ${rows.length} field${rows.length === 1 ? '' : 's'}. Ticked fields will be filled in. Fields you already filled are not ticked.</div>
      <table class="pe-fetch-table"><tbody>
        ${rows
          .map(
            ([k, label]) => `<tr>
              <td><input type="checkbox" data-fetch-field="${k}" id="pe-ff-${k}" ${f.picks[k] ? 'checked' : ''} /></td>
              <td><label for="pe-ff-${k}"><strong>${label}</strong></label>${f.offer[k].replaces ? ' <span class="pe-fetch-replaces">replaces current</span>' : ''}</td>
              <td class="pe-fetch-value">${f.offer[k].html}</td>
            </tr>`,
          )
          .join('')}
      </tbody></table>
      ${notes}
      <div class="pe-fetch-actions">
        <button type="button" class="btn btn-primary btn-sm" id="pe-fetch-apply" ${Object.values(f.picks).some(Boolean) ? '' : 'disabled'}>Fill in ticked fields</button>
        <button type="button" class="btn btn-secondary btn-sm" id="pe-fetch-cancel">Cancel</button>
      </div>
      ${attribution}
    </div>`;
}

function peRenderFetch() {
  const box = $('pe-fetch-box');
  if (box) box.innerHTML = peFetchHtml();
}

async function peFetchSearch() {
  const q = pe.form.basic.name.trim();
  if (q.length < 2) {
    pe.fetch = { step: 'error', error: 'Type the place name first, then press Fetch details.' };
    return peRenderFetch();
  }
  pe.fetch = { step: 'searching' };
  peRenderFetch();
  try {
    const dest = pe.form.basic.destinationId;
    const res = await api(`/admin/place-lookup/search?q=${encodeURIComponent(q)}${dest ? `&destinationId=${encodeURIComponent(dest)}` : ''}`);
    const results = res.data.results || [];
    pe.fetch = results.length
      ? { step: 'results', results }
      : { step: 'error', error: `Nothing called "${q}" was found near ${peDest()?.name || 'this destination'}. Try a shorter or different name.` };
  } catch (err) {
    pe.fetch = { step: 'error', error: err.message };
  }
  peRenderFetch();
}

async function peFetchDetails(candidate) {
  if (!candidate) return;
  pe.fetch = { ...pe.fetch, step: 'loading' };
  peRenderFetch();
  try {
    const res = await api(`/admin/place-lookup/details?placeId=${encodeURIComponent(candidate.placeId)}`);
    pe.fetch = { step: 'review', details: res.data, ...peFetchOffer(res.data.fields) };
  } catch (err) {
    pe.fetch = { step: 'error', error: err.message };
  }
  peRenderFetch();
}

/** What can be filled, how it looks, and whether it is ticked by default (only when the form field is empty). */
function peFetchOffer(fd) {
  const f = pe.form;
  const offer = {};
  const picks = {};
  const add = (key, html, current) => {
    offer[key] = { html, replaces: !!current };
    picks[key] = !current;
  };
  const text = (v, max = 160) => escapeHtml(v.length > max ? `${v.slice(0, max)}…` : v);

  if (fd.name && fd.name !== f.basic.name.trim()) add('name', text(fd.name), f.basic.name.trim());
  if (fd.category && fd.category !== f.basic.category) {
    const cat = pe.master.CATEGORY.find((c) => c.value === fd.category && c.active);
    // A new place starts with the first category selected, so it does not count as filled.
    if (cat) add('category', escapeHtml(cat.label), pe.id ? f.basic.category : '');
  }
  if (fd.shortDescription) add('shortDescription', text(fd.shortDescription), f.basic.shortDescription.trim());
  if (fd.description) add('description', text(fd.description, 240), f.basic.description.trim());
  if (fd.address) add('address', text(fd.address), f.location.address.trim());
  if (typeof fd.latitude === 'number' && typeof fd.longitude === 'number') {
    add('pin', `${fd.latitude.toFixed(5)}, ${fd.longitude.toFixed(5)}`, f.location.latitude != null ? 'set' : '');
  }
  const photo = fd.media?.[0];
  if (photo && !f.media.some((m) => m.url === photo.url)) {
    offer.media = {
      html: `<span class="pe-fetch-photo"><img src="${escapeHtml(photo.url)}" alt="" loading="lazy" /><small>${escapeHtml(photo.credit)}</small></span>`,
      replaces: false,
    };
    picks.media = true; // photos are added, never replaced
  }
  if (fd.openingHours) {
    const weekly = fd.openingHours.weekly || [];
    const dayText = (d) => (d.closed ? 'closed' : d.periods.map((p) => `${p.open}–${p.close}`).join(', '));
    const same = weekly.length === 7 && weekly.every((d) => dayText(d) === dayText(weekly[0]));
    const html = same
      ? `Every day: ${escapeHtml(dayText(weekly[0]))}`
      : weekly.length
        ? weekly.map((d) => `${escapeHtml(peEnumLabel('days', d.day))}: ${escapeHtml(dayText(d))}`).join('<br />')
        : text(fd.openingHours.note || '');
    add('openingHours', html, peSectionFilled('hours') || f.hours.note.trim() ? 'set' : '');
  }
  if (fd.phone) add('phone', text(fd.phone), f.contact.phone.trim());
  if (fd.email) add('email', text(fd.email), f.contact.email.trim());
  if (fd.website) add('website', text(fd.website), f.contact.website.trim());
  const newFacilities = (fd.facilities || []).filter((x) => !f.facilities.includes(x) && pe.master.FACILITY.some((m) => m.value === x && m.active));
  if (newFacilities.length) {
    offer.facilities = { html: newFacilities.map((x) => escapeHtml(peMasterLabel('FACILITY', x))).join(', '), replaces: false };
    picks.facilities = true; // facilities are added to the list
  }
  return { offer, picks, fields: fd };
}

function peFetchApply() {
  const { picks, fields: fd, details } = pe.fetch;
  const f = pe.form;
  let applied = 0;
  const on = (k) => picks[k] && (applied += 1);
  if (on('name')) {
    f.basic.name = fd.name;
    if (!pe.id) f.basic.slug = slugify(fd.name);
  }
  if (on('category')) f.basic.category = fd.category;
  if (on('shortDescription')) f.basic.shortDescription = fd.shortDescription.slice(0, 200);
  if (on('description')) f.basic.description = fd.description;
  if (on('address')) f.location.address = fd.address.slice(0, 300);
  if (on('pin')) {
    f.location.latitude = fd.latitude;
    f.location.longitude = fd.longitude;
  }
  if (on('media')) {
    const photo = fd.media[0];
    // Picked by hand, so it counts as one of the team's photos (no source), with its credit links.
    f.media.push({
      url: photo.url,
      caption: photo.caption || '',
      credit: photo.credit,
      isCover: !f.media.some((m) => m.isCover),
      source: '',
      sourceUrl: photo.sourceUrl || '',
      licenseUrl: photo.licenseUrl || '',
    });
  }
  if (on('openingHours')) {
    const weekly = fd.openingHours.weekly || [];
    if (weekly.length) {
      PE_DAYS.forEach((d) => (f.hours.weekly[d] = peEmptyDay()));
      weekly.forEach((w) => {
        f.hours.weekly[w.day] = { closed: !!w.closed, periods: (w.periods || []).map((p) => ({ ...p })) };
      });
    }
    if (fd.openingHours.note) f.hours.note = fd.openingHours.note;
  }
  if (on('phone')) f.contact.phone = fd.phone;
  if (on('email')) f.contact.email = fd.email;
  if (on('website')) f.contact.website = fd.website;
  if (on('facilities')) {
    (fd.facilities || []).forEach((x) => {
      if (!f.facilities.includes(x) && pe.master.FACILITY.some((m) => m.value === x && m.active)) f.facilities.push(x);
    });
  }
  if (!applied) return;
  f.source = { provider: details.source.provider, providerPlaceId: details.source.providerPlaceId };
  pe.dirty = true;
  pe.fetch = { step: 'done', applied, details };
  peRenderShell();
  showToast(`Filled ${applied} field${applied === 1 ? '' : 's'} from Fetch details`);
}

// ==================== MEDIA ====================

function peImageSize(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ w: img.naturalWidth, h: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      resolve(null);
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });
}

async function peUploadFiles(files) {
  const list = [...files];
  for (const file of list) {
    if (!PE_IMAGE_TYPES.includes(file.type)) {
      showToast(`${file.name}: only JPEG, PNG or WebP`, true);
      continue;
    }
    if (file.size > PE_MAX_IMAGE_BYTES) {
      showToast(`${file.name} is ${(file.size / 1048576).toFixed(1)} MB. The limit is 4 MB`, true);
      continue;
    }
    const size = await peImageSize(file);
    if (!size) {
      showToast(`${file.name} could not be read as an image`, true);
      continue;
    }
    if (size.w < PE_MIN_W || size.h < PE_MIN_H) {
      showToast(`${file.name} is ${size.w}×${size.h} px. Use at least ${PE_MIN_W}×${PE_MIN_H} px`, true);
      continue;
    }
    pe.uploads++;
    peRenderPanel('media');
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`${API_BASE}/admin/media`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json?.error?.details?.[0]?.message || json?.message || `Upload failed (${res.status})`);
      peAddOwnPhoto(json.data.url);
    } catch (err) {
      showToast(`${file.name}: ${err.message}`, true);
    } finally {
      pe.uploads--;
      peRenderPanel('media');
      peRenderTabs();
    }
  }
}

/** Adds one of the team's own photos. Own photos replace the free Wikipedia ones. */
function peAddOwnPhoto(url) {
  const before = pe.form.media.length;
  pe.form.media = pe.form.media.filter((m) => m.source !== 'wikipedia');
  if (pe.form.media.length < before) showToast('Your photo replaces the Wikipedia photo');
  pe.form.media.push({ url, caption: '', credit: '', isCover: !pe.form.media.some((m) => m.isCover), source: '', sourceUrl: '', licenseUrl: '' });
  pe.dirty = true;
}

function peAddMediaUrl() {
  const input = $('pe-media-url');
  const url = input.value.trim();
  if (!url) return;
  if (!peIsHttps(url)) return showToast('Use a full https:// image link', true);
  if (pe.form.media.some((m) => m.url === url)) return showToast('That image is already added', true);
  peAddOwnPhoto(url);
  peRenderPanel('media');
  peRenderTabs();
}

function peMoveMedia(from, to) {
  const list = pe.form.media;
  if (to < 0 || to >= list.length || from === to) return;
  list.splice(to, 0, list.splice(from, 1)[0]);
  pe.dirty = true;
  peRenderPanel('media');
}

// ==================== VALIDATION & PAYLOAD ====================

function peValidate() {
  const f = pe.form;
  const errs = [];
  const add = (tab, msg) => errs.push({ tab, msg });
  if (!f.basic.name.trim()) add('basic', 'Name is required');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(f.basic.slug.trim())) add('basic', 'Slug must be lowercase letters, digits and dashes');
  if (!f.basic.category) add('basic', 'Choose a category');
  if (!f.basic.destinationId) add('basic', 'Choose a destination');
  if (f.basic.rating !== '' && (f.basic.rating < 0 || f.basic.rating > 5)) add('basic', 'Rating must be between 0 and 5');
  if (f.location.latitude == null) add('location', 'Place the pin on the map');
  f.media.forEach((m, i) => !m.credit.trim() && add('media', `Photo ${i + 1} needs a credit / licence`));
  const checkPeriods = (periods, label) =>
    periods.forEach((p, i) => {
      if (!p.open || !p.close) add('hours', `${label}: period ${i + 1} needs both times`);
      else if (p.open === p.close) add('hours', `${label}: period ${i + 1} opens and closes at the same time`);
    });
  PE_DAYS.forEach((d) => !f.hours.weekly[d].closed && checkPeriods(f.hours.weekly[d].periods, peEnumLabel('days', d)));
  const seen = new Set();
  f.hours.specialDays.forEach((s, i) => {
    if (!s.date) add('hours', `Special day ${i + 1} needs a date`);
    else if (seen.has(s.date)) add('hours', `${s.date} is listed twice`);
    seen.add(s.date);
    if (!s.closed) {
      if (!s.periods.length) add('hours', `${s.date || `Special day ${i + 1}`}: mark it closed or add opening times`);
      checkPeriods(s.periods, s.date || `Special day ${i + 1}`);
    }
  });
  if (f.fee.mode === 'paid') {
    if (!f.fee.prices.length) add('fee', 'Add at least one price, or choose Free / Not known');
    f.fee.prices.forEach((p, i) => {
      if (!String(p.label || '').trim()) add('fee', `Price ${i + 1} needs a label`);
      if (p.amount === '' || p.amount == null || p.amount < 0) add('fee', `Price ${i + 1} needs an amount of 0 or more`);
      if (p.currency && !/^[A-Za-z]{3}$/.test(p.currency)) add('fee', `Price ${i + 1}: currency must be a 3-letter code`);
    });
  }
  const { minMinutes: mn, maxMinutes: mx } = f.visit;
  if (mn !== '' && (!Number.isInteger(+mn) || +mn < 1)) add('visit', 'Shortest visit must be a whole number of minutes');
  if (mx !== '' && (!Number.isInteger(+mx) || +mx < 1)) add('visit', 'Longest visit must be a whole number of minutes');
  if (mn !== '' && mx !== '' && +mn > +mx) add('visit', 'Shortest visit is longer than the longest visit');
  const clash = f.visit.avoidMonths.filter((m) => f.visit.months.includes(m));
  if (clash.length) add('visit', `${clash.map((m) => peEnumLabel('months', m)).join(', ')}: a month can't be both best and to avoid`);
  for (const [key, label] of [['busyHours', 'Busy hours'], ['quietHours', 'Quiet hours']]) {
    const parsed = peParseRanges(f.visit[key]);
    if (parsed.bad.length) add('visit', `${label}: "${parsed.bad[0]}" is not a range like 10:00-13:00`);
  }
  const c = f.contact;
  if (c.phone.trim() && !PE_PHONE.test(c.phone.trim())) add('contact', 'Phone must be in international format, e.g. +91 562 222 6431');
  if (c.email.trim() && !PE_EMAIL.test(c.email.trim())) add('contact', 'Email is not valid');
  if (c.website.trim() && !peIsHttps(c.website.trim())) add('contact', 'Website must be a full https:// link');
  if (c.bookingUrl.trim() && !peIsHttps(c.bookingUrl.trim())) add('contact', 'Booking link must be a full https:// link');
  return errs;
}

function pePayload() {
  const f = pe.form;
  const str = (v) => (String(v ?? '').trim() ? String(v).trim() : null);
  const num = (v) => (v === '' || v == null ? null : Number(v));
  const currency = (peDest()?.localCurrency || 'USD').toUpperCase();

  const weekly = PE_DAYS.map((d) => {
    const day = f.hours.weekly[d];
    if (day.closed) return { day: d, closed: true };
    if (day.periods.length) return { day: d, periods: day.periods.map((p) => ({ open: p.open, close: p.close })) };
    return null;
  }).filter(Boolean);
  const specialDays = f.hours.specialDays.map((s) => ({
    date: s.date,
    ...(s.closed ? { closed: true } : { periods: s.periods.map((p) => ({ open: p.open, close: p.close })) }),
    ...(str(s.note) ? { note: str(s.note) } : {}),
  }));
  const openingHours =
    weekly.length || specialDays.length || str(f.hours.note)
      ? {
          ...(str(f.hours.timezone) ? { timezone: str(f.hours.timezone) } : {}),
          ...(weekly.length ? { weekly } : {}),
          ...(specialDays.length ? { specialDays } : {}),
          ...(str(f.hours.note) ? { note: str(f.hours.note) } : {}),
        }
      : null;

  const entryFee =
    f.fee.mode === 'unknown'
      ? null
      : {
          isFree: f.fee.mode === 'free',
          ...(f.fee.mode === 'paid'
            ? { prices: f.fee.prices.map((p) => ({ label: String(p.label).trim(), amount: Number(p.amount), currency: (p.currency || currency).toUpperCase() })) }
            : {}),
          ...(str(f.fee.note) ? { note: str(f.fee.note) } : {}),
        };

  const visitDuration =
    num(f.visit.minMinutes) != null || num(f.visit.maxMinutes) != null
      ? {
          ...(num(f.visit.minMinutes) != null ? { minMinutes: num(f.visit.minMinutes) } : {}),
          ...(num(f.visit.maxMinutes) != null ? { maxMinutes: num(f.visit.maxMinutes) } : {}),
        }
      : null;
  const sortedMonths = (list) => [...list].sort((a, b) => a - b);
  const busyHours = peParseRanges(f.visit.busyHours).ranges;
  const quietHours = peParseRanges(f.visit.quietHours).ranges;
  const bestTime = {
    ...(f.visit.timeOfDay.length ? { timeOfDay: f.visit.timeOfDay } : {}),
    ...(f.visit.months.length ? { months: sortedMonths(f.visit.months) } : {}),
    ...(str(f.visit.note) ? { note: str(f.visit.note) } : {}),
    ...(f.visit.peakMonths.length ? { peakMonths: sortedMonths(f.visit.peakMonths) } : {}),
    ...(f.visit.avoidMonths.length ? { avoidMonths: sortedMonths(f.visit.avoidMonths) } : {}),
    ...(str(f.visit.avoidReason) ? { avoidReason: str(f.visit.avoidReason) } : {}),
    ...(busyHours.length ? { busyHours } : {}),
    ...(quietHours.length ? { quietHours } : {}),
    ...(f.visit.busyDays.length ? { busyDays: PE_DAYS.filter((d) => f.visit.busyDays.includes(d)) } : {}),
    ...(str(f.visit.crowdNote) ? { crowdNote: str(f.visit.crowdNote) } : {}),
  };
  const bestTimeToVisit = Object.keys(bestTime).length ? bestTime : null;

  const contactInfo = {};
  if (str(f.contact.phone)) contactInfo.phone = str(f.contact.phone);
  if (str(f.contact.email)) contactInfo.email = str(f.contact.email);
  if (str(f.contact.website)) contactInfo.website = str(f.contact.website);

  const tips = f.tips.map((t) => t.trim()).filter(Boolean);
  const rules = f.rules.map((t) => t.trim()).filter(Boolean);

  const payload = {
    destinationId: f.basic.destinationId,
    name: f.basic.name.trim(),
    slug: f.basic.slug.trim().toLowerCase(),
    category: f.basic.category,
    description: f.basic.description.trim(),
    shortDescription: str(f.basic.shortDescription),
    status: f.basic.status,
    statusNote: f.basic.status !== 'ACTIVE' ? str(f.basic.statusNote) : null,
    rating: num(f.basic.rating),
    address: str(f.location.address),
    latitude: f.location.latitude,
    longitude: f.location.longitude,
    media: f.media.length
      ? f.media.map((m, i) => ({
          url: m.url,
          ...(str(m.caption) ? { caption: str(m.caption) } : {}),
          credit: m.credit.trim(),
          isCover: !!m.isCover,
          order: i + 1,
          ...(m.source ? { source: m.source } : {}),
          ...(m.sourceUrl ? { sourceUrl: m.sourceUrl } : {}),
          ...(m.licenseUrl ? { licenseUrl: m.licenseUrl } : {}),
        }))
      : null,
    openingHours,
    entryFee,
    visitDuration,
    bestTimeToVisit,
    tags: f.tags.length ? f.tags : null,
    facilities: f.facilities.length ? f.facilities : null,
    tips: tips.length ? tips : null,
    rules: rules.length ? rules : null,
    contactInfo: Object.keys(contactInfo).length ? contactInfo : null,
    website: null,
    bookingUrl: str(f.contact.bookingUrl),
    ...(f.source?.provider ? { provider: f.source.provider, providerPlaceId: f.source.providerPlaceId || null } : {}),
  };
  // A new place has nothing to clear.
  if (!pe.id) Object.keys(payload).forEach((k) => payload[k] === null && delete payload[k]);
  return payload;
}

function peClearErrors(tab) {
  if (!pe.errors.some((e) => e.tab === tab)) return;
  pe.errors = pe.errors.filter((e) => e.tab !== tab);
  peRenderErrors();
}

function peRenderErrors() {
  const box = $('pe-errors');
  if (!pe.errors.length) {
    box.innerHTML = '';
    return;
  }
  const label = Object.fromEntries(PE_SECTIONS);
  box.innerHTML = `<strong>Fix ${pe.errors.length} problem${pe.errors.length > 1 ? 's' : ''} before saving:</strong> ${pe.errors
    .slice(0, 4)
    .map((e) => `<button type="button" class="pe-err-link" data-pe-tab="${e.tab}">${escapeHtml(label[e.tab])}: ${escapeHtml(e.msg)}</button>`)
    .join('')}${pe.errors.length > 4 ? ` <span>and ${pe.errors.length - 4} more</span>` : ''}`;
}

/** Maps server validation details ({ field, message }) onto tabs. */
function peServerErrors(json) {
  const details = json?.error?.details;
  if (!Array.isArray(details) || !details.length) return [{ tab: pe.tab, msg: json?.message || 'Save failed' }];
  return details.map((d) => {
    const root = String(d.field || '').split('.')[0];
    return { tab: PE_FIELD_TAB[root] || 'basic', msg: d.message };
  });
}

async function peSave(then = null) {
  if (pe.saving) return;
  if (pe.uploads) return showToast('Wait for the photos to finish uploading', true);
  pe.errors = peValidate();
  if (pe.errors.length) {
    peRenderErrors();
    peRenderTabs();
    peShowTab(pe.errors[0].tab);
    return;
  }
  pe.saving = true;
  document.querySelectorAll('.pe-footer-actions button').forEach((b) => (b.disabled = true));
  try {
    const body = JSON.stringify(pePayload());
    const res = await fetch(`${API_BASE}/admin/places${pe.id ? `/${pe.id}` : ''}`, {
      method: pe.id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) {
      pe.errors = peServerErrors(json);
      peRenderErrors();
      peRenderTabs();
      peShowTab(pe.errors[0].tab);
      return;
    }
    const saved = json.data;
    let msg = pe.id ? 'Place saved' : 'Place created as a draft';
    if (then) {
      await api(`/admin/places/${saved.id}/${then}`, { method: 'POST', body: '{}' });
      msg = then === 'publish' ? 'Saved and published. The app can now show it' : 'Saved and submitted for review';
    }
    pe.dirty = false;
    $('place-modal').classList.add('hidden');
    showToast(msg);
    loadPlaces();
    if (typeof refreshBrowse === 'function') refreshBrowse();
    if (pe.report && pe.report.status === 'OPEN') {
      const report = pe.report;
      pe.report = null;
      openReportCloseModal(report, 'RESOLVED');
    }
  } catch (err) {
    showToast(err.message, true);
  } finally {
    pe.saving = false;
    document.querySelectorAll('.pe-footer-actions button').forEach((b) => (b.disabled = false));
  }
}

function peClose() {
  if (pe.dirty && !confirm('Close without saving your changes?')) return;
  pe.dirty = false;
  pe.report = null;
  $('place-modal').classList.add('hidden');
}

// ==================== EVENTS ====================

$('pe-tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pe-tab]');
  if (btn) peShowTab(btn.dataset.peTab);
});
$('pe-errors').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pe-tab]');
  if (btn) peShowTab(btn.dataset.peTab);
});
$('close-place-modal').addEventListener('click', peClose);
$('pe-save').addEventListener('click', () => peSave());
$('pe-save-submit').addEventListener('click', () => peSave('submit'));
$('pe-save-publish').addEventListener('click', () => peSave('publish'));
$('pe-verify').addEventListener('click', async () => {
  if (!pe.place) return;
  if (pe.dirty && !confirm('You have unsaved changes. Mark as verified anyway? The changes stay in the form until you save.')) return;
  const btn = $('pe-verify');
  btn.disabled = true;
  try {
    const res = await api(`/admin/places/${pe.place.id}/verify`, { method: 'POST', body: '{}' });
    pe.place.lastVerifiedAt = res.data.lastVerifiedAt;
    const state = pe.place.publishState || 'DRAFT';
    $('pe-subtitle').innerHTML = `${publishStateBadge(state)} <span>${escapeHtml(pe.place.slug)}</span> · verified ${escapeHtml(new Date(pe.place.lastVerifiedAt).toLocaleDateString())}`;
    showToast('Marked as verified today');
    loadPlaces();
    if (typeof refreshBrowse === 'function') refreshBrowse();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
  }
});
$('place-form').addEventListener('submit', (e) => e.preventDefault());

const panels = $('pe-panels');

panels.addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset.bind) {
    let v = t.value;
    if (t.dataset.type === 'number') v = v === '' ? '' : Number(v);
    peSet(t.dataset.bind, v);
    if (t.dataset.bind === 'basic.name' && !pe.id) {
      pe.form.basic.slug = slugify(t.value);
      const slug = document.querySelector('[data-bind="basic.slug"]');
      if (slug) slug.value = pe.form.basic.slug;
    }
    const counter = document.querySelector(`[data-count-for="${t.dataset.bind}"]`);
    if (counter) counter.textContent = `${t.value.length}/200`;
    if (t.classList.contains('pe-required') || /\.credit$/.test(t.dataset.bind)) {
      t.classList.toggle('pe-required', !t.value.trim());
    }
    const tab = t.closest('.pe-panel')?.id.replace('pe-panel-', '');
    if (tab) peClearErrors(tab);
    peRenderTabs();
  }
});

panels.addEventListener('change', (e) => {
  const t = e.target;
  const panel = t.closest('.pe-panel')?.id.replace('pe-panel-', '');
  if (t.dataset.bind && t.tagName === 'SELECT') {
    peSet(t.dataset.bind, t.value);
    if (t.dataset.rerender) peRenderPanel(t.dataset.rerender);
    if (t.dataset.bind === 'basic.destinationId' && pe.map && pe.form.location.latitude == null) {
      const d = peDest();
      if (d) pe.map.setView([d.latitude, d.longitude], 12);
    }
  }
  if (t.dataset.list) {
    const list = peGet(t.dataset.list);
    const v = t.dataset.type === 'number' ? Number(t.value) : t.value;
    const i = list.indexOf(v);
    if (t.checked && i < 0) list.push(v);
    if (!t.checked && i >= 0) list.splice(i, 1);
    pe.dirty = true;
    peRenderPanel(panel);
  }
  if (t.dataset.dayClosed) {
    const day = pe.form.hours.weekly[t.dataset.dayClosed];
    day.closed = t.checked;
    if (t.checked) day.periods = [];
    pe.dirty = true;
    peRenderPanel('hours');
  }
  if (t.dataset.specialClosed !== undefined) {
    const s = pe.form.hours.specialDays[+t.dataset.specialClosed];
    s.closed = t.checked;
    if (t.checked) s.periods = [];
    else if (!s.periods.length) s.periods.push({ open: '09:00', close: '17:00' });
    pe.dirty = true;
    peRenderPanel('hours');
  }
  if (t.dataset.mediaCover !== undefined) {
    pe.form.media.forEach((m, i) => (m.isCover = i === +t.dataset.mediaCover));
    pe.dirty = true;
    peRenderPanel('media');
  }
  if (t.id === 'pe-file') peUploadFiles(t.files);
  if (t.dataset.fetchField) {
    pe.fetch.picks[t.dataset.fetchField] = t.checked;
    const apply = $('pe-fetch-apply');
    if (apply) apply.disabled = !Object.values(pe.fetch.picks).some(Boolean);
    return;
  }
  if (panel) peRenderTabs();
});

panels.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const ds = b.dataset;
  const panel = b.closest('.pe-panel')?.id.replace('pe-panel-', '');
  if (ds.periodAdd) {
    const list = peGet(ds.periodAdd);
    const last = list[list.length - 1];
    list.push(last ? { open: last.close, close: '' } : { open: '09:00', close: '17:00' });
  } else if (ds.periodRemove) {
    peGet(ds.periodRemove).splice(+ds.index, 1);
  } else if (ds.copyDay) {
    const src = pe.form.hours.weekly[ds.copyDay];
    PE_DAYS.forEach((d) => {
      pe.form.hours.weekly[d] = { closed: src.closed, periods: src.periods.map((p) => ({ ...p })) };
    });
    showToast(`${peEnumLabel('days', ds.copyDay)} hours copied to every day`);
  } else if (b.id === 'pe-special-add') {
    pe.form.hours.specialDays.push({ date: '', closed: true, periods: [], note: '' });
  } else if (ds.specialRemove !== undefined) {
    pe.form.hours.specialDays.splice(+ds.specialRemove, 1);
  } else if (ds.feeMode) {
    pe.form.fee.mode = ds.feeMode;
    if (ds.feeMode === 'paid' && !pe.form.fee.prices.length) {
      pe.form.fee.prices.push({ label: 'Adult', amount: '', currency: (peDest()?.localCurrency || 'USD').toUpperCase() });
    }
  } else if (ds.priceAdd !== undefined) {
    pe.form.fee.prices.push({ label: '', amount: '', currency: (peDest()?.localCurrency || 'USD').toUpperCase() });
  } else if (ds.rowRemove) {
    peGet(ds.rowRemove).splice(+ds.index, 1);
  } else if (ds.textAdd) {
    peGet(ds.textAdd).push('');
  } else if (ds.mediaRemove !== undefined) {
    const [removed] = pe.form.media.splice(+ds.mediaRemove, 1);
    if (removed?.isCover && pe.form.media[0]) pe.form.media[0].isCover = true;
  } else if (ds.mediaMove !== undefined) {
    peMoveMedia(+ds.mediaMove, +ds.mediaMove + +ds.dir);
    return;
  } else if (b.id === 'pe-media-url-add') {
    peAddMediaUrl();
    return;
  } else if (b.id === 'pe-map-find') {
    const q = $('pe-map-q').value.trim() || pe.form.location.address.trim();
    if (q) peGeocode(q);
    return;
  } else if (b.id === 'pe-map-fill') {
    peReverseGeocode();
    return;
  } else if (b.id === 'pe-fetch-btn') {
    peFetchSearch();
    return;
  } else if (ds.fetchPick !== undefined) {
    peFetchDetails(pe.fetch.results[+ds.fetchPick]);
    return;
  } else if (b.id === 'pe-fetch-apply') {
    peFetchApply();
    return;
  } else if (b.id === 'pe-fetch-cancel') {
    pe.fetch = { step: 'idle' };
    peRenderFetch();
    return;
  } else if (b.classList.contains('pe-map-result')) {
    peSetPin(Number(ds.lat), Number(ds.lon), true);
    if (!pe.form.location.address.trim()) {
      peSet('location.address', ds.name);
      document.querySelector('[data-bind="location.address"]').value = ds.name;
    }
    $('pe-map-results').innerHTML = '';
    return;
  } else {
    return;
  }
  pe.dirty = true;
  peRenderPanel(panel);
  // Focus the new text row so typing can start right away.
  if (ds.textAdd || ds.priceAdd !== undefined) {
    const inputs = $(`pe-panel-${panel}`).querySelectorAll(`[data-bind^="${ds.textAdd || 'fee.prices'}."]`);
    inputs[inputs.length - (ds.textAdd ? 1 : 3)]?.focus();
  }
  peRenderTabs();
});

panels.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'pe-map-q') {
    e.preventDefault();
    $('pe-map-find').click();
  } else if (e.target.id === 'pe-media-url') {
    e.preventDefault();
    peAddMediaUrl();
  } else if (e.target.tagName === 'INPUT') {
    e.preventDefault(); // Enter must not submit or close the editor
  }
});

// Drag & drop: files onto the drop zone, cards to reorder.
let peDragFrom = null;
panels.addEventListener('dragstart', (e) => {
  const card = e.target.closest?.('[data-media-index]');
  if (!card) return;
  peDragFrom = +card.dataset.mediaIndex;
  card.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', String(peDragFrom));
});
panels.addEventListener('dragend', (e) => {
  e.target.closest?.('[data-media-index]')?.classList.remove('dragging');
  document.querySelectorAll('.pe-media-card.drop-target').forEach((c) => c.classList.remove('drop-target'));
  peDragFrom = null;
});
panels.addEventListener('dragover', (e) => {
  const card = e.target.closest?.('[data-media-index]');
  const drop = e.target.closest?.('#pe-drop');
  if ((card && peDragFrom !== null) || (drop && e.dataTransfer.types.includes('Files'))) {
    e.preventDefault();
    document.querySelectorAll('.pe-media-card.drop-target').forEach((c) => c !== card && c.classList.remove('drop-target'));
    card?.classList.add('drop-target');
    drop?.classList.add('dragover');
  }
});
panels.addEventListener('dragleave', (e) => {
  e.target.closest?.('#pe-drop')?.classList.remove('dragover');
});
panels.addEventListener('drop', (e) => {
  const card = e.target.closest?.('[data-media-index]');
  const drop = e.target.closest?.('#pe-drop');
  if (drop && e.dataTransfer.files.length) {
    e.preventDefault();
    drop.classList.remove('dragover');
    peUploadFiles(e.dataTransfer.files);
  } else if (card && peDragFrom !== null) {
    e.preventDefault();
    peMoveMedia(peDragFrom, +card.dataset.mediaIndex);
  }
});
