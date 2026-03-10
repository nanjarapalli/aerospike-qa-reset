'use strict';

// --- State ────────────────────────────────────────────────────────────────────

const state = {
  status: null,
  datasets: [],
  backups: [],
  history: [],
  progress: null,
  pollingId: null,
  pollingActive: false,
};

// --- API client ───────────────────────────────────────────────────────────────

async function api(method, path, body) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(path, opts);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

// --- Tab switching ────────────────────────────────────────────────────────────

function switchTab(name) {
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
  const panel = document.getElementById(`tab-${name}`);
  if (panel) panel.classList.add('active');
  const btn = document.querySelector(`.tab-btn[data-tab="${name}"]`);
  if (btn) btn.classList.add('active');
  localStorage.setItem('activeTab', name);
}

// --- Polling ──────────────────────────────────────────────────────────────────

function startPolling() {
  if (state.pollingActive) return;
  state.pollingActive = true;
  poll();
}

function stopPolling() {
  state.pollingActive = false;
  if (state.pollingId) clearTimeout(state.pollingId);
}

async function poll() {
  if (!state.pollingActive) return;
  try {
    await refreshProgress();
    await refreshStatus();
  } catch (e) {
    logLine('warn', `Poll error: ${e.message}`);
  }
  state.pollingId = setTimeout(poll, 2000);
}

// --- Loaders ──────────────────────────────────────────────────────────────────

async function refreshStatus() {
  const data = await api('GET', '/status');
  state.status = data;
  renderStatus(data);
}

async function refreshProgress() {
  const data = await api('GET', '/progress');
  state.progress = data;
  renderProgress(data);

  if (data.status === 'running') {
    document.getElementById('btn-reset').disabled = true;
  } else {
    document.getElementById('btn-reset').disabled = false;
  }
}

async function refreshDatasets() {
  const data = await api('GET', '/datasets');
  state.datasets = data.datasets || [];
  state.backups = data.backups || [];
  populateDatasetSelect();
  renderBackupList(state.backups);
}

async function refreshHistory() {
  const data = await api('GET', '/history');
  state.history = data.history || [];
  renderHistory(state.history);
}

async function refreshAll() {
  toast('Refreshing...', 'info');
  await Promise.all([refreshStatus(), refreshProgress(), refreshDatasets(), refreshHistory()]);
}

// --- Renderers ────────────────────────────────────────────────────────────────

function renderStatus(data) {
  set('stat-mode',    data.mode || '--');
  set('stat-dataset', data.dataset || '--');
  set('stat-ns',      data.namespace || '--');
  set('stat-last',    data.lastResetTime ? fmtDate(data.lastResetTime) : '--');

  const statusBadge = document.getElementById('stat-status-badge');
  const statusMap = {
    idle:      { cls: 'badge-blue',   label: 'Idle' },
    running:   { cls: 'badge-yellow', label: 'Running' },
    completed: { cls: 'badge-green',  label: 'Completed' },
    failed:    { cls: 'badge-red',    label: 'Failed' },
  };
  const s = statusMap[data.status] || { cls: 'badge-blue', label: data.status || 'Unknown' };
  statusBadge.className = `badge ${s.cls}`;
  statusBadge.innerHTML = `<span class="dot"></span> ${s.label}`;

  const connBadge = document.getElementById('stat-aerospike-badge');
  connBadge.textContent = data.mockMode ? 'Mock' : `${data.aerospikeHost}:${data.aerospikePort}`;
  connBadge.className = 'badge ' + (data.mockMode ? 'badge-yellow' : 'badge-green');
}

function renderProgress(data) {
  const pct = Math.min(100, Math.max(0, data.percent || 0));
  document.getElementById('progress-fill').style.width = `${pct}%`;
  document.getElementById('progress-pct').textContent = `${pct}%`;
  set('progress-records', fmtNum(data.recordsProcessed || 0));
  set('progress-total',   data.totalRecords > 0 ? fmtNum(data.totalRecords) : '--');
  set('progress-mode',    data.mode || '--');
  set('progress-dataset', data.dataset || '--');
}

