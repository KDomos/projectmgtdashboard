const STORAGE_KEY = 'emmanuel_workspace_v1';
const OUTBOX_KEY = 'emmanuel_workspace_outbox_v1';
const SUPABASE_CONFIG_KEY = 'emmanuel_workspace_supabase_config_v1';
const SUPABASE_SESSION_KEY = 'emmanuel_workspace_supabase_session_v1';
const SYNC_INTERVAL_MS = 3 * 60 * 1000;

const DEFAULT_STATE = {
  profile: { name: 'Kibet Emmanuel', role: 'Admin • Product Manager', email: 'emmanuel@workspace.local' },
  admin: {
    roleMode: 'Super Admin',
    allowDeleteProjects: true,
    allowDeleteStructures: true,
    allowMemberRoleEdits: true,
    allowExportBackup: true,
    requireDeleteConfirm: true,
    auditLog: []
  },
  activeView: 'dashboard',
  selectedDay: 14,
  timelineRange: 'This Month',
  darkMode: false,
  structuresTab: 'workers',
  facilities: [],
  projects: [],
  tasks: [],
  events: [],
  team: [],
  structures: [],
  documents: [],
  timeLogs: []
};

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: '🏠' },
  { id: 'projects', label: 'Projects', icon: '📁' },
  { id: 'archives', label: 'Archives', icon: '🗄️' },
  { id: 'tasks', label: 'Activities', icon: '📌' },
  { id: 'kanban', label: 'Kanban', icon: '📋' },
  { id: 'calendar', label: 'Calendar', icon: '📅' },
  { id: 'reports', label: 'Reports', icon: '📊' },
  { id: 'team', label: 'Team', icon: '👥' },
  { id: 'structures', label: 'My Structures', icon: '🏗️' },
  { id: 'documents', label: 'Documents', icon: '📄' },
  { id: 'settings', label: 'Settings', icon: '⚙️' }
];

const AVATAR_COLORS = ['#2563EB', '#4F46E5', '#0D9488', '#D97706', '#7C3AED', '#DB2777'];

let state = loadState();
let searchQuery = '';
let charts = {};
let timerInterval = null;
let timerSeconds = 0;
let syncInProgress = false;
let outboxReadable = true;
let syncErrorMessage = '';

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(DEFAULT_STATE),
        ...parsed,
        profile: { ...DEFAULT_STATE.profile, ...(parsed.profile || {}) },
        admin: { ...DEFAULT_STATE.admin, ...(parsed.admin || {}) }
      };
    }
  } catch (e) {}
  return structuredClone(DEFAULT_STATE);
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  try {
    queueSync();
  } catch (error) {
    reportSyncError(error, 'Saving the sync queue');
  }
}

function logAudit(action) {
  state.admin.auditLog.unshift({
    id: uid('aud'),
    action,
    actor: state.profile.name,
    time: new Date().toISOString().replace('T', ' ').slice(0, 16)
  });
  state.admin.auditLog = state.admin.auditLog.slice(0, 25);
}

function uid(prefix) {
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function loadOutbox() {
  const raw = localStorage.getItem(OUTBOX_KEY);
  if (!raw) return [];
  try {
    const queue = JSON.parse(raw);
    if (!Array.isArray(queue) || queue.some(item =>
      !item || typeof item.id !== 'string' || typeof item.updatedAt !== 'string' ||
      item.synced !== false || !item.payload || typeof item.payload !== 'object'
    )) {
      throw new Error('The saved outbox has an invalid format');
    }
    return queue;
  } catch (error) {
    outboxReadable = false;
    reportSyncError(error, 'Reading the sync queue');
    return [];
  }
}

function saveOutbox(queue) {
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(queue));
  updateSyncStatus();
}

function loadSyncConfig() {
  const raw = localStorage.getItem(SUPABASE_CONFIG_KEY);
  if (!raw) return { projectUrl: '', anonKey: '' };
  try {
    const config = JSON.parse(raw);
    return {
      projectUrl: String(config.projectUrl || ''),
      anonKey: String(config.anonKey || '')
    };
  } catch (error) {
    reportSyncError(error, 'Reading Supabase settings');
    return { projectUrl: '', anonKey: '' };
  }
}

function loadSyncSession() {
  const raw = localStorage.getItem(SUPABASE_SESSION_KEY);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw);
    return session && session.access_token && session.user && session.user.id ? session : null;
  } catch (error) {
    reportSyncError(error, 'Reading the sign-in session');
    return null;
  }
}

function queueSync(reason = 'state_update') {
  if (!outboxReadable) return;
  const queue = loadOutbox();
  if (!outboxReadable) return;
  const entry = {
    id: uid('sync'),
    reason,
    updatedAt: new Date().toISOString(),
    synced: false,
    payload: structuredClone(state)
  };
  saveOutbox([...queue, entry].filter(item => item.synced === false).slice(-1));
  if (navigator.onLine) void flushOutbox();
}

function hasWorkspaceData(workspace = state) {
  return ['projects', 'tasks', 'facilities', 'structures', 'events', 'team', 'documents', 'timeLogs']
    .some(key => Array.isArray(workspace[key]) && workspace[key].length > 0);
}

function isSecureAppOrigin() {
  return location.protocol === 'https:' ||
    (location.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(location.hostname));
}

function getSyncStatusMessage() {
  if (syncErrorMessage) return syncErrorMessage;
  const pendingCount = loadOutbox().length;
  if (!isSecureAppOrigin()) return `Local storage is active. Cloud sync and offline app caching require HTTPS. ${pendingCount} pending change(s).`;
  if (!navigator.onLine) return `Offline. Changes are saved locally; ${pendingCount} waiting to sync.`;
  const config = loadSyncConfig();
  if (!config.projectUrl || !config.anonKey) return `Local storage is active. Configure Supabase to sync ${pendingCount} pending change(s) across devices.`;
  const session = loadSyncSession();
  if (!session) return `Supabase is configured. Sign in to sync ${pendingCount} pending change(s).`;
  return `Signed in as ${session.user.email || 'your account'}. ${pendingCount} pending change(s).`;
}

function updateSyncStatus() {
  const status = document.getElementById('syncStatus');
  if (status) status.textContent = getSyncStatusMessage();
}

function reportSyncError(error, source) {
  const detail = error instanceof Error ? error.message : String(error);
  syncErrorMessage = `${source} failed: ${detail}. Pending data is retained.`;
  console.error(syncErrorMessage, error);
  updateSyncStatus();
}

async function supabaseRequest(path, options = {}) {
  const config = options.config || loadSyncConfig();
  if (!config.projectUrl || !config.anonKey) throw new Error('Supabase project URL and public key are required');
  const headers = {
    apikey: config.anonKey,
    'Content-Type': 'application/json'
  };
  if (options.session && options.session.access_token) {
    headers.Authorization = `Bearer ${options.session.access_token}`;
  }
  if (options.prefer) headers.Prefer = options.prefer;
  const response = await fetch(`${config.projectUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const raw = await response.text();
  let result = null;
  if (raw) {
    try {
      result = JSON.parse(raw);
    } catch (error) {
      if (response.ok) throw new Error('Supabase returned an unreadable response');
      result = { message: raw.slice(0, 300) };
    }
  }
  if (!response.ok) {
    const error = new Error(result?.message || result?.msg || result?.error_description || `Supabase request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return result;
}

async function refreshSyncSession(config, session) {
  if (!session.expires_at || session.expires_at * 1000 > Date.now() + 60000) return session;
  if (!session.refresh_token) throw new Error('Your sign-in expired. Sign in again to resume syncing.');
  const refreshed = await supabaseRequest('/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    config,
    body: { refresh_token: session.refresh_token }
  });
  if (!refreshed.access_token || !refreshed.refresh_token || !refreshed.user) {
    throw new Error('Supabase did not return a refreshed sign-in session');
  }
  const updated = {
    ...refreshed,
    expires_at: refreshed.expires_at || Math.floor(Date.now() / 1000) + (refreshed.expires_in || 3600)
  };
  localStorage.setItem(SUPABASE_SESSION_KEY, JSON.stringify(updated));
  return updated;
}

function applyRemoteSnapshot(snapshot) {
  if (!snapshot || !snapshot.state || typeof snapshot.state !== 'object' || Array.isArray(snapshot.state)) {
    throw new Error('The cloud workspace snapshot is invalid');
  }
  state = {
    ...structuredClone(DEFAULT_STATE),
    ...snapshot.state,
    activeView: state.activeView,
    profile: { ...DEFAULT_STATE.profile, ...(snapshot.state.profile || {}) },
    admin: { ...DEFAULT_STATE.admin, ...(snapshot.state.admin || {}) },
    lastSyncedAt: snapshot.updated_at
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  renderNav();
  renderCurrentView();
}

async function flushOutbox() {
  if (syncInProgress || !navigator.onLine) {
    updateSyncStatus();
    return;
  }
  const config = loadSyncConfig();
  const savedSession = loadSyncSession();
  if (!config.projectUrl || !config.anonKey || !savedSession) {
    updateSyncStatus();
    return;
  }
  syncInProgress = true;
  try {
    if (!outboxReadable) throw new Error('The local sync queue is unreadable; export a backup before resetting it');
    const session = await refreshSyncSession(config, savedSession);
    const remoteRows = await supabaseRequest(
      `/rest/v1/workspace_snapshots?select=state,updated_at&user_id=eq.${encodeURIComponent(session.user.id)}&limit=1`,
      { config, session }
    );
    const remote = Array.isArray(remoteRows) ? remoteRows[0] : null;
    const queue = loadOutbox();
    const latest = queue.length ? queue[queue.length - 1] : null;

    if (latest && remote) {
      const remoteTime = Date.parse(remote.updated_at);
      const localTime = Date.parse(latest.updatedAt);
      if (!Number.isFinite(localTime)) throw new Error('The queued update timestamp is invalid');
      if (Number.isFinite(remoteTime) && remoteTime > localTime) {
        applyRemoteSnapshot(remote);
        saveOutbox([]);
        syncErrorMessage = '';
        showToast('A newer cloud workspace replaced the pending local snapshot');
        return;
      }
    }

    if (latest) {
      const savedRows = await supabaseRequest('/rest/v1/workspace_snapshots?on_conflict=user_id', {
        method: 'POST',
        config,
        session,
        prefer: 'resolution=merge-duplicates,return=representation',
        body: { user_id: session.user.id, state: latest.payload }
      });
      const savedSnapshot = Array.isArray(savedRows) ? savedRows[0] : null;
      if (!savedSnapshot || !savedSnapshot.updated_at) {
        throw new Error('Supabase did not confirm that the workspace was saved');
      }
      state.lastSyncedAt = savedSnapshot.updated_at;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      saveOutbox(loadOutbox().filter(item => item.id !== latest.id));
      syncErrorMessage = '';
      showToast('Workspace synced to the cloud');
    } else if (remote && (!state.lastSyncedAt || remote.updated_at > state.lastSyncedAt)) {
      applyRemoteSnapshot(remote);
      syncErrorMessage = '';
      showToast('Workspace updated from the cloud');
    } else {
      syncErrorMessage = '';
    }
  } catch (error) {
    if (error.status === 401) localStorage.removeItem(SUPABASE_SESSION_KEY);
    reportSyncError(error, 'Cloud sync');
  } finally {
    syncInProgress = false;
    updateSyncStatus();
  }
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2600);
}