function renderHistory(history) {
  const tbody = document.getElementById('history-body');
  if (!history || history.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No resets yet</td></tr>`;
    return;
  }

  tbody.innerHTML = history.map((row) => {
    const statusCls = row.status === 'success' ? 'badge-green' : 'badge-red';
    return `<tr>
      <td class="mono">${fmtDate(row.time)}</td>
      <td>${esc(row.dataset)}</td>
      <td>${esc(row.mode)}</td>
      <td>${esc(row.namespace || '--')}</td>
      <td class="mono">${fmtNum(row.recordsProcessed || 0)}</td>
      <td>${row.durationSeconds}s</td>
      <td><span class="badge ${statusCls}">${row.status}</span></td>
    </tr>`;
  }).join('');
}

function populateDatasetSelect() {
  const datasetSel = document.getElementById('sel-dataset');
  datasetSel.innerHTML = state.datasets.length
    ? state.datasets.map((d) => `<option value="${esc(d.name)}">${esc(d.name)} (${d.totalFiles} sets)</option>`).join('')
    : `<option value="">-- No datasets found --</option>`;

  populateBrowserSetSelect();
}

function renderBackupList(backups) {
  const tbody = document.getElementById('backup-list-body');
  if (!backups || backups.length === 0) {
    tbody.innerHTML = `<tr><td colspan="2" class="empty-state">No snapshots yet</td></tr>`;
    return;
  }
  tbody.innerHTML = backups.map((name) => `
    <tr>
      <td class="mono">${esc(name)}</td>
      <td style="display:flex;gap:6px;padding:8px 16px">
        <a class="btn btn-ghost" style="padding:4px 12px;font-size:.8rem;text-decoration:none"
          href="/backup/${encodeURIComponent(name)}/download" download="${esc(name)}.json">
          &#8681; Download
        </a>
        <button class="btn btn-ghost restore-btn" style="padding:4px 12px;font-size:.8rem"
          data-name="${esc(name)}">&#8635; Restore</button>
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('.restore-btn').forEach((btn) => {
    btn.addEventListener('click', () => restoreFromBackup(btn.dataset.name));
  });
}

function populateBrowserSetSelect() {
  const sel = document.getElementById('browser-set');
  const sets = [];
  for (const d of state.datasets) {
    for (const s of (d.sets || [])) {
      if (!sets.includes(s)) sets.push(s);
    }
  }
  const current = sel.value;
  sel.innerHTML = sets.length
    ? sets.map((s) => `<option value="${esc(s)}"${s === current ? ' selected' : ''}>${esc(s)}</option>`).join('')
    : `<option value="">-- run a reset first --</option>`;
}

// --- Data browser ─────────────────────────────────────────────────────────────

async function browseData() {
  const namespace = document.getElementById('browser-namespace').value.trim() || 'test';
  const setName   = document.getElementById('browser-set').value;
  const limit     = Math.min(parseInt(document.getElementById('browser-limit').value, 10) || 20, 100);

  if (!setName) { toast('Select a set first', 'error'); return; }

  browserState.namespace = namespace;
  browserState.set = setName;

  const btn = document.getElementById('btn-browse');
  btn.disabled = true;
  btn.textContent = 'Loading...';
  document.getElementById('browser-meta').textContent = '';

  try {
    const data = await api('GET', `/sample?namespace=${encodeURIComponent(namespace)}&set=${encodeURIComponent(setName)}&limit=${limit}`);
    renderBrowserTable(data.records || []);
    document.getElementById('browser-meta').textContent =
      `Showing ${data.count} record${data.count !== 1 ? 's' : ''} from ${namespace}.${setName}`;
  } catch (e) {
    toast(`Browse failed: ${e.message}`, 'error');
    document.getElementById('browser-meta').textContent = `Error: ${e.message}`;
  } finally {
    btn.disabled = false;
    btn.innerHTML = '&#128269; Browse';
  }
}

// --- Browser state ────────────────────────────────────────────────────────────

const browserState = { namespace: 'test', set: '', records: [] };

function renderBrowserTable(records) {
  const wrap  = document.getElementById('browser-wrap');
  const thead = document.getElementById('browser-thead');
  const tbody = document.getElementById('browser-tbody');

  browserState.records = records;

  if (!records.length) {
    thead.innerHTML = '';
    tbody.innerHTML = `<tr><td class="empty-state" colspan="1">No records found</td></tr>`;
    wrap.style.display = '';
    return;
  }

  // Collect all column names from all records (union), _key first then id
  const cols = [];
  for (const rec of records) {
    for (const k of Object.keys(rec)) {
      if (!cols.includes(k)) cols.push(k);
    }
  }
  ['id', '_key'].reverse().forEach((k) => {
    const i = cols.indexOf(k);
    if (i > 0) { cols.splice(i, 1); cols.unshift(k); }
  });

  thead.innerHTML = `<tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}<th></th></tr>`;

  tbody.innerHTML = records.map((rec, idx) => {
    const cells = cols.map((c) => {
      const v = rec[c];
      const display = v === undefined ? '' : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
      return `<td class="mono">${esc(display)}</td>`;
    }).join('');
    return `<tr>${cells}<td><button class="btn btn-ghost edit-btn" style="padding:4px 10px;font-size:.75rem" data-idx="${idx}">Edit</button></td></tr>`;
  }).join('');

  tbody.querySelectorAll('.edit-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rec = records[parseInt(btn.dataset.idx, 10)];
      openEditModal(rec);
    });
  });

  wrap.style.display = '';
}