function toggleSidebar(open) {
  document.getElementById('sidebar').classList.toggle('open', open);
  document.getElementById('sidebarBackdrop').classList.toggle('open', open);
}

function handleSearch(val) {
  searchQuery = val.trim().toLowerCase();
  renderCurrentView();
}

function getPendingCount() {
  return state.tasks.filter(t => t.status !== 'done').length;
}

function getInitials(name) {
  const parts = String(name || 'KE').trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function colorForName(name) {
  let hash = 0;
  const s = String(name || '');
  for (let i = 0; i < s.length; i++) hash = s.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function initialsAvatar(name, small = false) {
  const cls = small ? 'initials-avatar-sm' : 'initials-avatar';
  return `<span class="${cls}" style="background:${colorForName(name)};" title="${name}">${getInitials(name)}</span>`;
}

function renderNav() {
  const nav = document.getElementById('navList');
  nav.innerHTML = NAV_ITEMS.map(item => {
    const badge = item.id === 'projects'
      ? getActiveProjects().length
      : item.id === 'archives'
      ? state.projects.filter(p => p.archived).length
      : item.id === 'tasks'
      ? state.tasks.length
      : item.id === 'structures'
      ? state.structures.length
      : '';
    return `<button class="nav-item ${state.activeView === item.id ? 'active' : ''}" onclick="switchView('${item.id}')">
      <span>${item.icon}</span>
      <span>${item.label}</span>
      ${badge !== '' ? `<span class="nav-badge">${badge}</span>` : ''}
    </button>`;
  }).join('');

  document.getElementById('topbarUserName').textContent = state.profile.name;
  document.getElementById('topbarUserRole').textContent = `${state.admin.roleMode} • ${state.profile.role}`;
  const topInitials = document.getElementById('topbarInitials');
  topInitials.textContent = getInitials(state.profile.name);
  topInitials.style.background = colorForName(state.profile.name);
}

function switchView(viewId) {
  state.activeView = viewId;
  saveState();
  toggleSidebar(false);
  renderNav();
  renderCurrentView();
}

function destroyCharts() {
  Object.values(charts).forEach(c => c && c.destroy());
  charts = {};
}

function matchQuery(text) {
  if (!searchQuery) return true;
  return String(text || '').toLowerCase().includes(searchQuery);
}

function getActiveProjects() {
  return state.projects.filter(p => !p.archived);
}

function priorityBadge(p) {
  const cls = p === 'High' ? 'badge-high' : p === 'Medium' ? 'badge-medium' : 'badge-low';
  return `<span class="badge ${cls}">${p}</span>`;
}


function applyTheme() {
  document.body.classList.toggle('dark-mode', Boolean(state.darkMode));
  const btn = document.getElementById('darkModeToggle');
  if (btn) btn.textContent = state.darkMode ? '☀️' : '🌙';
}

function toggleDarkMode() {
  state.darkMode = !state.darkMode;
  saveState();
  applyTheme();
  renderCurrentView();
}


function getActivityProgress(t) {
  const objs = Array.isArray(t.objectives) ? t.objectives : [];
  if (!objs.length) return t.status === 'done' ? 100 : 0;
  const doneCount = objs.filter(o => o.done).length;
  return Math.round((doneCount / objs.length) * 100);
}

function toggleActivityObjective(taskId, idx) {
  const t = state.tasks.find(x => x.id === taskId);
  if (!t) return;
  if (!Array.isArray(t.objectives) || !t.objectives[idx]) return;
  t.objectives[idx].done = !t.objectives[idx].done;
  const pct = getActivityProgress(t);
  t.status = pct === 100 ? 'done' : (pct > 0 ? 'inprogress' : 'todo');
  // Sync parent project progress from its activities
  const proj = state.projects.find(p => p.name === t.project);
  if (proj) {
    const pTasks = state.tasks.filter(x => x.project === proj.name);
    if (pTasks.length) {
      proj.progress = Math.round(pTasks.reduce((acc, x) => acc + getActivityProgress(x), 0) / pTasks.length);
    }
  }
  saveState();
  renderCurrentView();
}

function openWorkerProfileModal(id, isFacility = false) {
  const list = isFacility ? (state.facilities || []) : (state.structures || []);
  const item = list.find(s => s.id === id);
  if (!item) return;

  if (isFacility) {
    const attachedVHTs = (state.structures || []).filter(w => w.facilityId === item.id);
    const completedActivities = state.tasks.filter(
      t => t.status === 'done' && (t.assignee === item.name || t.facilityId === item.id || !t.assignee)
    );

    openModal('info', 'Facility Details', `
      <div style="display:flex;flex-direction:column;gap:8px;font-size:0.88rem;">
        <div><strong>Name:</strong> ${escapeAttr(item.name || '-')}</div>
        <div><strong>Village:</strong> ${escapeAttr(item.village || '-')}</div>
        <div><strong>Parish:</strong> ${escapeAttr(item.parish || '-')}</div>
        <div><strong>Sub County:</strong> ${escapeAttr(item.subCounty || item.location || '-')}</div>
        <div><strong>Name of Incharge:</strong> ${escapeAttr(item.inchargeName || '-')}</div>
        <div><strong>Contact of Incharge:</strong> ${escapeAttr(item.contact || '-')}</div>
        <div>
          <strong>VHTs Attached (${attachedVHTs.length}):</strong>
          <ul style="margin:4px 0 0 18px;">
            ${attachedVHTs.map(w => `<li>${escapeAttr(w.name || 'Unnamed')} (${escapeAttr(w.contact || '-')})</li>`).join('') || '<li style="color:var(--text-muted);">None attached yet</li>'}
          </ul>
        </div>
        <div>
          <strong>Completed Activities (${completedActivities.length}):</strong>
          <ul style="margin:4px 0 0 18px;">
            ${completedActivities.map(a => `<li>${escapeAttr(a.title)} <span style="color:var(--text-muted);">(${escapeAttr(a.project)})</span></li>`).join('') || '<li style="color:var(--text-muted);">None recorded yet</li>'}
          </ul>
        </div>
      </div>
      <div class="modal-actions" style="margin-top:16px;display:flex;gap:8px;justify-content:flex-end;">
        <button class="btn" onclick="openStructureEditModal('${item.id}', true)">Edit Facility</button>
        ${state.admin.allowDeleteStructures ? `<button class="btn btn-danger" onclick="deleteStructureRow('${item.id}', true);closeModal();">Delete</button>` : ''}
        <button class="btn btn-primary" onclick="closeModal()">Close</button>
      </div>
    `);
  } else {
    const facility = (state.facilities || []).find(f => f.id === item.facilityId);
    const completedActivities = state.tasks.filter(
      t => t.status === 'done' && (t.assignee === item.name || !t.assignee)
    );

    openModal('info', 'Extension Worker Profile', `
      <div style="display:flex;flex-direction:column;gap:8px;font-size:0.88rem;">
        <div><strong>Name:</strong> ${escapeAttr(item.name || '-')}</div>
        <div><strong>Attached Facility:</strong> ${escapeAttr(facility ? facility.name : 'Unassigned')}</div>
        <div><strong>Village:</strong> ${escapeAttr(item.village || '-')}</div>
        <div><strong>Parish:</strong> ${escapeAttr(item.parish || '-')}</div>
        <div><strong>Sub County:</strong> ${escapeAttr(item.subCounty || item.location || '-')}</div>
        <div><strong>Contact:</strong> ${escapeAttr(item.contact || '-')}</div>
        <div><strong>Status:</strong> ${escapeAttr(item.status || 'Active')}</div>
        <div>
          <strong>Completed Activities (${completedActivities.length}):</strong>
          <ul style="margin:4px 0 0 18px;">
            ${completedActivities.map(a => `<li>${escapeAttr(a.title)} <span style="color:var(--text-muted);">(${escapeAttr(a.project)})</span></li>`).join('') || '<li style="color:var(--text-muted);">None recorded yet</li>'}
          </ul>
        </div>
      </div>
      <div class="modal-actions" style="margin-top:16px;display:flex;gap:8px;justify-content:flex-end;">
        <button class="btn" onclick="openStructureEditModal('${item.id}', false)">Edit Worker</button>
        ${state.admin.allowDeleteStructures ? `<button class="btn btn-danger" onclick="deleteStructureRow('${item.id}', false);closeModal();">Delete</button>` : ''}
        <button class="btn btn-primary" onclick="closeModal()">Close</button>
      </div>
    `);
  }
}

function renderCurrentView() {
  destroyCharts();
  const root = document.getElementById('contentArea');
  switch (state.activeView) {
    case 'dashboard': root.innerHTML = renderDashboard(); initDashboardCharts(); break;
    case 'projects': root.innerHTML = renderProjects(); break;
    case 'archives': root.innerHTML = renderArchives(); break;
    case 'tasks': root.innerHTML = renderTasks(); break;
    case 'kanban': root.innerHTML = renderKanbanPage(); break;
    case 'calendar': root.innerHTML = renderCalendar(); break;
    case 'time': root.innerHTML = renderTimeTracking(); break;
    case 'reports': root.innerHTML = renderReports(); initReportsCharts(); break;
    case 'team': root.innerHTML = renderTeam(); break;
    case 'structures': root.innerHTML = renderStructures(); break;
    case 'documents': root.innerHTML = renderDocuments(); break;
    case 'settings': root.innerHTML = renderSettings(); break;
  }
}

/* ---------- DASHBOARD ---------- */
function renderDashboard() {
  const done = state.tasks.filter(t => t.status === 'done').length;
  const pending = state.tasks.filter(t => t.status !== 'done').length;
  const filteredTeam = state.team.filter(m => matchQuery(m.name) || matchQuery(m.role));
  const activeProjects = getActiveProjects();
  const filteredProjects = activeProjects.filter(p => matchQuery(p.name) || matchQuery(p.structure));
  const days = [
    { d: 'Mon', n: 12 }, { d: 'Tue', n: 13 }, { d: 'Wed', n: 14 },
    { d: 'Thu', n: 15 }, { d: 'Fri', n: 16 }, { d: 'Sat', n: 17 }, { d: 'Sun', n: 18 }
  ];
  const dayEvents = state.events.filter(e => e.day === state.selectedDay);

  return `
    <div class="page-header">
      <div>
        <h1>Good morning, ${state.profile.name}! 👋</h1>
        <p>Emmanuel Workspace • ${state.structures.length} structures active</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn" onclick="openStructureModal()">+ New Structure</button>
        <button class="btn" onclick="openProjectModal()">+ New Project</button>
        <button class="btn btn-primary" onclick="openTaskModal()">+ New Task</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="card kpi-card">
        <div class="kpi-icon" style="background:#EFF6FF;color:#2563EB;">📁</div>
        <div>
          <div class="kpi-label">Active Projects</div>
          <div class="kpi-value">${activeProjects.length}</div>
          <div class="kpi-sub">Tracked locally</div>
        </div>
      </div>
      <div class="card kpi-card">
        <div class="kpi-icon" style="background:#ECFDF5;color:#10B981;">✅</div>
        <div>
          <div class="kpi-label">Tasks Completed</div>
          <div class="kpi-value">${done}</div>
          <div class="kpi-sub">${state.tasks.length ? Math.round((done/state.tasks.length)*100) : 0}% completion</div>
        </div>
      </div>
      <div class="card kpi-card">
        <div class="kpi-icon" style="background:#FFFBEB;color:#F59E0B;">⏳</div>
        <div>
          <div class="kpi-label">Pending Tasks</div>
          <div class="kpi-value">${pending}</div>
          <div class="kpi-sub" style="color:#F59E0B;">Active queue</div>
        </div>
      </div>
      <div class="card kpi-card">
        <div class="kpi-icon" style="background:#ECFEFF;color:#0891B2;">🏥</div>
        <div>
          <div class="kpi-label">Facilities Onboard</div>
          <div class="kpi-value">${(state.facilities || []).length}</div>
          <div class="kpi-sub">Active sites</div>
        </div>
      </div>
    </div>

    <div class="dashboard-grid-3">
      <div class="card">
        <div class="card-header">
          <h3>Project Progress</h3>
          <button class="link-btn" onclick="switchView('projects')">View All →</button>
        </div>
        ${filteredProjects.slice(0, 4).map(p => `
          <div class="proj-row">
            <div class="proj-row-top">
              <span>${p.name}</span>
              <span>${p.progress}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${p.progress}%;background:${p.color};"></div>
            </div>
          </div>
        `).join('') || '<p style="color:var(--text-muted);font-size:0.85rem;">No matching projects.</p>'}
      </div>

            <div class="card tasks-overview-card">
        <div class="card-header">
          <h3 class="tasks-overview-title">Tasks Overview</h3>
        </div>
        ${(() => {
          const total = state.tasks.length;
          const completed = state.tasks.filter(t => t.status === 'done').length;
          const inProgress = state.tasks.filter(t => t.status === 'inprogress' || t.status === 'review').length;
          const todo = state.tasks.filter(t => t.status === 'todo').length;
          return `
            <div class="donut-center-wrap">
              <canvas id="donutChart"></canvas>
              <div class="donut-center-label">
                <div class="donut-center-num" id="donutTotalNum">${total}</div>
                <div class="donut-center-sub">Total Tasks</div>
              </div>
            </div>
            <div class="tasks-legend-list">
              <div class="tasks-legend-row">
                <span class="tasks-legend-left"><i class="tasks-legend-dot" style="background:#2563EB;"></i>Completed</span>
                <strong class="tasks-legend-val">${completed}</strong>
              </div>
              <div class="tasks-legend-row">
                <span class="tasks-legend-left"><i class="tasks-legend-dot" style="background:#60A5FA;"></i>In Progress</span>
                <strong class="tasks-legend-val">${inProgress}</strong>
              </div>
              <div class="tasks-legend-row">
                <span class="tasks-legend-left"><i class="tasks-legend-dot" style="background:#CBD5E1;"></i>To Do</span>
                <strong class="tasks-legend-val">${todo}</strong>
              </div>
            </div>
          `;
        })()}
      </div>

      <div class="card">
        <div class="card-header">
          <h3>This Week</h3>
          <button class="link-btn" onclick="switchView('calendar')">View Calendar →</button>
        </div>
        <div class="week-strip">
          ${days.map(x => `
            <button class="day-pill ${state.selectedDay === x.n ? 'active' : ''}" onclick="state.selectedDay=${x.n};saveState();renderCurrentView();">
              <span>${x.d}</span><strong>${x.n}</strong>
            </button>
          `).join('')}
        </div>
        <div>
          ${dayEvents.map(e => `
            <div class="event-item">
              <span class="event-dot" style="background:${e.color};"></span>
              <div>
                <strong style="font-size:0.84rem;display:block;">${e.title}</strong>
                <span style="font-size:0.74rem;color:var(--text-muted);">${e.time}</span>
              </div>
            </div>
          `).join('') || '<p style="color:var(--text-muted);font-size:0.82rem;padding:8px 0;">No events on day ' + state.selectedDay + '.</p>'}
        </div>
      </div>
    </div>

        <div class="timeline-deadlines-row">
      <div class="card timeline-wide-card">
        <div class="card-header">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <h3>Project Timeline</h3>
            <span class="snapshot-chip">Snapshot: ${activeProjects.filter(p => p.progress >= 50).length}/${activeProjects.length} on track</span>
          </div>
          <div class="timeline-header-controls">
            <select class="timeline-select" onchange="state.timelineRange=this.value;saveState();renderCurrentView();">
              <option value="This Month" ${state.timelineRange === 'This Month' ? 'selected' : ''}>This Month</option>
              <option value="Next 30 Days" ${state.timelineRange === 'Next 30 Days' ? 'selected' : ''}>Next 30 Days</option>
              <option value="Q1 Overview" ${state.timelineRange === 'Q1 Overview' ? 'selected' : ''}>Q1 Overview</option>
              <option value="Q2 (Future)" ${state.timelineRange === 'Q2 (Future)' ? 'selected' : ''}>Q2 (Future)</option>
            </select>
          </div>
        </div>
        ${(() => {
          const ranges = {
            'This Month': { axis: ['May 5', 'May 12', 'May 19', 'May 26', 'Jun 2'], marker: 0.44, label: 'Today (May 18)', future: false },
            'Next 30 Days': { axis: ['Dec 28', 'Jan 5', 'Jan 12', 'Jan 19', 'Jan 27'], marker: 0.08, label: 'Today (Dec 27)', future: false },
            'Q1 Overview': { axis: ['Jan', 'Feb', 'Mar', 'Apr', 'Q1 End'], marker: 0.80, label: 'Q1 Review', future: false },
            'Q2 (Future)': { axis: ['Apr', 'May', 'Jun', 'Jul', 'Q2 End'], marker: 0.12, label: 'Planned Horizon', future: true }
          };
          const cfg = ranges[state.timelineRange] || ranges['This Month'];
          const icons = ['🌐', '📱', '🧩', '📣', '📁'];
          const projects = activeProjects;
          return `
            <div class="timeline-axis">
              <span>Project</span>
              ${cfg.axis.map(lbl => `<span>${lbl}</span>`).join('')}
            </div>
            <div class="timeline-rows">
              ${projects.length ? `<div class="timeline-today-line" style="left:calc(165px + (100% - 165px) * ${cfg.marker});" title="${cfg.label}"></div>${projects.map((p, i) => {
                const startPct = Math.min(28, i * 6);
                const spanPct = Math.max(30, 82 - startPct);
                const actualPct = cfg.future ? 0 : Math.max(8, Math.min(100, Number(p.progress) || 0));
                return `
                  <div class="timeline-row">
                    <div class="timeline-meta">
                      <div class="timeline-icon">${icons[i % icons.length]}</div>
                      <div>
                        <div class="timeline-title">${p.name}</div>
                        <div class="timeline-dates">Due ${p.due || 'TBD'} • ${p.progress || 0}%</div>
                      </div>
                    </div>
                    <div class="timeline-track-wrap">
                      <div class="timeline-bar-group" style="margin-left:${startPct}%;width:${spanPct}%;">
                        ${!cfg.future ? `<div class="timeline-actual" style="width:${actualPct}%;background:${p.color || 'var(--primary)'};"></div>` : ''}
                        <div class="timeline-planned" style="${cfg.future ? 'border-top-style:dotted;opacity:0.9;' : ''}"></div>
                      </div>
                    </div>
                  </div>
                `;
              }).join('')}` : '<p style="color:var(--text-muted);font-size:0.85rem;padding:12px 0;">No projects to display yet.</p>'}
            </div>
            <div class="timeline-legend">
              <span><i class="legend-dash"></i>Planned</span>
              <span><i class="legend-solid"></i>Actual</span>
              <span>|</span>
              <span>${cfg.label}</span>
            </div>
          `;
        })()}
      </div>

      <div class="card deadlines-side-card">
        <div class="card-header">
          <h3>Upcoming Deadlines</h3>
        </div>
        <div class="deadline-list">
          ${activeProjects.slice(0, 4).map((p, idx) => {
            const cls = ['purple', 'amber', 'rose', 'green'][idx % 4];
            const dateLabel = (p.due || 'TBD').slice(5);
            return `
              <div class="deadline-item">
                <div>
                  <div class="deadline-title">${p.name}</div>
                  <div class="deadline-sub">${p.structure || 'Workspace'}</div>
                </div>
                <span class="deadline-pill ${cls}">${dateLabel}</span>
              </div>
            `;
          }).join('')}
        </div>
        <div style="margin-top:10px;">
          <button class="link-btn" onclick="switchView('calendar')">View All Deadlines →</button>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h3>Kanban Board</h3>
        <button class="link-btn" onclick="switchView('kanban')">View Full Board →</button>
      </div>
      ${renderKanbanColumns()}
    </div>
  `;
}

function initDashboardCharts() {
  if (typeof Chart === 'undefined') return;
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  const donutCtx = document.getElementById('donutChart');
  if (donutCtx) {
    const completed = state.tasks.filter(t => t.status === 'done').length;
    const inProgress = state.tasks.filter(t => t.status === 'inprogress' || t.status === 'review').length;
    const todo = state.tasks.filter(t => t.status === 'todo').length;
    const values = [completed, inProgress, todo];
    charts.donut = new Chart(donutCtx, {
      type: 'doughnut',
      data: {
        labels: ['Completed', 'In Progress', 'To Do'],
        datasets: [{
          data: values,
          backgroundColor: ['#2563EB', '#60A5FA', '#CBD5E1'],
          borderColor: '#FFFFFF',
          borderWidth: 3,
          hoverOffset: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '72%',
        plugins: { legend: { display: false }, tooltip: { enabled: true } }
      }
    });
  }
}

/* ---------- KANBAN ---------- */
function renderKanbanColumns() {
  const cols = [
    { id: 'todo', label: 'To Do' },
    { id: 'inprogress', label: 'In Progress' },
    { id: 'review', label: 'Review' },
    { id: 'done', label: 'Done' }
  ];
  return `<div class="kanban-board">
    ${cols.map(col => {
      const items = state.tasks.filter(t => t.status === col.id && (matchQuery(t.title) || matchQuery(t.project) || matchQuery(t.assignee)));
      return `<div class="kanban-col" data-status="${col.id}" ondragover="event.preventDefault();this.classList.add('drag-over')" ondragleave="this.classList.remove('drag-over')" ondrop="handleDrop(event,'${col.id}')">
        <div class="kanban-col-header">
          <span>${col.label} <span class="badge badge-gray">${items.length}</span></span>
          <button class="link-btn" onclick="openTaskModal(null,'${col.id}')">+ Add</button>
        </div>
        ${items.map(t => `
          <div class="task-card" draggable="true" ondragstart="event.dataTransfer.setData('text/plain','${t.id}')">
            <h4 onclick="openTaskModal('${t.id}')" style="cursor:pointer;">${t.title}</h4>
            <div style="font-size:0.74rem;color:var(--text-muted);margin-bottom:6px;">${t.project}</div>
            <div style="display:flex;align-items:center;justify-content:space-between;">
              ${priorityBadge(t.priority)}
              ${initialsAvatar(t.assignee, true)}
            </div>
            <div class="task-meta">
              <span>📅 ${t.due || 'No date'}</span>
              <button class="link-btn" style="color:var(--danger);" onclick="deleteTask('${t.id}')">Delete</button>
            </div>
            <select class="quick-move" onchange="moveTask('${t.id}', this.value)">
              ${cols.map(c => `<option value="${c.id}" ${t.status === c.id ? 'selected' : ''}>Move to: ${c.label}</option>`).join('')}
            </select>
          </div>
        `).join('')}
      </div>`;
    }).join('')}
  </div>`;
}

function handleDrop(e, status) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');
  const id = e.dataTransfer.getData('text/plain');
  if (id) moveTask(id, status);
}

function moveTask(id, status) {
  const t = state.tasks.find(x => x.id === id);
  if (!t) return;
  t.status = status;
  logAudit(`Moved task "${t.title}" to ${status}`);
  saveState();
  renderNav();
  renderCurrentView();
  showToast('Task moved');
}

function renderKanbanPage() {
  return `
    <div class="page-header">
      <div><h1>Kanban Board</h1><p>Drag and drop cards or use the quick-move dropdown on mobile.</p></div>
      <button class="btn btn-primary" onclick="openTaskModal()">+ Add Task</button>
    </div>
    ${renderKanbanColumns()}
  `;
}

/* ---------- PROJECTS ---------- */
function renderProjects() {
  const list = getActiveProjects().filter(p => matchQuery(p.name) || matchQuery(p.structure));
  return `
    <div class="page-header">
      <div><h1>Projects</h1><p>Set a project to 100% progress, then archive it to keep it available for later.</p></div>
      <button class="btn btn-primary" onclick="openProjectModal()">+ New Project</button>
    </div>
    <div class="cards-grid">
      ${list.map(p => `
        <div class="card">
          <div class="card-header">
            <h3>${p.name}</h3>
            <span class="badge badge-blue">${p.status}</span>
          </div>
          <p style="font-size:0.82rem;color:var(--text-muted);margin-bottom:12px;">Structure: ${p.structure} • Due: ${p.due}</p>
          <div class="proj-row-top"><span>Progress</span><span>${p.progress}%</span></div>
          <div class="progress-track" style="margin-bottom:14px;">
            <div class="progress-fill" style="width:${p.progress}%;background:${p.color};"></div>
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button class="btn btn-sm" onclick="openProjectModal('${p.id}')">Edit</button>
            ${Number(p.progress) >= 100 ? `<button class="btn btn-sm" onclick="archiveProject('${p.id}')">Archive</button>` : ''}
            ${state.admin.allowDeleteProjects ? `<button class="btn btn-sm btn-danger" onclick="confirmDelete('projects','${p.id}','Project deleted')">Delete</button>` : ''}
          </div>
        </div>
      `).join('') || '<p style="color:var(--text-muted);">No active projects. Archived projects remain available in Archives.</p>'}
    </div>
  `;
}

function renderArchives() {
  const list = state.projects.filter(p => p.archived && (matchQuery(p.name) || matchQuery(p.structure)));
  return `
    <div class="page-header">
      <div><h1>Archives</h1><p>Completed projects are kept here so you can retrieve them later.</p></div>
    </div>
    <div class="cards-grid">
      ${list.map(p => `
        <div class="card">
          <div class="card-header">
            <h3>${p.name}</h3>
            <span class="badge badge-gray">${p.status || 'Completed'}</span>
          </div>
          <p style="font-size:0.82rem;color:var(--text-muted);margin-bottom:12px;">Structure: ${p.structure} • Due: ${p.due}</p>
          <div class="proj-row-top"><span>Progress</span><span>${p.progress}%</span></div>
          <div class="progress-track" style="margin-bottom:14px;">
            <div class="progress-fill" style="width:${p.progress}%;background:${p.color};"></div>
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button class="btn btn-sm btn-primary" onclick="restoreProject('${p.id}')">Restore to Projects</button>
            ${state.admin.allowDeleteProjects ? `<button class="btn btn-sm btn-danger" onclick="confirmDelete('projects','${p.id}','Project deleted')">Delete</button>` : ''}
          </div>
        </div>
      `).join('') || '<p style="color:var(--text-muted);">No archived projects yet.</p>'}
    </div>
  `;
}

/* ---------- TASKS / ACTIVITIES ---------- */
function getProjectCodeForTask(t) {
  if (t.projectCode) return t.projectCode;
  const proj = state.projects.find(p => p.name === t.project);
  return proj?.code || (proj ? 'PRJ-' + String(state.projects.indexOf(proj) + 1).padStart(3, '0') : 'PRJ-000');
}

function getActivityCodeForTask(t, idx) {
  if (t.activityCode) return t.activityCode;
  return 'ACT-' + String(idx + 1).padStart(3, '0');
}

function openActivityDetailModal(taskId) {
  const idx = state.tasks.findIndex(x => x.id === taskId);
  if (idx === -1) return;
  const t = state.tasks[idx];
  const pCode = getProjectCodeForTask(t);
  const aCode = getActivityCodeForTask(t, idx);
  const objs = Array.isArray(t.objectives) ? t.objectives : [];
  const pct = getActivityProgress(t);

  openModal('info', `Activity Details — ${escapeAttr(aCode)}`, `
    <div style="display:flex;flex-direction:column;gap:8px;font-size:0.88rem;">
      <div><strong>Project Code:</strong> ${escapeAttr(pCode)}</div>
      <div><strong>Project:</strong> ${escapeAttr(t.project || '-')}</div>
      <div><strong>Activity Code:</strong> ${escapeAttr(aCode)}</div>
      <div><strong>Activity:</strong> ${escapeAttr(t.title || '-')}</div>
      <div><strong>Progress:</strong> ${pct}%</div>
      <div style="margin-top:6px;">
        <strong>Tasks (${objs.length}):</strong>
        ${objs.length ? `
          <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
            ${objs.map((o, i) => `
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;padding:6px 8px;border-radius:8px;background:var(--bg);">
                <input type="checkbox" ${o.done ? 'checked' : ''} onchange="toggleActivityObjective('${t.id}', ${i});openActivityDetailModal('${t.id}');" />
                <span style="${o.done ? 'text-decoration:line-through;color:var(--text-muted);' : ''}">${escapeAttr(o.text)}</span>
              </label>
            `).join('')}
          </div>
        ` : '<p style="color:var(--text-muted);margin-top:4px;">No sub-tasks added yet.</p>'}
      </div>
    </div>
    <div class="modal-actions" style="margin-top:16px;display:flex;gap:8px;justify-content:flex-end;">
      <button class="btn" onclick="openTaskModal('${t.id}')">Edit Activity</button>
      <button class="btn btn-danger" onclick="deleteTask('${t.id}');closeModal();">Delete</button>
      <button class="btn btn-primary" onclick="closeModal()">Close</button>
    </div>
  `);
}

function renderTasks() {
  const list = state.tasks.filter(t =>
    matchQuery(t.title) || matchQuery(t.project) || matchQuery(t.projectCode || '') || matchQuery(t.activityCode || '')
  );
  return `
    <div class="page-header">
      <div><h1>Activities</h1><p>Click any activity row to view all its tasks, edit, or delete.</p></div>
      <button class="btn btn-primary" onclick="openTaskModal()">+ Add Activity</button>
    </div>
    <div class="card table-wrap">
      <table>
        <thead>
          <tr>
            <th>Project Code</th>
            <th>Project</th>
            <th>Activity Code</th>
            <th>Activity</th>
            <th>Tasks</th>
          </tr>
        </thead>
        <tbody>
          ${list.map((t, idx) => {
            const pCode = getProjectCodeForTask(t);
            const aCode = getActivityCodeForTask(t, idx);
            const objs = Array.isArray(t.objectives) ? t.objectives : [];
            const doneCount = objs.filter(o => o.done).length;
            const taskLabel = objs.length
              ? `${objs.length} task${objs.length > 1 ? 's' : ''} (${doneCount} done)`
              : '0 tasks';
            return `
              <tr style="cursor:pointer;" onclick="openActivityDetailModal('${t.id}')">
                <td><span class="badge badge-blue">${escapeAttr(pCode)}</span></td>
                <td>${escapeAttr(t.project || '-')}</td>
                <td><span class="badge badge-purple">${escapeAttr(aCode)}</span></td>
                <td><strong>${escapeAttr(t.title || '-')}</strong></td>
                <td>${escapeAttr(taskLabel)}</td>
              </tr>
            `;
          }).join('') || '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:14px;">No activities yet.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

/* ---------- CALENDAR ---------- */
function renderCalendar() {
  return `
    <div class="page-header">
      <div><h1>Calendar & Events</h1><p>Schedule team reviews, sprints, and structure syncs.</p></div>
      <button class="btn btn-primary" onclick="openEventModal()">+ Add Event</button>
    </div>
    <div class="cards-grid">
      ${state.events.map(e => `
        <div class="card">
          <div class="card-header">
            <h3>${e.title}</h3>
            <span class="badge badge-blue">Day ${e.day}</span>
          </div>
          <p style="font-size:0.84rem;color:var(--text-muted);margin-bottom:12px;">🕒 ${e.time}</p>
          <button class="btn btn-sm btn-danger" onclick="confirmDelete('events','${e.id}','Event removed')">Delete</button>
        </div>
      `).join('')}
    </div>
  `;
}

/* ---------- TIME TRACKING ---------- */
function formatTime(sec) {
  const h = String(Math.floor(sec / 3600)).padStart(2, '0');
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function renderTimeTracking() {
  return `
    <div class="page-header">
      <div><h1>Time Tracking</h1><p>Track live work sessions and save them to your log.</p></div>
    </div>
    <div class="card" style="margin-bottom:20px;text-align:center;">
      <div class="timer-display" id="timerDisplay">${formatTime(timerSeconds)}</div>
      <div style="max-width:420px;margin:14px auto;display:grid;gap:10px;">
        <input id="timerTaskInput" class="form-control" placeholder="What are you working on?" />
        <div style="display:flex;gap:8px;justify-content:center;">
          <button class="btn btn-primary" onclick="startTimer()">▶ Start</button>
          <button class="btn" onclick="stopTimer()">⏸ Pause</button>
          <button class="btn btn-danger" onclick="logAndResetTimer()">💾 Save & Reset</button>
        </div>
      </div>
    </div>
    <div class="card table-wrap">
      <div class="card-header"><h3>Logged Sessions</h3></div>
      <table>
        <thead><tr><th>Task</th><th>Project</th><th>Duration</th><th>Date</th><th></th></tr></thead>
        <tbody>
          ${state.timeLogs.map(l => `
            <tr>
              <td><strong>${l.task}</strong></td>
              <td>${l.project}</td>
              <td>${l.duration}</td>
              <td>${l.date}</td>
              <td><button class="btn btn-sm btn-danger" onclick="confirmDelete('timeLogs','${l.id}','Log deleted')">Delete</button></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function startTimer() {
  if (timerInterval) return;
  timerInterval = setInterval(() => {
    timerSeconds++;
    const el = document.getElementById('timerDisplay');
    if (el) el.textContent = formatTime(timerSeconds);
  }, 1000);
}
function stopTimer() {
  clearInterval(timerInterval);
  timerInterval = null;
}
function logAndResetTimer() {
  stopTimer();
  const taskName = document.getElementById('timerTaskInput')?.value.trim() || 'General Work';
  if (timerSeconds > 0) {
    state.timeLogs.unshift({
      id: uid('log'),
      task: taskName,
      project: state.projects[0]?.name || 'Workspace',
      duration: formatTime(timerSeconds),
      date: new Date().toISOString().slice(0, 10)
    });
    logAudit(`Logged time session for "${taskName}"`);
    saveState();
    showToast('Time session saved');
  }
  timerSeconds = 0;
  renderCurrentView();
}

/* ---------- REPORTS ---------- */
function renderReports() {
  return `
    <div class="page-header">
      <div><h1>Reports & Analytics</h1><p>Live charts generated from your projects and tasks.</p></div>
    </div>
    <div class="dashboard-grid-2">
      <div class="card"><div class="card-header"><h3>Tasks by Priority</h3></div><div class="chart-box"><canvas id="repPriority"></canvas></div></div>
      <div class="card"><div class="card-header"><h3>Project Completion (%)</h3></div><div class="chart-box"><canvas id="repProjects"></canvas></div></div>
    </div>
  `;
}
function initReportsCharts() {
  if (typeof Chart === 'undefined') return;
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  const pCtx = document.getElementById('repPriority');
  if (pCtx) {
    const h = state.tasks.filter(t => t.priority === 'High').length;
    const m = state.tasks.filter(t => t.priority === 'Medium').length;
    const l = state.tasks.filter(t => t.priority === 'Low').length;
    charts.rp = new Chart(pCtx, {
      type: 'pie',
      data: { labels: ['High', 'Medium', 'Low'], datasets: [{ data: [h, m, l], backgroundColor: ['#EF4444', '#F59E0B', '#10B981'] }] },
      options: { responsive: true, maintainAspectRatio: false }
    });
  }
  const prCtx = document.getElementById('repProjects');
  if (prCtx) {
    charts.rpr = new Chart(prCtx, {
      type: 'bar',
      data: { labels: state.projects.map(p => p.name), datasets: [{ label: '% Complete', data: state.projects.map(p => p.progress), backgroundColor: '#2563EB', borderRadius: 6 }] },
      options: { responsive: true, maintainAspectRatio: false, scales: { y: { max: 100, beginAtZero: true } } }
    });
  }
}

/* ---------- TEAM ---------- */
function renderTeam() {
  const list = state.team.filter(m => matchQuery(m.name) || matchQuery(m.role) || matchQuery(m.access));
  return `
    <div class="page-header">
      <div><h1>Team</h1><p>Collaborators, access roles, and availability status.</p></div>
      <button class="btn btn-primary" onclick="openTeamModal()">+ Add Member</button>
    </div>
    <div class="cards-grid">
      ${list.map(m => `
        <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
          <div class="member-info">
            ${initialsAvatar(m.name)}
            <div><strong>${m.name}</strong><span>${m.role} • <span class="badge badge-purple">${m.access}</span></span></div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;">
            <span class="badge ${m.status === 'Online' ? 'badge-low' : 'badge-medium'}">${m.status}</span>
            <div style="display:flex;gap:6px;">
              ${state.admin.allowMemberRoleEdits ? `<button class="link-btn" onclick="openTeamModal('${m.id}')">Role</button>` : ''}
              <button class="link-btn" style="color:var(--danger);" onclick="confirmDelete('team','${m.id}','Member removed')">Remove</button>
            </div>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

/* ---------- MY STRUCTURES ---------- */
function openStructureEditModal(id = null, isFacility = false) {
  const list = isFacility ? (state.facilities = state.facilities || []) : state.structures;
  const item = id ? list.find(x => x.id === id) : {
    name: '',
    village: '',
    parish: '',
    subCounty: '',
    inchargeName: '',
    contact: '',
    facilityId: '',
    status: 'Active'
  };
  if (!item) return;

  const facilityOptions = (state.facilities || []).map(f =>
    `<option value="${escapeAttr(f.id)}" ${item.facilityId === f.id ? 'selected' : ''}>${escapeAttr(f.name || 'Unnamed Facility')}</option>`
  ).join('');

  openModal('form', id ? (isFacility ? 'Edit Facility' : 'Edit Extension Worker') : (isFacility ? 'New Facility' : 'New Extension Worker'), `
    <div class="form-group">
      <label>Name</label>
      <input id="seName" class="form-control" value="${escapeAttr(item.name || '')}" placeholder="Full name" />
    </div>
    ${!isFacility ? `
      <div class="form-group">
        <label>Attached Facility</label>
        <select id="seFacilityId" class="form-control">
          <option value="">-- Unassigned --</option>
          ${facilityOptions}
        </select>
      </div>
    ` : `
      <div class="form-group">
        <label>Name of Incharge</label>
        <input id="seInchargeName" class="form-control" value="${escapeAttr(item.inchargeName || '')}" placeholder="Incharge full name" />
      </div>
    `}
    <div class="form-row">
      <div class="form-group">
        <label>Village</label>
        <input id="seVillage" class="form-control" value="${escapeAttr(item.village || '')}" placeholder="Village" />
      </div>
      <div class="form-group">
        <label>Parish</label>
        <input id="seParish" class="form-control" value="${escapeAttr(item.parish || '')}" placeholder="Parish" />
      </div>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label>Sub County</label>
        <input id="seSubCounty" class="form-control" value="${escapeAttr(item.subCounty || item.location || '')}" placeholder="Sub County" />
      </div>
      <div class="form-group">
        <label>${isFacility ? 'Contact of Incharge' : 'Contact'}</label>
        <input id="seContact" class="form-control" value="${escapeAttr(item.contact || '')}" placeholder="+256..." />
      </div>
    </div>
    <div class="modal-actions">
      <button class="btn" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="saveStructureEdit('${id || ''}', ${isFacility})">Save</button>
    </div>
  `);
}

function saveStructureEdit(id, isFacility = false) {
  const name = document.getElementById('seName').value.trim();
  if (!name) return showToast('Name is required');

  const list = isFacility ? (state.facilities = state.facilities || []) : state.structures;
  const data = {
    name,
    village: document.getElementById('seVillage').value.trim(),
    parish: document.getElementById('seParish').value.trim(),
    subCounty: document.getElementById('seSubCounty').value.trim(),
    contact: document.getElementById('seContact').value.trim(),
    status: 'Active'
  };

  if (isFacility) {
    data.inchargeName = document.getElementById('seInchargeName').value.trim();
    data.role = 'Facility';
  } else {
    data.facilityId = document.getElementById('seFacilityId').value;
    data.role = 'Extension Worker';
  }

  if (id) {
    const existing = list.find(x => x.id === id);
    if (existing) Object.assign(existing, data);
  } else {
    list.push({ id: (isFacility ? 'fac_' : 'st_') + Date.now(), ...data });
  }

  logAudit(`Saved ${isFacility ? 'facility' : 'extension worker'} "${name}"`);
  saveState();
  closeModal();
  renderNav();
  renderCurrentView();
  showToast('Saved successfully');
}

function deleteStructureRow(id, isFacility = false) {
  if (!state.admin.allowDeleteStructures) return;
  if (state.admin.requireDeleteConfirm && !confirm('Are you sure you want to delete this item?')) return;
  if (isFacility) {
    state.facilities = (state.facilities || []).filter(s => s.id !== id);
    state.structures.forEach(w => { if (w.facilityId === id) w.facilityId = ''; });
  } else {
    state.structures = state.structures.filter(s => s.id !== id);
  }
  saveState();
  renderNav();
  renderCurrentView();
}

function renderStructures() {
  const tab = state.structuresTab || 'workers';
  const isFacility = tab === 'facilities';
  const rawList = isFacility ? (state.facilities || []) : state.structures;
  const rows = rawList.filter(s =>
    matchQuery(s.name) || matchQuery(s.village || '') || matchQuery(s.parish || '') || matchQuery(s.contact || '') || matchQuery(s.inchargeName || '')
  );

  return `
    <div class="page-header">
      <div>
        <h1>My Structures</h1>
        <p>Click any row to view full details, edit, or delete.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <button class="btn ${!isFacility ? 'btn-primary' : ''}" onclick="state.structuresTab='workers';saveState();renderCurrentView();">Extension Workers (${state.structures.length})</button>
        <button class="btn ${isFacility ? 'btn-primary' : ''}" onclick="state.structuresTab='facilities';saveState();renderCurrentView();">Facilities (${(state.facilities || []).length})</button>
        <button class="btn" onclick="openStructureEditModal(null, ${isFacility})">+ Add ${isFacility ? 'Facility' : 'Worker'}</button>
      </div>
    </div>

    <div class="card">
      <div class="structure-table-wrap">
        <table class="structure-edit-table">
          <thead>
            ${isFacility ? `
              <tr>
                <th style="width:52px;">SN</th>
                <th>Name</th>
                <th>Parish</th>
                <th>Incharge Name</th>
                <th>Contact</th>
              </tr>
            ` : `
              <tr>
                <th style="width:52px;">SN</th>
                <th>Name</th>
                <th>Village</th>
                <th>Parish</th>
                <th>Tel</th>
                <th>Facility</th>
              </tr>
            `}
          </thead>
          <tbody>
            ${rows.map((s, idx) => {
              const fac = !isFacility ? (state.facilities || []).find(f => f.id === s.facilityId) : null;
              return isFacility ? `
                <tr style="cursor:pointer;" onclick="openWorkerProfileModal('${s.id}', true)">
                  <td class="sn-cell">${idx + 1}</td>
                  <td><strong>${escapeAttr(s.name || '-')}</strong></td>
                  <td>${escapeAttr(s.parish || '-')}</td>
                  <td>${escapeAttr(s.inchargeName || '-')}</td>
                  <td>${escapeAttr(s.contact || '-')}</td>
                </tr>
              ` : `
                <tr style="cursor:pointer;" onclick="openWorkerProfileModal('${s.id}', false)">
                  <td class="sn-cell">${idx + 1}</td>
                  <td><strong>${escapeAttr(s.name || '-')}</strong></td>
                  <td>${escapeAttr(s.village || '-')}</td>
                  <td>${escapeAttr(s.parish || '-')}</td>
                  <td>${escapeAttr(s.contact || '-')}</td>
                  <td>${escapeAttr(fac ? fac.name : 'Unassigned')}</td>
                </tr>
              `;
            }).join('') || `<tr><td colspan="${isFacility ? 5 : 6}" style="text-align:center;color:var(--text-muted);padding:14px;">No records yet.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function escapeAttr(val) {
  return String(val).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* ---------- DOCUMENTS ---------- */
function renderDocuments() {
  return `
    <div class="page-header">
      <div><h1>Documents</h1><p>Track project files, briefs, and specifications.</p></div>
      <button class="btn btn-primary" onclick="openDocModal()">+ Add Document</button>
    </div>
    <div class="card table-wrap">
      <table>
        <thead><tr><th>Title</th><th>Project</th><th>Updated</th><th>Size</th><th></th></tr></thead>
        <tbody>
          ${state.documents.map(d => `
            <tr>
              <td><strong>📄 ${d.title}</strong></td>
              <td>${d.project}</td>
              <td>${d.updated}</td>
              <td>${d.size}</td>
              <td><button class="btn btn-sm btn-danger" onclick="confirmDelete('documents','${d.id}','Document deleted')">Delete</button></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

/* ---------- SETTINGS & ADMIN PRIVILEGES ---------- */
function saveSupabaseSettings() {
  const projectUrl = document.getElementById('syncProjectUrl').value.trim().replace(/\/+$/, '');
  const anonKey = document.getElementById('syncPublicKey').value.trim();
  if (Boolean(projectUrl) !== Boolean(anonKey)) {
    return showToast('Enter both the Supabase project URL and public key');
  }
  if (projectUrl) {
    try {
      const url = new URL(projectUrl);
      const localHost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
      if (url.protocol !== 'https:' && !(localHost && url.protocol === 'http:')) {
        return showToast('Supabase must use HTTPS, except for localhost');
      }
    } catch (error) {
      return showToast('Enter a valid Supabase project URL');
    }
  }
  localStorage.setItem(SUPABASE_CONFIG_KEY, JSON.stringify({ projectUrl, anonKey }));
  syncErrorMessage = '';
  renderCurrentView();
  showToast(projectUrl ? 'Supabase settings saved on this device' : 'Cloud sync settings cleared');
  if (navigator.onLine) void flushOutbox();
}

async function authenticateSupabase(action) {
  if (!isSecureAppOrigin()) return showToast('Cloud sign-in requires HTTPS or localhost');
  const config = loadSyncConfig();
  if (!config.projectUrl || !config.anonKey) return showToast('Save your Supabase project URL and public key first');
  const email = document.getElementById('syncEmail').value.trim();
  const password = document.getElementById('syncPassword').value;
  if (!email || !password) return showToast('Email and password are required');
  try {
    const result = await supabaseRequest(
      action === 'signup' ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password',
      { method: 'POST', config, body: { email, password } }
    );
    const session = result?.session || result;
    if (!session.access_token || !session.refresh_token || !session.user) {
      renderCurrentView();
      showToast('Check your email to confirm your Supabase account, then sign in');
      return;
    }
    session.expires_at = session.expires_at || Math.floor(Date.now() / 1000) + (session.expires_in || 3600);
    localStorage.setItem(SUPABASE_SESSION_KEY, JSON.stringify(session));
    document.getElementById('syncPassword').value = '';
    syncErrorMessage = '';
    if (!loadOutbox().length && hasWorkspaceData()) queueSync('initial_upload');
    renderCurrentView();
    await flushOutbox();
    showToast(action === 'signup' ? 'Account created and signed in' : 'Signed in to cloud sync');
  } catch (error) {
    reportSyncError(error, action === 'signup' ? 'Creating the Supabase account' : 'Signing in');
    showToast(syncErrorMessage);
  }
}

function signOutFromSupabase() {
  localStorage.removeItem(SUPABASE_SESSION_KEY);
  syncErrorMessage = '';
  renderCurrentView();
  showToast('Signed out; local workspace and pending changes are kept');
}

function syncNow() {
  if (!navigator.onLine) return showToast('Offline; changes will sync when you reconnect');
  if (!loadSyncSession()) return showToast('Sign in to Supabase before syncing');
  syncErrorMessage = '';
  void flushOutbox();
}

function renderSettings() {
  const a = state.admin;
  const config = loadSyncConfig();
  const session = loadSyncSession();
  return `
    <div class="page-header">
      <div><h1>Settings & Admin Privileges</h1><p>Configure profile, governance policies, role mode, and offline backups.</p></div>
    </div>
    <div class="dashboard-grid-2">
      <div class="card">
        <div class="card-header"><h3>Profile & Admin Mode</h3></div>
        <div class="form-group"><label>Display Name</label><input id="setName" class="form-control" value="${state.profile.name}" /></div>
        <div class="form-group"><label>Role Title</label><input id="setRole" class="form-control" value="${state.profile.role}" /></div>
        <div class="form-group">
          <label>Admin Privilege Level</label>
          <select id="setRoleMode" class="form-control">
            <option ${a.roleMode === 'Super Admin' ? 'selected' : ''}>Super Admin</option>
            <option ${a.roleMode === 'Operations Admin' ? 'selected' : ''}>Operations Admin</option>
            <option ${a.roleMode === 'Restricted Admin' ? 'selected' : ''}>Restricted Admin</option>
          </select>
        </div>
        <button class="btn btn-primary" onclick="saveProfile()">Save Profile & Mode</button>
      </div>

      <div class="card">
        <div class="card-header"><h3>Privilege Controls</h3></div>
        <div class="perm-row">
          <div><strong>Allow Project Deletion</strong><span>Show delete buttons on project cards</span></div>
          <input type="checkbox" id="permDelProj" ${a.allowDeleteProjects ? 'checked' : ''} onchange="togglePerm('allowDeleteProjects', this.checked)" />
        </div>
        <div class="perm-row">
          <div><strong>Allow Structure Deletion</strong><span>Show delete buttons in My Structures</span></div>
          <input type="checkbox" id="permDelStruct" ${a.allowDeleteStructures ? 'checked' : ''} onchange="togglePerm('allowDeleteStructures', this.checked)" />
        </div>
        <div class="perm-row">
          <div><strong>Allow Member Role Edits</strong><span>Permit changing team access levels</span></div>
          <input type="checkbox" id="permRoleEdit" ${a.allowMemberRoleEdits ? 'checked' : ''} onchange="togglePerm('allowMemberRoleEdits', this.checked)" />
        </div>
        <div class="perm-row">
          <div><strong>Allow JSON Backup Export</strong><span>Enable workspace export</span></div>
          <input type="checkbox" id="permExport" ${a.allowExportBackup ? 'checked' : ''} onchange="togglePerm('allowExportBackup', this.checked)" />
        </div>
        <div class="perm-row">
          <div><strong>Require Delete Confirmation</strong><span>Prompt before removing records</span></div>
          <input type="checkbox" id="permConfirm" ${a.requireDeleteConfirm ? 'checked' : ''} onchange="togglePerm('requireDeleteConfirm', this.checked)" />
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px;">
      <div class="card-header"><h3>Offline & Cloud Sync</h3></div>
      <p id="syncStatus" style="font-size:0.84rem;color:var(--text-muted);margin-bottom:14px;">${escapeAttr(getSyncStatusMessage())}</p>
      <div class="form-row">
        <div class="form-group">
          <label for="syncProjectUrl">Supabase Project URL</label>
          <input id="syncProjectUrl" class="form-control" type="url" value="${escapeAttr(config.projectUrl)}" placeholder="https://your-project.supabase.co" />
        </div>
        <div class="form-group">
          <label for="syncPublicKey">Supabase Public / Anon Key</label>
          <input id="syncPublicKey" class="form-control" type="password" value="${escapeAttr(config.anonKey)}" autocomplete="off" placeholder="sb_publishable_… or anon key" />
        </div>
      </div>
      <p style="font-size:0.78rem;color:var(--text-muted);margin-bottom:12px;">Use only the browser-safe public key. Never enter a service-role or private key. Save these settings separately on each device.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px;">
        <button class="btn" onclick="saveSupabaseSettings()">Save Supabase Settings</button>
      </div>
      ${session ? `
        <p style="font-size:0.84rem;margin-bottom:10px;">Signed in as ${escapeAttr(session.user.email || 'Supabase user')}.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-primary" onclick="syncNow()">Sync Now</button>
          <button class="btn" onclick="signOutFromSupabase()">Sign Out</button>
        </div>
      ` : `
        <div class="form-row">
          <div class="form-group">
            <label for="syncEmail">Account Email</label>
            <input id="syncEmail" class="form-control" type="email" autocomplete="username" />
          </div>
          <div class="form-group">
            <label for="syncPassword">Password</label>
            <input id="syncPassword" class="form-control" type="password" autocomplete="current-password" />
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-primary" onclick="authenticateSupabase('signin')">Sign In</button>
          <button class="btn" onclick="authenticateSupabase('signup')">Create Account</button>
        </div>
      `}
    </div>

    <div class="dashboard-grid-2">
      <div class="card">
        <div class="card-header"><h3>Data & Backup</h3></div>
        <p style="font-size:0.84rem;color:var(--text-muted);margin-bottom:14px;">All data is stored locally in your browser's localStorage.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${a.allowExportBackup ? '<button class="btn btn-primary" onclick="exportData()">⬇ Export JSON</button>' : '<span class="badge badge-gray">Export locked by admin policy</span>'}
          <label class="btn" style="cursor:pointer;">⬆ Import JSON<input type="file" accept=".json" style="display:none;" onchange="importData(event)" /></label>
        </div>
      </div>

      <div class="card table-wrap">
        <div class="card-header"><h3>Admin Audit Log</h3></div>
        <table>
          <thead><tr><th>Action</th><th>Actor</th><th>Time</th></tr></thead>
          <tbody>
            ${a.auditLog.slice(0, 8).map(x => `
              <tr><td>${x.action}</td><td>${x.actor}</td><td>${x.time}</td></tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function togglePerm(key, val) {
  state.admin[key] = val;
  logAudit(`Updated privilege "${key}" to ${val}`);
  saveState();
  showToast('Privilege updated');
}

function saveProfile() {
  state.profile.name = document.getElementById('setName').value.trim() || 'Kibet Emmanuel';
  state.profile.role = document.getElementById('setRole').value.trim() || 'Admin';
  state.admin.roleMode = document.getElementById('setRoleMode').value;
  logAudit(`Updated profile/admin mode to ${state.admin.roleMode}`);
  saveState();
  renderNav();
  showToast('Profile & admin mode saved');
}

function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'emmanuel-workspace-backup.json';
  a.click();
  logAudit('Exported workspace JSON backup');
  saveState();
  showToast('Backup exported');
}

function importData(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      state = { ...structuredClone(DEFAULT_STATE), ...parsed };
      logAudit('Imported workspace JSON backup');
      saveState();
      renderNav();
      renderCurrentView();
      showToast('Backup imported successfully');
    } catch {
      showToast('Invalid JSON file');
    }
  };
  reader.readAsText(file);
}

/* ---------- MODALS & CRUD ---------- */
function openModal(type, title, bodyHtml) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = type === 'info'
    ? `<p style="font-size:0.9rem;color:var(--text-muted);">${bodyHtml}</p><div class="modal-actions"><button class="btn btn-primary" onclick="closeModal()">OK</button></div>`
    : bodyHtml;
  document.getElementById('modalOverlay').classList.add('open');
}
function closeModal() {
  document.getElementById('modalOverlay').classList.remove('open');
}

function confirmDelete(collection, id, msg) {
  if (state.admin.requireDeleteConfirm && !confirm('Are you sure you want to delete this item?')) return;
  state[collection] = state[collection].filter(x => x.id !== id);
  logAudit(`Deleted record from ${collection}`);
  saveState();
  renderNav();
  renderCurrentView();
  showToast(msg || 'Deleted');
}
function deleteTask(id) { confirmDelete('tasks', id, 'Task deleted'); }

function openProjectModal(id = null) {
  const p = id
    ? state.projects.find(x => x.id === id)
    : { name: '', structure: state.structures[0]?.name || 'General', progress: 25, status: 'Active', color: '#2563EB', due: '2026-02-01' };
  openModal('form', id ? 'Edit Project' : 'New Project', `
    <div class="form-group"><label>Project Name</label><input id="pName" class="form-control" value="${p.name}" placeholder="e.g. Store Launch" /></div>
    <div class="form-group"><label>Structure</label><select id="pStruct" class="form-control">${state.structures.map(s => `<option ${s.name===p.structure?'selected':''}>${s.name}</option>`).join('')}</select></div>
    <div class="form-row">
      <div class="form-group"><label>Progress (%)</label><input id="pProg" type="number" min="0" max="100" class="form-control" value="${p.progress}" /></div>
      <div class="form-group"><label>Due Date</label><input id="pDue" type="date" class="form-control" value="${p.due}" /></div>
    </div>
    <div class="modal-actions">
      <button class="btn" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="saveProject('${id || ''}')">Save Project</button>
    </div>
  `);
}
function saveProject(id) {
  const name = document.getElementById('pName').value.trim();
  if (!name) return showToast('Project name required');
  const progress = Math.min(100, Math.max(0, Number(document.getElementById('pProg').value) || 0));
  const data = {
    name,
    structure: document.getElementById('pStruct').value,
    progress,
    due: document.getElementById('pDue').value || '2026-02-01',
    status: progress >= 100 ? 'Completed' : 'Active',
    color: '#2563EB'
  };
  if (id) {
    Object.assign(state.projects.find(x => x.id === id), data);
    logAudit(`Updated project "${name}"`);
  } else {
    state.projects.unshift({ id: uid('p'), ...data });
    logAudit(`Created project "${name}"`);
  }
  saveState(); closeModal(); renderNav(); renderCurrentView(); showToast('Project saved');
}

function archiveProject(id) {
  const project = state.projects.find(p => p.id === id);
  if (!project || project.archived) return;
  if (!(Number(project.progress) >= 100)) return showToast('Only completed projects can be archived');
  project.archived = true;
  project.status = 'Completed';
  logAudit(`Archived completed project "${project.name}"`);
  saveState();
  renderNav();
  renderCurrentView();
  showToast('Project moved to Archives');
}

function restoreProject(id) {
  const project = state.projects.find(p => p.id === id);
  if (!project || !project.archived) return;
  project.archived = false;
  project.status = Number(project.progress) >= 100 ? 'Completed' : 'Active';
  logAudit(`Restored project "${project.name}" from Archives`);
  saveState();
  renderNav();
  renderCurrentView();
  showToast('Project restored');
}

function openTaskModal(id = null) {
  const idx = id ? state.tasks.findIndex(x => x.id === id) : -1;
  const defaultProj = state.projects[0] || { name: '', code: 'PRJ-001' };
  const t = id && idx !== -1 ? state.tasks[idx] : {
    projectCode: defaultProj.code || 'PRJ-001',
    project: defaultProj.name || '',
    activityCode: 'ACT-' + String(state.tasks.length + 1).padStart(3, '0'),
    title: '',
    priority: 'Medium',
    status: 'todo',
    due: '2026-01-20',
    objectives: [{ text: 'Task 1', done: false }]
  };
  const pCode = getProjectCodeForTask(t);
  const aCode = id && idx !== -1 ? getActivityCodeForTask(t, idx) : t.activityCode;
  const objText = (t.objectives || []).map(o => o.text).join('\n');

  openModal('form', id ? 'Edit Activity' : 'New Activity', `
    <div class="form-row">
      <div class="form-group">
        <label>Project Code</label>
        <input id="tProjectCode" class="form-control" value="${escapeAttr(pCode)}" placeholder="e.g. PRJ-001" />
      </div>
      <div class="form-group">
        <label>Activity Code</label>
        <input id="tActivityCode" class="form-control" value="${escapeAttr(aCode)}" placeholder="e.g. ACT-001" />
      </div>
    </div>
    <div class="form-group">
      <label>Project</label>
      <select id="tProject" class="form-control" onchange="const p=state.projects.find(x=>x.name===this.value);if(p&&p.code)document.getElementById('tProjectCode').value=p.code;">
        ${state.projects.map(p => `<option value="${escapeAttr(p.name)}" ${t.project === p.name ? 'selected' : ''}>${escapeAttr(p.name)}</option>`).join('')}
      </select>
    </div>
    <div class="form-group">
      <label>Activity</label>
      <input id="tTitle" class="form-control" value="${escapeAttr(t.title || '')}" placeholder="Activity name" />
    </div>
    <div class="form-group">
      <label>Tasks (one per line)</label>
      <textarea id="tObjectives" class="form-control" rows="4" placeholder="Task 1&#10;Task 2">${escapeAttr(objText)}</textarea>
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px;">
      <button class="btn" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="saveActivityModal(${id ? `'${id}'` : 'null'})">Save Activity</button>
    </div>
  `);
}

function saveActivityModal(id) {
  const title = (document.getElementById('tTitle')?.value || '').trim();
  if (!title) return showToast('Activity name required');
  const project = document.getElementById('tProject')?.value || state.projects[0]?.name || '';
  const projectCode = (document.getElementById('tProjectCode')?.value || '').trim() || 'PRJ-001';
  const activityCode = (document.getElementById('tActivityCode')?.value || '').trim() || ('ACT-' + String(state.tasks.length + 1).padStart(3, '0'));
  const lines = (document.getElementById('tObjectives')?.value || '').split('\n').map(s => s.trim()).filter(Boolean);
  const existing = id ? state.tasks.find(x => x.id === id) : null;
  const objectives = lines.map((text, idx) => ({
    text,
    done: existing?.objectives?.[idx]?.done || false
  }));
  const pct = objectives.length ? Math.round((objectives.filter(o => o.done).length / objectives.length) * 100) : 0;
  const status = objectives.length && pct === 100 ? 'done' : (pct > 0 ? 'inprogress' : 'todo');
  if (existing) {
    existing.projectCode = projectCode;
    existing.activityCode = activityCode;
    existing.title = title;
    existing.project = project;
    existing.objectives = objectives;
    existing.status = status;
  } else {
    state.tasks.push({
      id: 'act_' + Date.now(),
      projectCode,
      activityCode,
      title,
      project,
      priority: 'Medium',
      status,
      due: '2026-01-25',
      objectives
    });
  }
  const proj = state.projects.find(p => p.name === project);
  if (proj) {
    const pTasks = state.tasks.filter(x => x.project === proj.name);
    if (pTasks.length) {
      proj.progress = Math.round(pTasks.reduce((acc, x) => acc + getActivityProgress(x), 0) / pTasks.length);
    }
  }
  saveState();
  closeModal();
  renderNav();
  renderCurrentView();
  showToast('Activity saved');
}
function saveTask(id) {
  const title = document.getElementById('tTitle').value.trim();
  if (!title) return showToast('Task title required');
  const data = {
    title,
    project: document.getElementById('tProj').value,
    assignee: document.getElementById('tAssign').value,
    priority: document.getElementById('tPrio').value,
    status: document.getElementById('tStatus').value,
    due: document.getElementById('tDue').value
  };
  if (id) Object.assign(state.tasks.find(x => x.id === id), data);
  else state.tasks.unshift({ id: uid('t'), ...data });
  logAudit(`Saved task "${title}"`);
  saveState(); closeModal(); renderNav(); renderCurrentView(); showToast('Task saved');
}

function openEventModal() {
  openModal('form', 'New Event', `
    <div class="form-group"><label>Event Title</label><input id="eTitle" class="form-control" placeholder="e.g. Weekly Sync" /></div>
    <div class="form-row">
      <div class="form-group"><label>Day (12–18)</label><input id="eDay" type="number" min="1" max="31" class="form-control" value="${state.selectedDay}" /></div>
      <div class="form-group"><label>Time</label><input id="eTime" class="form-control" value="2:00 PM - 3:00 PM" /></div>
    </div>
    <div class="modal-actions"><button class="btn" onclick="closeModal()">Cancel</button><button class="btn btn-primary" onclick="saveEvent()">Save Event</button></div>
  `);
}
function saveEvent() {
  const title = document.getElementById('eTitle').value.trim();
  if (!title) return showToast('Event title required');
  state.events.push({ id: uid('e'), title, day: Number(document.getElementById('eDay').value) || 14, time: document.getElementById('eTime').value.trim(), color: '#2563EB' });
  logAudit(`Added event "${title}"`);
  saveState(); closeModal(); renderCurrentView(); showToast('Event added');
}

function openTeamModal(id = null) {
  const m = id ? state.team.find(x => x.id === id) : { name: '', role: '', access: 'Editor', status: 'Online' };
  openModal('form', id ? 'Edit Member Role' : 'Add Team Member', `
    <div class="form-group"><label>Full Name</label><input id="mName" class="form-control" value="${m.name}" /></div>
    <div class="form-group"><label>Role</label><input id="mRole" class="form-control" value="${m.role}" /></div>
    <div class="form-row">
      <div class="form-group"><label>Access Level</label><select id="mAccess" class="form-control"><option ${m.access==='Super Admin'?'selected':''}>Super Admin</option><option ${m.access==='Editor'?'selected':''}>Editor</option><option ${m.access==='Viewer'?'selected':''}>Viewer</option></select></div>
      <div class="form-group"><label>Status</label><select id="mStatus" class="form-control"><option ${m.status==='Online'?'selected':''}>Online</option><option ${m.status==='In a meeting'?'selected':''}>In a meeting</option><option ${m.status==='Away'?'selected':''}>Away</option></select></div>
    </div>
    <div class="modal-actions"><button class="btn" onclick="closeModal()">Cancel</button><button class="btn btn-primary" onclick="saveMember('${id || ''}')">Save Member</button></div>
  `);
}
function saveMember(id) {
  const name = document.getElementById('mName').value.trim();
  if (!name) return showToast('Name required');
  const data = {
    name,
    role: document.getElementById('mRole').value.trim() || 'Contributor',
    access: document.getElementById('mAccess').value,
    status: document.getElementById('mStatus').value
  };
  if (id) Object.assign(state.team.find(x => x.id === id), data);
  else state.team.push({ id: uid('m'), ...data });
  logAudit(`Saved member "${name}" (${data.access})`);
  saveState(); closeModal(); renderCurrentView(); showToast('Member saved');
}

function openStructureModal(id = null) {
  const s = id ? state.structures.find(x => x.id === id) : { name: '', type: 'Operational Unit', location: '', status: 'Active' };
  openModal('form', id ? 'Edit Structure' : 'New Structure', `
    <div class="form-group"><label>Structure Name</label><input id="sName" class="form-control" value="${s.name}" placeholder="e.g. North Hub" /></div>
    <div class="form-group"><label>Type</label><input id="sType" class="form-control" value="${s.type}" placeholder="e.g. Digital Unit" /></div>
    <div class="form-row">
      <div class="form-group"><label>Location</label><input id="sLoc" class="form-control" value="${s.location}" placeholder="e.g. Amudat" /></div>
      <div class="form-group"><label>Status</label><select id="sStatus" class="form-control"><option ${s.status==='Active'?'selected':''}>Active</option><option ${s.status==='Onboarding'?'selected':''}>Onboarding</option><option ${s.status==='Paused'?'selected':''}>Paused</option></select></div>
    </div>
    <div class="modal-actions"><button class="btn" onclick="closeModal()">Cancel</button><button class="btn btn-primary" onclick="saveStructure('${id || ''}')">Save Structure</button></div>
  `);
}
function saveStructure(id) {
  const name = document.getElementById('sName').value.trim();
  if (!name) return showToast('Structure name required');
  const data = {
    name,
    type: document.getElementById('sType').value.trim() || 'Unit',
    location: document.getElementById('sLoc').value.trim() || 'Local',
    status: document.getElementById('sStatus').value
  };
  if (id) Object.assign(state.structures.find(x => x.id === id), data);
  else state.structures.unshift({ id: uid('s'), ...data });
  logAudit(`Saved structure "${name}"`);
  saveState(); closeModal(); renderNav(); renderCurrentView(); showToast('Structure saved');
}

function openDocModal() {
  openModal('form', 'Add Document', `
    <div class="form-group"><label>Document Title</label><input id="dTitle" class="form-control" placeholder="e.g. Brief.pdf" /></div>
    <div class="form-group"><label>Project</label><input id="dProj" class="form-control" value="${state.projects[0]?.name || ''}" /></div>
    <div class="modal-actions"><button class="btn" onclick="closeModal()">Cancel</button><button class="btn btn-primary" onclick="saveDoc()">Add Document</button></div>
  `);
}
function saveDoc() {
  const title = document.getElementById('dTitle').value.trim();
  if (!title) return showToast('Title required');
  state.documents.push({ id: uid('d'), title, project: document.getElementById('dProj').value.trim() || 'General', updated: new Date().toISOString().slice(0, 10), size: '—' });
  logAudit(`Added document "${title}"`);
  saveState(); closeModal(); renderCurrentView(); showToast('Document added');
}

function initializeOfflineSupport() {
  if (!state.lastSyncedAt && hasWorkspaceData() && loadOutbox().length === 0) {
    queueSync('existing_local_workspace');
  }
  window.addEventListener('online', () => {
    syncErrorMessage = '';
    showToast('Back online — syncing workspace');
    void flushOutbox();
  });
  window.addEventListener('offline', updateSyncStatus);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushOutbox();
  });
  window.setInterval(() => {
    if (navigator.onLine) void flushOutbox();
  }, SYNC_INTERVAL_MS);
  if ('serviceWorker' in navigator && isSecureAppOrigin()) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(error => {
        console.error('Offline app shell registration failed', error);
        showToast(`Offline cache unavailable: ${error.message}`);
      });
    });
  }
  updateSyncStatus();
}

// Init
renderNav();
renderCurrentView();
initializeOfflineSupport();