// --- Edit modal ───────────────────────────────────────────────────────────────

const editState = { key: null, originalTypes: {} };

function openEditModal(rec) {
  const key = rec._key ?? rec.id ?? null;
  editState.key = key;
  editState.originalTypes = {};

  document.getElementById('modal-subtitle').textContent =
    `${browserState.namespace}.${browserState.set}  |  key: ${key ?? '(no key)'}`;

  const tbody = document.getElementById('modal-fields-body');
  const bins = Object.entries(rec).filter(([k]) => k !== '_key');

  tbody.innerHTML = bins.map(([field, val]) => {
    const type = val === null ? 'null' : Array.isArray(val) ? 'array' : typeof val;
    editState.originalTypes[field] = type;

    let input;
    if (type === 'boolean') {
      input = `<input type="checkbox" data-field="${esc(field)}" ${val ? 'checked' : ''} />`;
    } else if (type === 'object' || type === 'array') {
      input = `<textarea rows="2" data-field="${esc(field)}">${esc(JSON.stringify(val, null, 2))}</textarea>`;
    } else if (type === 'null') {
      input = `<span class="field-readonly">null</span><input type="hidden" data-field="${esc(field)}" value="null" />`;
    } else {
      input = `<input type="text" data-field="${esc(field)}" value="${esc(String(val))}" />`;
    }

    return `<tr>
      <td class="field-name">${esc(field)}</td>
      <td>${input}</td>
      <td class="field-type">${esc(type)}</td>
    </tr>`;
  }).join('');

  document.getElementById('edit-modal').classList.add('open');
}

function closeEditModal() {
  document.getElementById('edit-modal').classList.remove('open');
}

async function saveEdit() {
  const ns  = browserState.namespace;
  const set = browserState.set;
  const key = editState.key;

  if (!key) { toast('Cannot save: record has no key', 'error'); return; }

  const bins = {};
  document.querySelectorAll('#modal-fields-body [data-field]').forEach((el) => {
    const field = el.dataset.field;
    const type  = editState.originalTypes[field];
    let val;
    if (el.type === 'checkbox') {
      val = el.checked;
    } else if (type === 'number') {
      val = el.value === '' ? null : Number(el.value);
    } else if (type === 'object' || type === 'array') {
      try { val = JSON.parse(el.value); } catch { val = el.value; }
    } else if (type === 'null') {
      val = null;
    } else {
      val = el.value;
    }
    bins[field] = val;
  });

  const saveBtn = document.getElementById('modal-save');
  saveBtn.disabled = true;
  saveBtn.textContent = 'Saving...';

  try {
    await api('PUT', '/record', { namespace: ns, set, key, bins });
    toast(`Record "${key}" updated`, 'success');
    closeEditModal();
    browseData();
  } catch (e) {
    toast(`Save failed: ${e.message}`, 'error');
  } finally {
    saveBtn.disabled = false;
    saveBtn.innerHTML = '&#10003; Save';
  }
}

// --- Upload helpers ───────────────────────────────────────────────────────────

function readFileAsJson(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try { resolve(JSON.parse(e.target.result)); }
      catch { reject(new Error('File is not valid JSON')); }
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsText(file);
  });
}

async function uploadBackup() {
  const fileInput = document.getElementById('backup-upload-file');
  const file = fileInput.files[0];
  if (!file) { toast('Choose a file first', 'error'); return; }

  const btn = document.getElementById('btn-upload-backup');
  btn.disabled = true;
  btn.textContent = 'Uploading...';

  try {
    const data = await readFileAsJson(file);
    if (data.type !== 'aerospike-qa-backup' || !data.snapshot || !data.sets) {
      throw new Error('Not a valid backup file (missing type/snapshot/sets)');
    }
    await api('POST', '/backup/upload', { snapshot: data.snapshot, sets: data.sets });
    toast(`Snapshot "${data.snapshot}" uploaded`, 'success');
    logLine('ok', `Backup uploaded: ${data.snapshot}`);
    fileInput.value = '';
    document.getElementById('backup-upload-filename').textContent = 'No file chosen';
    await refreshDatasets();
  } catch (e) {
    toast(`Upload failed: ${e.message}`, 'error');
    logLine('error', e.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = '&#8679; Upload';
  }
}

async function uploadDataset() {
  const fileInput = document.getElementById('dataset-upload-file');
  const file = fileInput.files[0];
  if (!file) { toast('Choose a file first', 'error'); return; }

  const btn = document.getElementById('btn-upload-dataset');
  btn.disabled = true;
  btn.textContent = 'Uploading...';

  try {
    const data = await readFileAsJson(file);
    if (!data.name || !data.sets) {
      throw new Error('Not a valid dataset file (missing name/sets)');
    }
    await api('POST', '/datasets/upload', { name: data.name, sets: data.sets });
    toast(`Dataset "${data.name}" uploaded`, 'success');
    logLine('ok', `Dataset uploaded: ${data.name}`);
    fileInput.value = '';
    document.getElementById('dataset-upload-filename').textContent = 'No file chosen';
    await refreshDatasets();
  } catch (e) {
    toast(`Upload failed: ${e.message}`, 'error');
    logLine('error', e.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = '&#8679; Upload';
  }
}

// --- Backup actions ───────────────────────────────────────────────────────────

async function createBackup() {
  const namespace    = document.getElementById('backup-namespace').value.trim() || 'test';
  const snapshotName = document.getElementById('backup-name').value.trim();

  if (!snapshotName) { toast('Enter a snapshot name', 'error'); return; }

  const btn = document.getElementById('btn-create-backup');
  btn.disabled = true;
  btn.textContent = 'Creating...';
  logLine('info', `Creating snapshot: ${snapshotName} (namespace: ${namespace})`);

  try {
    await api('POST', '/backup', { namespace, snapshotName });
    toast(`Snapshot "${snapshotName}" started`, 'success');
    logLine('ok', 'Snapshot accepted by server');
    document.getElementById('backup-name').value = '';
    setTimeout(refreshDatasets, 1500);
  } catch (e) {
    toast(`Backup failed: ${e.message}`, 'error');
    logLine('error', e.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = '&#128190; Create Snapshot';
  }
}

async function restoreFromBackup(snapshotName) {
  const namespace = document.getElementById('backup-namespace').value.trim() || 'test';

  logLine('info', `Restoring snapshot: ${snapshotName} (namespace: ${namespace})`);

  try {
    const res = await api('POST', '/reset', { dataset: snapshotName, mode: 'backup', namespace });
    toast(`Restore started: ${res.dataset}`, 'success');
    logLine('ok', 'Restore accepted by server');
    switchTab('dashboard');
    startPolling();
  } catch (e) {
    toast(`Restore failed: ${e.message}`, 'error');
    logLine('error', e.message);
  }
}

// --- JSON reset action ────────────────────────────────────────────────────────

async function triggerReset() {
  const dataset = document.getElementById('sel-dataset').value;
  const ns      = document.getElementById('inp-namespace').value.trim() || undefined;

  if (!dataset) { toast('Please select a dataset', 'error'); return; }

  logLine('info', `Triggering reset: dataset=${dataset} ns=${ns || 'default'}`);

  try {
    const res = await api('POST', '/reset', { dataset, mode: 'json', namespace: ns });
    toast(`Reset started: ${res.dataset} [json]`, 'success');
    logLine('ok', 'Reset accepted by server');
    startPolling();
  } catch (e) {
    toast(`Reset failed: ${e.message}`, 'error');
    logLine('error', e.message);
  }
}

// --- Utilities ────────────────────────────────────────────────────────────────

function set(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(n) {
  return Number(n).toLocaleString();
}

function fmtDate(iso) {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

let logLineCount = 0;

function logLine(level, msg) {
  const console = document.getElementById('log-console');
  if (!console) return;
  const ts   = new Date().toTimeString().slice(0, 8);
  const cls  = { info: 'log-line-info', ok: 'log-line-ok', warn: 'log-line-warn', error: 'log-line-error' }[level] || '';
  const line = document.createElement('div');
  line.className = cls;
  line.textContent = `[${ts}] ${msg}`;
  console.appendChild(line);
  console.scrollTop = console.scrollHeight;
  if (++logLineCount > 200) console.firstChild?.remove();
}

// --- Toast ────────────────────────────────────────────────────────────────────

function toast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

// --- Wiring ───────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  // Tab navigation
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Restore last active tab
  const savedTab = localStorage.getItem('activeTab');
  if (savedTab) switchTab(savedTab);

  // Dashboard buttons
  document.getElementById('btn-reset').addEventListener('click', triggerReset);
  document.getElementById('btn-refresh').addEventListener('click', refreshAll);

  // Browser buttons
  document.getElementById('btn-browse').addEventListener('click', browseData);

  // Backup buttons
  document.getElementById('btn-create-backup').addEventListener('click', createBackup);
  document.getElementById('btn-upload-backup').addEventListener('click', uploadBackup);
  document.getElementById('backup-upload-file').addEventListener('change', (e) => {
    const f = e.target.files[0];
    document.getElementById('backup-upload-filename').textContent = f ? f.name : 'No file chosen';
  });

  // Dataset upload
  document.getElementById('btn-upload-dataset').addEventListener('click', uploadDataset);
  document.getElementById('dataset-upload-file').addEventListener('change', (e) => {
    const f = e.target.files[0];
    document.getElementById('dataset-upload-filename').textContent = f ? f.name : 'No file chosen';
  });

  // History buttons
  document.getElementById('btn-clear-history').addEventListener('click', async () => {
    if (!confirm('Clear all reset history?')) return;
    try {
      await api('DELETE', '/history');
      state.history = [];
      renderHistory([]);
      toast('History cleared', 'success');
    } catch (e) {
      toast(`Failed to clear history: ${e.message}`, 'error');
    }
  });

  // Edit modal
  document.getElementById('modal-close').addEventListener('click', closeEditModal);
  document.getElementById('modal-cancel').addEventListener('click', closeEditModal);
  document.getElementById('modal-save').addEventListener('click', saveEdit);
  document.getElementById('edit-modal').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeEditModal();
  });

  // Initial load
  refreshAll().catch(console.error);
  startPolling();

  logLine('info', 'Dashboard initialised -- polling every 2s');
});
