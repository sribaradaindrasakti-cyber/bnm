// ISP MAPS — Bright Gen-Z FTTH GIS Interactive Prototype

// ==========================================
// 1. STATE & MOCK DATA (Sesuai PRD v1.0)
// ==========================================
let currentRole = 'owner'; // 'owner' | 'supervisor' | 'teknisi'
let currentUser = null;

function isAdminRole() {
  return currentRole === 'owner' || currentRole === 'supervisor';
}

function canTeknisiEditAsset(item) {
  if (!item) return false;
  if (item.type === 'CUSTOMER' || item.type === 'ODP' || item.type === 'ODC') return true;
  if (item.type === 'CABLE' && item.cableType === 'drop') return true;
  return false;
}

function getAllowedAreasForCurrentUser() {
  if (isAdminRole()) return null; // null = semua area
  const areas = currentUser && Array.isArray(currentUser.areas) ? currentUser.areas : [];
  if (areas.length === 0 || areas.includes('ALL')) return null;
  return areas;
}
let map;
let mapStyle = 'satellite'; // 'street' | 'satellite' (default: satellite)
let googleStreetLayer;
let googleSatelliteLayer;
let isPickingOnMap = false;
let pickPreviewMarker = null;
let searchPlaceMarker = null;
let searchHighlightMarker = null;
let searchedAssetId = null;
let userLocationMarker = null;
let userAccuracyCircle = null;
let fastCanvasRenderer = null;
let activeAreaScope = 'ALL'; // 'ALL' | 'Kebumen Kota' | 'Pejagoan' | 'Karanganyar' | ...
let editingAreaId = null;
let isDrawingPolygon = false;
let drawnPolygonPoints = [];
let areaEditorLayer = L.layerGroup();
let isDrawingCable = false;
let editingCableId = null;
let drawnCablePoints = [];
let cableEditorLayer = L.layerGroup();
const visibleCableTypes = {
  feeder: true,
  distribution: true,
  drop: true,
};
const layerGroups = {
  customers: L.layerGroup(),
  odps: L.layerGroup(),
  odcs: L.layerGroup(),
  jointboxes: L.layerGroup(),
  pops: L.layerGroup(),
  cables: L.layerGroup(),
  areas: L.layerGroup(),
};
const activeLayers = {
  customers: true,
  odps: true,
  odcs: true,
  jointboxes: true,
  pops: true,
  cables: true,
  areas: true,
};

let SERVICE_AREAS = [];

const HIOSO_OLT_ONUS = [];

const ASSETS = {
  odcs: [],
  jointboxes: [],
  pops: [],
  odps: [],
  customers: [],
  cables: [],
};

const DEFAULT_APPROVALS = [];

const DEFAULT_AUDIT_LOGS = [];

let APPROVALS = (() => {
  try {
    const saved = localStorage.getItem('bnm_approvals');
    return saved ? JSON.parse(saved) : DEFAULT_APPROVALS;
  } catch {
    return DEFAULT_APPROVALS;
  }
})();

let AUDIT_LOGS = (() => {
  try {
    const saved = localStorage.getItem('bnm_audit_logs');
    return saved ? JSON.parse(saved) : DEFAULT_AUDIT_LOGS;
  } catch {
    return DEFAULT_AUDIT_LOGS;
  }
})();

let supabaseSyncReady = false;
let supabaseConfigured = false;
let supabaseSaveTimer = null;
let supabaseSavePending = false;
let isHydratingFromSupabase = false;
let lastSupabaseUpdatedAt = null;
let supabaseErrorNotified = false;

function updateSupabaseStatusUI(mode, detail = '') {
  const el = document.getElementById('sidebarSyncStatus');
  if (!el) return;
  const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  if (mode === 'connected') {
    el.innerHTML = `
      <span class="sidebar-label truncate" title="Tersimpan ke Server (${escapeHtml(detail || nowStr)})">Sync: ${escapeHtml(detail || nowStr)}</span>
      <span class="flex items-center gap-1.5 text-emerald-600 font-semibold mx-auto lg:mx-0">
        <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
        <span class="sidebar-label">Terhubung ke Server</span>
      </span>
    `;
  } else if (mode === 'error') {
    el.innerHTML = `
      <span class="sidebar-label text-red-600 truncate" title="${escapeHtml(detail)}">DB Error</span>
      <span class="flex items-center gap-1.5 text-red-600 font-semibold mx-auto lg:mx-0" title="${escapeHtml(detail)}">
        <span class="w-2 h-2 rounded-full bg-red-500"></span>
        <span class="sidebar-label">Gagal</span>
      </span>
    `;
  } else {
    el.innerHTML = `
      <span class="sidebar-label text-amber-700 truncate" title="SUPABASE_URL / KEY belum diset di Vercel">Mode Lokal</span>
      <span class="flex items-center gap-1.5 text-amber-600 font-semibold mx-auto lg:mx-0">
        <span class="w-2 h-2 rounded-full bg-amber-500"></span>
        <span class="sidebar-label">Offline DB</span>
      </span>
    `;
  }
}

function buildAppStateSnapshot() {
  return {
    areas: SERVICE_AREAS,
    assets: ASSETS,
    olts: OLT_LIST,
    approvals: APPROVALS,
    auditLogs: AUDIT_LOGS,
    markerIcons: MARKER_ICONS,
    users: USERS,
    backupSettings: BACKUP_SETTINGS,
  };
}

async function flushSupabaseSync(keepalive = false) {
  if (!supabaseSyncReady || !supabaseConfigured || !location.protocol.startsWith('http')) return;
  clearTimeout(supabaseSaveTimer);
  supabaseSavePending = false;
  try {
    const res = await fetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildAppStateSnapshot()),
      keepalive,
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data && data.ok) {
      if (data.updatedAt) lastSupabaseUpdatedAt = data.updatedAt;
      updateSupabaseStatusUI('connected');
    } else if (data && data.error) {
      updateSupabaseStatusUI('error', data.error);
    }
  } catch (err) {
    updateSupabaseStatusUI('error', err && err.message ? err.message : 'Network error');
  }
}

function scheduleSupabaseSync() {
  if (isHydratingFromSupabase || !supabaseSyncReady || !supabaseConfigured || !location.protocol.startsWith('http')) return;
  supabaseSavePending = true;
  clearTimeout(supabaseSaveTimer);
  supabaseSaveTimer = setTimeout(() => {
    flushSupabaseSync(false);
  }, 400);
}

async function loadStateFromSupabase(isRefresh = false) {
  if (!location.protocol.startsWith('http')) {
    supabaseSyncReady = true;
    updateSupabaseStatusUI('unconfigured');
    return;
  }
  if (isRefresh && supabaseSavePending) return;
  try {
    const res = await fetch('/api/state', { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const errMsg = (data && data.error) || `HTTP ${res.status}`;
      updateSupabaseStatusUI('error', errMsg);
      if (!supabaseErrorNotified && typeof showToast === 'function') {
        supabaseErrorNotified = true;
        showToast(`⚠️ Supabase Error: ${errMsg}`, 'info');
      }
      supabaseSyncReady = true;
      return;
    }
    supabaseConfigured = Boolean(data && data.configured);
    if (!supabaseConfigured) {
      updateSupabaseStatusUI('unconfigured');
      if (!isRefresh && !supabaseErrorNotified && typeof showToast === 'function') {
        supabaseErrorNotified = true;
        showToast('⚠️ Mode Lokal: Env SUPABASE_URL & KEY belum aktif di server.', 'info');
      }
      supabaseSyncReady = true;
      return;
    }
    if (isRefresh && data.updatedAt && data.updatedAt === lastSupabaseUpdatedAt) {
      return;
    }
    const s = data && data.state;
    if (s && typeof s === 'object') {
      isHydratingFromSupabase = true;
      if (Array.isArray(s.areas)) SERVICE_AREAS = s.areas;
      if (s.assets && typeof s.assets === 'object') {
        ['odcs', 'jointboxes', 'pops', 'odps', 'customers', 'cables'].forEach(k => {
          if (Array.isArray(s.assets[k])) ASSETS[k] = s.assets[k];
        });
      }
      if (Array.isArray(s.olts)) {
        OLT_LIST = s.olts;
        localStorage.setItem('bnm_olts', JSON.stringify(OLT_LIST));
      }
      if (Array.isArray(s.approvals)) {
        APPROVALS = s.approvals;
        localStorage.setItem('bnm_approvals', JSON.stringify(APPROVALS));
      }
      if (Array.isArray(s.auditLogs)) {
        AUDIT_LOGS = s.auditLogs;
        localStorage.setItem('bnm_audit_logs', JSON.stringify(AUDIT_LOGS));
      }
      if (s.markerIcons && typeof s.markerIcons === 'object') {
        Object.assign(MARKER_ICONS, s.markerIcons);
        localStorage.setItem('bnm_marker_icons_v2', JSON.stringify(MARKER_ICONS));
      }
      if (s.backupSettings && typeof s.backupSettings === 'object') {
        BACKUP_SETTINGS = { ...BACKUP_SETTINGS, ...s.backupSettings };
        try { localStorage.setItem('bnm_backup_settings', JSON.stringify(BACKUP_SETTINGS)); } catch {}
      }
      if (Array.isArray(s.users) && s.users.length > 0) {
        USERS = ensureDefaultOwnerExists(s.users);
        localStorage.setItem('bnm_users', JSON.stringify(USERS));
        if (currentUser) {
          const fresh = USERS.find(u => u.id === currentUser.id || u.username === currentUser.username);
          if (fresh) {
            currentUser = fresh;
            const r = String(fresh.role || 'Teknisi').toLowerCase();
            currentRole = r === 'owner' ? 'owner' : (r === 'supervisor' ? 'supervisor' : 'teknisi');
          }
        }
      }

      lastSupabaseUpdatedAt = data.updatedAt || lastSupabaseUpdatedAt;
      supabaseSyncReady = true;

      // Jika loginScreen masih terbuka, coba pulihkan sesi menggunakan user terbaru dari Supabase
      const loginEl = document.getElementById('loginScreen');
      if (loginEl && !loginEl.classList.contains('hidden')) {
        checkSessionOnLoad(true);
      }

      syncScopeDropdown();
      renderMapAssets();
      renderAreaScopeCards();
      renderAssetTable();
      renderOltList();
      renderApprovals();
      renderUsers();
      renderAuditLogs();
      renderBackupSettingsUI();
      renderDashboard();
      renderHiosoOnuOptions();
      isHydratingFromSupabase = false;
      updateSupabaseStatusUI('connected');
      return;
    }

    // Jika tabel Supabase masih kosong, langsung upload data awal (termasuk USERS default) ke Supabase
    supabaseSyncReady = true;
    updateSupabaseStatusUI('connected', 'Siap');
    await flushSupabaseSync(false);
    return;
  } catch (err) {
    updateSupabaseStatusUI('error', err && err.message ? err.message : 'Koneksi gagal');
  }
  isHydratingFromSupabase = false;
  supabaseSyncReady = true;
}

async function forceSyncSupabaseNow() {
  if (!location.protocol.startsWith('http')) {
    showToast('Buka lewat server/Vercel untuk sinkronisasi Supabase.', 'info');
    return;
  }
  showToast('Menyinkronkan data dengan Server Supabase... 🔄', 'info');
  if (!supabaseConfigured) {
    await loadStateFromSupabase(false);
  }
  if (!supabaseConfigured) {
    showToast('⚠️ Supabase belum terkonfigurasi di Environment Variables Vercel!', 'info');
    return;
  }
  await flushSupabaseSync(false);
  await loadStateFromSupabase(false);
  showToast('🟢 Data berhasil disinkronkan dengan Server Supabase!', 'success');
}

window.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && supabaseSavePending) {
    flushSupabaseSync(true);
  } else if (document.visibilityState === 'visible') {
    loadStateFromSupabase(true);
  }
});
window.addEventListener('focus', () => loadStateFromSupabase(true));
setInterval(() => {
  if (document.visibilityState === 'visible') loadStateFromSupabase(true);
}, 12000);

function saveApprovalsAndAudit() {
  try {
    localStorage.setItem('bnm_approvals', JSON.stringify(APPROVALS));
    localStorage.setItem('bnm_audit_logs', JSON.stringify(AUDIT_LOGS));
  } catch {}
  scheduleSupabaseSync();
}

// ==========================================
// 2. INITIALIZE APP & LEAFLET MAP
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
  lucide.createIcons();
  initMap();
  renderMapAssets();
  renderAreaScopeCards();
  renderAssetTable();
  renderOltList();
  renderApprovals();
  renderUsers();
  renderAuditLogs();
  renderBackupSettingsUI();
  renderDashboard();
  setupSearch();
  initSidebarState();
  checkSessionOnLoad();
  loadStateFromSupabase();
});

function initSidebarState() {
  if (localStorage.getItem('bnm_sidebar_collapsed') === '1') {
    applySidebarCollapsed(true, false);
  }
  if (localStorage.getItem('bnm_dock_labels') === '1') {
    toggleMapDockLabels(true);
  }
}

function toggleMapDockLabels(forceState = null) {
  const dock = document.getElementById('mapActionDock');
  const btn = document.getElementById('btnToggleDockLabels');
  if (!dock) return;
  const show = typeof forceState === 'boolean' ? forceState : !dock.classList.contains('show-labels');
  dock.classList.toggle('show-labels', show);
  if (btn) {
    btn.classList.toggle('bg-[#EFF6FF]', show);
    btn.classList.toggle('text-[#3978E8]', show);
  }
  try { localStorage.setItem('bnm_dock_labels', show ? '1' : '0'); } catch {}
}

function toggleSidebar() {
  const sidebar = document.getElementById('desktopSidebar');
  if (!sidebar) return;
  const nextCollapsed = !sidebar.classList.contains('collapsed');
  applySidebarCollapsed(nextCollapsed, true);
}

function applySidebarCollapsed(collapsed, invalidateMap = true) {
  const sidebar = document.getElementById('desktopSidebar');
  const icon = document.getElementById('sidebarToggleIcon');
  if (!sidebar) return;

  sidebar.classList.toggle('collapsed', collapsed);
  sidebar.classList.toggle('w-64', !collapsed);
  localStorage.setItem('bnm_sidebar_collapsed', collapsed ? '1' : '0');

  if (icon) {
    icon.setAttribute('data-lucide', collapsed ? 'panel-left-open' : 'panel-left-close');
    lucide.createIcons();
  }

  if (invalidateMap && map) {
    setTimeout(() => map.invalidateSize(), 220);
  }
}

let lastMarkerScale = '';
function syncMarkerScaleWithZoom(zoom) {
  const mapEl = document.getElementById('map');
  if (!mapEl) return;
  let scale = 1;
  if (zoom >= 17.5) scale = 1.08;
  else if (zoom >= 16) scale = 1;
  else if (zoom >= 14.5) scale = 0.86;
  else if (zoom >= 13.5) scale = 0.72;
  else if (zoom >= 12.5) scale = 0.58;
  else scale = 0.46;
  const next = String(scale);
  if (next === lastMarkerScale) return;
  lastMarkerScale = next;
  mapEl.style.setProperty('--marker-scale', next);
}

function initMap() {
  fastCanvasRenderer = (typeof L !== 'undefined' && typeof L.canvas === 'function')
    ? L.canvas({ padding: 0.5 })
    : undefined;

  map = L.map('map', {
    zoomControl: false,
    preferCanvas: true,
    renderer: fastCanvasRenderer,
    zoomAnimation: true,
    markerZoomAnimation: true,
    fadeAnimation: false,
    zoomSnap: 1,
    zoomDelta: 1,
    wheelPxPerZoomLevel: 60,
    wheelDebounceTime: 40,
  }).setView([-7.6718, 109.6612], 16);

  syncMarkerScaleWithZoom(map.getZoom());
  map.on('zoomanim', (e) => syncMarkerScaleWithZoom(e.zoom));
  map.on('zoomend', () => syncMarkerScaleWithZoom(map.getZoom()));

  let viewportRenderTimer = null;
  map.on('moveend zoomend', () => {
    clearTimeout(viewportRenderTimer);
    viewportRenderTimer = setTimeout(() => {
      renderCustomersLayer();
    }, 60);
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (map) map.invalidateSize({ animate: false }); }, 150);
  });

  L.control.zoom({ position: 'bottomright' }).addTo(map);

  // Google Maps Style Tiles (Street & Hybrid Satellite)
  googleStreetLayer = L.tileLayer('https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
    subdomains: ['0', '1', '2', '3'],
    attribution: '&copy; Google Maps',
    maxZoom: 21,
    updateWhenZooming: false,
    updateWhenIdle: true,
    keepBuffer: 2,
  });

  googleSatelliteLayer = L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
    subdomains: ['0', '1', '2', '3'],
    attribution: '&copy; Google Maps Satellite',
    maxZoom: 21,
    updateWhenZooming: false,
    updateWhenIdle: true,
    keepBuffer: 2,
  });

  googleSatelliteLayer.addTo(map);
  Object.values(layerGroups).forEach(lg => lg.addTo(map));
  areaEditorLayer.addTo(map);
  cableEditorLayer.addTo(map);
  const styleLbl = document.getElementById('mapStyleLabel');
  if (styleLbl) styleLbl.textContent = 'Mode: Peta';

  // Listener untuk mode "Tempel Titik di Peta", "Gambar Poligon Wilayah", & "Gambar Jalur Kabel"
  map.on('click', (e) => {
    if (isDrawingCable) {
      const lat = parseFloat(e.latlng.lat.toFixed(6));
      const lng = parseFloat(e.latlng.lng.toFixed(6));
      drawnCablePoints.push([lat, lng]);
      renderDrawingCable();
      return;
    }

    if (isDrawingPolygon) {
      const lat = parseFloat(e.latlng.lat.toFixed(6));
      const lng = parseFloat(e.latlng.lng.toFixed(6));
      drawnPolygonPoints.push([lat, lng]);
      renderDrawingPolygon();
      return;
    }

    if (!isPickingOnMap) return;
    const { lat, lng } = e.latlng;
    document.getElementById('newAssetLat').value = lat.toFixed(6);
    document.getElementById('newAssetLng').value = lng.toFixed(6);
    document.getElementById('modalCoordsHint').textContent = `Titik ditempel dari peta (${lat.toFixed(5)}, ${lng.toFixed(5)})`;

    if (pickPreviewMarker) map.removeLayer(pickPreviewMarker);
    pickPreviewMarker = L.marker([lat, lng]).addTo(map);

    cancelPickOnMap(false);
    document.getElementById('addModal').classList.remove('hidden');
    showToast('Titik berhasil ditempel dari peta! 📍', 'success');
  });
}

function applyMapStyleVisual(nextStyle, showNotify = false) {
  const targetStyle = nextStyle === 'street' ? 'street' : 'satellite';
  mapStyle = targetStyle;
  const label = document.getElementById('mapStyleLabel');
  if (label) label.textContent = targetStyle === 'satellite' ? 'Mode: Peta' : 'Mode: Satelit';

  if (map && googleStreetLayer && googleSatelliteLayer) {
    if (targetStyle === 'satellite') {
      if (map.hasLayer(googleStreetLayer)) map.removeLayer(googleStreetLayer);
      if (!map.hasLayer(googleSatelliteLayer)) googleSatelliteLayer.addTo(map);
      if (typeof googleSatelliteLayer.bringToBack === 'function') googleSatelliteLayer.bringToBack();
    } else {
      if (map.hasLayer(googleSatelliteLayer)) map.removeLayer(googleSatelliteLayer);
      if (!map.hasLayer(googleStreetLayer)) googleStreetLayer.addTo(map);
      if (typeof googleStreetLayer.bringToBack === 'function') googleStreetLayer.bringToBack();
    }
  }
  if (showNotify) {
    showToast(
      targetStyle === 'satellite'
        ? 'Tampilan Google Maps Satelit aktif 🛰️'
        : 'Tampilan Google Maps Peta Jalan aktif 🗺️',
      'info'
    );
  }
}

function toggleMapStyle() {
  if (!map || !googleStreetLayer || !googleSatelliteLayer) return;
  const next = mapStyle === 'street' ? 'satellite' : 'street';
  applyMapStyleVisual(next, true);
  saveUserMapPrefs();
}

function renderDashboard() {
  const custs = getVisibleAssets(ASSETS.customers);
  const odps = getVisibleAssets(ASSETS.odps);
  const cables = getVisibleAssets(ASSETS.cables);
  const activeCust = custs.filter(c => c.status === 'active').length;
  const fullOdps = odps.filter(o => (o.usedPorts || 0) >= (o.capacity || 8)).length;
  const totalMeters = cables.reduce((s, c) => s + (parseFloat(c.estLengthM) || 0), 0);
  const allTechs = USERS.filter(u => String(u.role || '').toLowerCase() === 'teknisi');
  const activeTechs = allTechs.filter(u => u.active).length;

  const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setTxt('kpiCustomersCount', String(custs.length));
  setTxt('kpiCustomersSub', `${activeCust} Aktif`);
  setTxt('kpiOdpsCount', String(odps.length));
  setTxt('kpiOdpsFullBadge', `${fullOdps} ODP Penuh`);
  const kmEl = document.getElementById('kpiCableKm');
  if (kmEl) kmEl.innerHTML = `${(totalMeters / 1000).toFixed(2)} <span class="text-lg font-semibold text-[#64748B]">km</span>`;
  setTxt('kpiActiveTechs', `${activeTechs} / ${allTechs.length}`);

  const utilEl = document.getElementById('kpiOdpUtilList');
  if (utilEl) {
    if (odps.length === 0) {
      utilEl.innerHTML = '<div class="text-xs text-[#64748B] py-4 text-center">Belum ada data ODP terpasang.</div>';
    } else {
      const topOdps = [...odps]
        .sort((a, b) => ((b.usedPorts || 0) / Math.max(1, b.capacity || 8)) - ((a.usedPorts || 0) / Math.max(1, a.capacity || 8)))
        .slice(0, 5);
      utilEl.innerHTML = topOdps.map(o => {
        const cap = Math.max(1, parseInt(o.capacity || 8, 10));
        const used = Math.max(0, parseInt(o.usedPorts || 0, 10));
        const pct = Math.min(100, Math.round((used / cap) * 100));
        const barColor = pct >= 100 ? 'bg-[#E96CA8]' : (pct >= 70 ? 'bg-[#3978E8]' : 'bg-emerald-500');
        const txtColor = pct >= 100 ? 'text-[#E96CA8]' : (pct >= 70 ? 'text-[#3978E8]' : 'text-emerald-600');
        return `
          <div>
            <div class="flex justify-between text-xs font-semibold mb-1.5">
              <span class="text-[#1E293B]">${escapeHtml(o.code)} (${escapeHtml(o.name)})</span>
              <span class="${txtColor} font-mono">${used} / ${cap} Port (${pct}%)</span>
            </div>
            <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
              <div class="h-full ${barColor} rounded-full" style="width: ${pct}%"></div>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  const actEl = document.getElementById('kpiRecentActivityList');
  if (actEl) {
    if (AUDIT_LOGS.length === 0) {
      actEl.innerHTML = '<div class="text-xs text-[#64748B] py-4 text-center">Belum ada aktivitas tercatat.</div>';
    } else {
      actEl.innerHTML = AUDIT_LOGS.slice(0, 5).map(l => `
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-100">
          <div class="font-semibold text-[#1E293B]">${escapeHtml(l.actor || 'Sistem')} • ${escapeHtml(l.obj || l.action)}</div>
          <div class="text-[#64748B] mt-0.5">${escapeHtml(l.summary || '')}</div>
        </div>
      `).join('');
    }
  }
}

function getVisibleAssets(list) {
  let result = list;
  const allowedAreas = getAllowedAreasForCurrentUser();
  if (allowedAreas) {
    result = result.filter(item => allowedAreas.includes(item.area));
  }
  if (activeAreaScope !== 'ALL') {
    result = result.filter(item => item.area === activeAreaScope);
  }
  return result;
}

function getAssetSearchedSubtitle(item) {
  if (!item) return '';
  if (item.type === 'CUSTOMER') {
    return [item.code, item.odpCode || item.package || item.area].filter(Boolean).join(' • ');
  }
  if (item.type === 'ODP') {
    return `${item.code || 'ODP'} • ${item.usedPorts ?? 0}/${item.capacity ?? 8} Port`;
  }
  return [item.code, item.area].filter(Boolean).join(' • ');
}

function renderMapAssets() {
  Object.values(layerGroups).forEach(lg => lg.clearLayers());

  // 0. Area Scope Polygons
  const visibleAreas = currentRole === 'teknisi'
    ? SERVICE_AREAS.filter(a => a.name === 'Kebumen Kota')
    : (activeAreaScope === 'ALL' ? SERVICE_AREAS : SERVICE_AREAS.filter(a => a.name === activeAreaScope));

  visibleAreas.forEach(area => {
    const poly = L.polygon(area.polygon, {
      color: area.color,
      weight: 2.5,
      dashArray: '8, 6',
      fillColor: area.color,
      fillOpacity: activeAreaScope === area.name ? 0.14 : 0.06
    });
    poly.bindTooltip(`📍 Scope: ${area.name} (${area.code})`, { sticky: true });
    poly.bindPopup(`
      <div style="font-family:'Plus Jakarta Sans',sans-serif; min-width:200px;">
        <div style="font-weight:800; font-size:13px; margin-bottom:2px;">📍 Wilayah ${area.name}</div>
        <div style="font-size:11px; color:#64748b; margin-bottom:8px; font-family:'JetBrains Mono',monospace;">${area.code}</div>
        <div style="display:flex; flex-direction:column; gap:6px;">
          <button onclick="selectAreaScope('${area.name}')" style="width:100%; padding:6px 10px; border-radius:10px; background:#C4FF4D; border:2px solid #0F172A; font-weight:700; font-size:11px; cursor:pointer;">
            🔍 Filter Peta Wilayah Ini
          </button>
          ${isAdminRole() ? `
            <button onclick="openEditAreaInfoModal('${area.id}')" style="width:100%; padding:6px 10px; border-radius:10px; background:#FFFFFF; border:2px solid #0F172A; font-weight:700; font-size:11px; cursor:pointer;">
              ⚙️ Edit Info Scope
            </button>
            <button onclick="startEditAreaPolygon('${area.id}')" style="width:100%; padding:6px 10px; border-radius:10px; background:#FDE047; border:2px solid #0F172A; font-weight:700; font-size:11px; cursor:pointer;">
              ✏️ Gambar Ulang Poligon
            </button>
          ` : ''}
        </div>
      </div>
    `);
    layerGroups.areas.addLayer(poly);
  });

  // 1. Cables (Polylines: 1. Biru Feeder solid, 2. Oranye Distribusi solid, 3. Kuning DropCore putus-putus)
  const cableStyleMap = {
    feeder: { color: '#2563EB', weight: 5, dash: null, label: 'Feeder (Backbone)' },
    distribution: { color: '#F97316', weight: 4, dash: null, label: 'Feeder Distribusi' },
    drop: { color: '#FACC15', weight: 3.5, dash: '4, 4', label: 'DropCore (End User)' },
  };

  getVisibleAssets(ASSETS.cables)
    .filter(cbl => visibleCableTypes[cbl.cableType] !== false)
    .forEach(cbl => {
      const st = cableStyleMap[cbl.cableType] || cableStyleMap.distribution;
      const isSearched = Boolean(searchedAssetId && cbl.id === searchedAssetId);
      // Casing tipis gelap untuk DropCore kuning agar kontras di peta terang
      const routeCoords = cbl.coords.map(pt => [pt[0], pt[1]]);
      if (isSearched) {
        const haloOpts = { color: '#F59E0B', weight: 13, opacity: 0.85, className: 'gz-cable-searched-halo' };
        if (typeof L.svg === 'function') haloOpts.renderer = L.svg();
        const searchHalo = L.polyline(routeCoords, haloOpts);
        searchHalo.on('click', () => onCableClick(cbl));
        layerGroups.cables.addLayer(searchHalo);
      }
      if (cbl.cableType === 'drop') {
        const casing = L.polyline(routeCoords, { color: '#0F172A', weight: isSearched ? 8 : 6, opacity: isSearched ? 0.8 : 0.55 });
        casing.on('click', () => onCableClick(cbl));
        layerGroups.cables.addLayer(casing);
      }
      const poly = L.polyline(routeCoords, {
        color: isSearched ? '#FEF08A' : st.color,
        weight: isSearched ? st.weight + 2 : st.weight,
        dashArray: st.dash,
        opacity: 0.98
      });
      poly.on('click', () => onCableClick(cbl));
      poly.bindTooltip(`${isSearched ? '🎯 DICARI • ' : ''}${cbl.code} • ${st.label} (${cbl.cores} Core • ${cbl.estLengthM}m)`, { sticky: true });
      layerGroups.cables.addLayer(poly);
    });

  const canDragMarkers = isAdminRole();

  // 2. ODCs (Draggable hanya untuk Owner & Supervisor)
  getVisibleAssets(ASSETS.odcs).forEach(odc => {
    const isSearched = Boolean(searchedAssetId && odc.id === searchedAssetId);
    const icon = buildMarkerDivIcon('ODC', odc.code, {
      defaultClass: 'gz-pin-odc',
      isSearched,
      searchedLabel: odc.name || odc.code,
      searchedSubLabel: getAssetSearchedSubtitle(odc)
    });
    const m = L.marker([odc.lat, odc.lng], { icon, draggable: canDragMarkers, zIndexOffset: isSearched ? 1400 : 0 });
    m.on('click', () => openDetailPanel(odc));
    if (canDragMarkers) attachDraggableMarkerHandler(m, odc);
    layerGroups.odcs.addLayer(m);
  });

  // 3. ODPs (Draggable hanya untuk Owner & Supervisor)
  getVisibleAssets(ASSETS.odps).forEach(odp => {
    const isFull = odp.usedPorts >= odp.capacity;
    const isSearched = Boolean(searchedAssetId && odp.id === searchedAssetId);
    const icon = buildMarkerDivIcon('ODP', `${odp.code} (${odp.usedPorts}/${odp.capacity})`, {
      defaultClass: `gz-pin-odp ${isFull ? 'full' : ''}`,
      isFull,
      isSearched,
      searchedLabel: odp.name || odp.code,
      searchedSubLabel: getAssetSearchedSubtitle(odp)
    });
    const m = L.marker([odp.lat, odp.lng], { icon, draggable: canDragMarkers, zIndexOffset: isSearched ? 1400 : 0 });
    m.on('click', () => openDetailPanel(odp));
    if (canDragMarkers) attachDraggableMarkerHandler(m, odp);
    layerGroups.odps.addLayer(m);
  });

  // 4. Customers (Canvas 60fps untuk ribuan data; DOM marker hanya saat zoom dekat & jumlah di viewport <= 120)
  renderCustomersLayer();

  // 5. Joint Boxes (Draggable hanya untuk Owner & Supervisor)
  getVisibleAssets(ASSETS.jointboxes).forEach(jb => {
    const isSearched = Boolean(searchedAssetId && jb.id === searchedAssetId);
    const icon = buildMarkerDivIcon('JOINT_BOX', jb.code, {
      defaultClass: 'gz-pin-jointbox',
      isSearched,
      searchedLabel: jb.name || jb.code,
      searchedSubLabel: getAssetSearchedSubtitle(jb)
    });
    const m = L.marker([jb.lat, jb.lng], { icon, draggable: canDragMarkers, zIndexOffset: isSearched ? 1400 : 0 });
    m.on('click', () => openDetailPanel(jb));
    if (canDragMarkers) attachDraggableMarkerHandler(m, jb);
    layerGroups.jointboxes.addLayer(m);
  });

  // 6. POPs (Draggable hanya untuk Owner & Supervisor)
  getVisibleAssets(ASSETS.pops).forEach(pop => {
    const isSearched = Boolean(searchedAssetId && pop.id === searchedAssetId);
    const icon = buildMarkerDivIcon('POP', pop.code, {
      defaultClass: 'gz-pin-pop',
      isSearched,
      searchedLabel: pop.name || pop.code,
      searchedSubLabel: getAssetSearchedSubtitle(pop)
    });
    const m = L.marker([pop.lat, pop.lng], { icon, draggable: canDragMarkers, zIndexOffset: isSearched ? 1400 : 0 });
    m.on('click', () => openDetailPanel(pop));
    if (canDragMarkers) attachDraggableMarkerHandler(m, pop);
    layerGroups.pops.addLayer(m);
  });

  // Update badge counts
  const counts = {
    customers: getVisibleAssets(ASSETS.customers).length,
    odps: getVisibleAssets(ASSETS.odps).length,
    odcs: getVisibleAssets(ASSETS.odcs).length,
    jointboxes: getVisibleAssets(ASSETS.jointboxes).length,
    pops: getVisibleAssets(ASSETS.pops).length,
    cables: getVisibleAssets(ASSETS.cables).length,
  };
  Object.entries(counts).forEach(([k, v]) => {
    const el = document.getElementById(`count-${k}`);
    if (el) el.textContent = `(${v})`;
  });
  scheduleSupabaseSync();
}

function renderCustomersLayer() {
  if (!layerGroups || !layerGroups.customers) return;
  layerGroups.customers.clearLayers();

  const canDragMarkers = isAdminRole();
  const visibleCusts = getVisibleAssets(ASSETS.customers);
  const zoom = (map && typeof map.getZoom === 'function') ? map.getZoom() : 16;
  const bounds = (map && typeof map.getBounds === 'function') ? map.getBounds().pad(0.2) : null;

  // Khusus pelanggan: jika data banyak (> 80) dan peta sedang zoom out (< 15),
  // sembunyikan ikon rumah agar tetap ringan (kecuali pelanggan yang sedang dicari).
  let toRender = [];
  if (visibleCusts.length > 80 && zoom < 15) {
    if (searchedAssetId) {
      toRender = visibleCusts.filter(c => c.id === searchedAssetId);
    }
  } else {
    const inView = bounds
      ? visibleCusts.filter(c => bounds.contains([c.lat, c.lng]) || (searchedAssetId && c.id === searchedAssetId))
      : visibleCusts;

    // Batasi jumlah ikon rumah yang tampil di layar saat zoom menengah agar geser/zoom tetap mulus
    const maxOnScreen = zoom >= 17 ? 220 : (zoom >= 16 ? 140 : 80);
    if (inView.length <= maxOnScreen) {
      toRender = inView;
    } else {
      const step = Math.ceil(inView.length / maxOnScreen);
      toRender = inView.filter((c, idx) => (searchedAssetId && c.id === searchedAssetId) || idx % step === 0);
    }
  }

  toRender.forEach(cust => {
    const isPending = cust.status === 'pending_installation';
    const isSearched = Boolean(searchedAssetId && cust.id === searchedAssetId);
    const icon = buildMarkerDivIcon('CUSTOMER', '', {
      defaultClass: `gz-pin-customer ${isPending ? 'pending' : ''}`,
      isPending,
      title: canDragMarkers ? `${cust.name} (Geser untuk ubah koordinat)` : cust.name,
      isSearched,
      searchedLabel: cust.name || cust.code,
      searchedSubLabel: getAssetSearchedSubtitle(cust)
    });
    const m = L.marker([cust.lat, cust.lng], { icon, draggable: canDragMarkers, zIndexOffset: isSearched ? 1400 : 0 });
    m.on('click', () => openDetailPanel(cust));
    if (canDragMarkers) attachDraggableMarkerHandler(m, cust);
    layerGroups.customers.addLayer(m);
  });
}

function syncLinkedCablesForAsset(asset) {
  if (!asset || asset.lat === undefined || asset.lng === undefined) return;
  ASSETS.cables.forEach(cbl => {
    if (!Array.isArray(cbl.coords) || cbl.coords.length === 0) return;
    let changed = false;
    if (cbl.fromAssetId === asset.id) {
      cbl.coords[0] = [asset.lat, asset.lng];
      changed = true;
    }
    if (cbl.toAssetId === asset.id) {
      cbl.coords[cbl.coords.length - 1] = [asset.lat, asset.lng];
      changed = true;
    } else if (!cbl.toAssetId && asset.type === 'CUSTOMER' && cbl.cableType === 'drop' && cbl.code === `CBL-DROP-${asset.code}`) {
      cbl.toAssetId = asset.id;
      cbl.coords[cbl.coords.length - 1] = [asset.lat, asset.lng];
      changed = true;
    }
    if (changed && typeof computeRouteLengthMeters === 'function') {
      cbl.estLengthM = computeRouteLengthMeters(cbl.coords);
    }
  });
}

function attachDraggableMarkerHandler(marker, asset) {
  marker.on('dragend', (ev) => {
    if (!isAdminRole()) {
      ev.target.setLatLng([asset.lat, asset.lng]);
      showToast('Akses ditolak: Hanya Owner & Supervisor yang dapat menggeser koordinat langsung di peta. Gunakan Edit Data → Pilih Koordinat 🔒', 'info');
      return;
    }

    const pos = ev.target.getLatLng();
    const newLat = parseFloat(pos.lat.toFixed(6));
    const newLng = parseFloat(pos.lng.toFixed(6));

    if (newLat < -90 || newLat > 90 || newLng < -180 || newLng > 180) {
      ev.target.setLatLng([asset.lat, asset.lng]);
      showToast('Koordinat di luar rentang valid!', 'info');
      return;
    }

    const oldCoords = `${asset.lat.toFixed(5)}, ${asset.lng.toFixed(5)}`;
    const newCoords = `${newLat.toFixed(5)}, ${newLng.toFixed(5)}`;
    const moduleType = asset.type || 'ASSET';

    if (oldCoords === newCoords) {
      ev.target.setLatLng([asset.lat, asset.lng]);
      return;
    }

    const label = asset.name ? `${asset.code} (${asset.name})` : asset.code;
    const confirmed = confirm(
      `Konfirmasi geser koordinat ${moduleType} ${label}?\n\n` +
      `Koordinat lama: ${oldCoords}\n` +
      `Koordinat baru: ${newCoords}\n\n` +
      `Klik OK untuk memindahkan koordinat, atau Cancel untuk mengembalikan ke posisi semula.`
    );
    if (!confirmed) {
      ev.target.setLatLng([asset.lat, asset.lng]);
      showToast(`Geser koordinat ${asset.code} dibatalkan.`, 'info');
      return;
    }

    if (currentRole === 'teknisi' && !canTeknisiEditAsset(asset)) {
      ev.target.setLatLng([asset.lat, asset.lng]);
      showToast('Akses ditolak (403): Teknisi hanya dapat menggeser koordinat Pelanggan, ODP, dan ODC 🔒', 'info');
      return;
    }

    asset.lat = newLat;
    asset.lng = newLng;
    syncLinkedCablesForAsset(asset);
    AUDIT_LOGS.unshift({
      ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
      actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
      action: `${moduleType.toLowerCase()}.move_marker`,
      obj: asset.code,
      summary: `Geser koordinat (${oldCoords} → ${newCoords})`
    });
    saveApprovalsAndAudit();
    renderMapAssets();
    renderAuditLogs();
    renderAssetTable();
    openDetailPanel(asset);
    showToast(`Koordinat ${asset.code} & jalur kabel terkait diperbarui 📍`, 'success');
  });
}

// ==========================================
// 3. DETAIL PANEL (DESKTOP SIDEBAR / MOBILE SHEET)
// ==========================================
function getAssetMapCoordinates(item) {
  if (!item) return null;
  if (typeof item.lat === 'number' && typeof item.lng === 'number' && !isNaN(item.lat) && !isNaN(item.lng)) {
    return [item.lat, item.lng];
  }
  const latNum = parseFloat(item.lat);
  const lngNum = parseFloat(item.lng);
  if (!isNaN(latNum) && !isNaN(lngNum)) {
    return [latNum, lngNum];
  }
  if (Array.isArray(item.coords) && item.coords.length > 0) {
    const mid = item.coords[Math.floor(item.coords.length / 2)];
    if (Array.isArray(mid) && mid.length >= 2) {
      const mLat = parseFloat(mid[0]);
      const mLng = parseFloat(mid[1]);
      if (!isNaN(mLat) && !isNaN(mLng)) return [mLat, mLng];
    }
  }
  return null;
}

function getAssetGoogleMapsUrl(item) {
  const coords = getAssetMapCoordinates(item);
  if (!coords) return '';
  return `https://www.google.com/maps?q=${coords[0]},${coords[1]}`;
}

function openDetailPanel(item, opts = {}) {
  if (!item) return;
  if (!opts.fromSearch && searchedAssetId && searchedAssetId !== item.id) {
    searchedAssetId = null;
    if (typeof renderMapAssets === 'function') renderMapAssets();
  }

  const panel = document.getElementById('detailPanel');
  const badge = document.getElementById('detailTypeBadge');
  const codeEl = document.getElementById('detailCode');
  const body = document.getElementById('detailBody');
  const footer = document.getElementById('detailFooter');
  const headerGmapsBtn = document.getElementById('detailHeaderGmapsBtn');
  const gmapsUrl = getAssetGoogleMapsUrl(item);

  panel.classList.remove('hidden');
  panel.classList.add('flex');

  badge.textContent = item.type;
  codeEl.textContent = item.code;

  if (headerGmapsBtn) {
    if (gmapsUrl) {
      headerGmapsBtn.href = gmapsUrl;
      headerGmapsBtn.classList.remove('hidden');
      headerGmapsBtn.classList.add('flex');
    } else {
      headerGmapsBtn.href = '#';
      headerGmapsBtn.classList.add('hidden');
      headerGmapsBtn.classList.remove('flex');
    }
  }

  let statusHtml = '';
  if (item.status === 'active') {
    statusHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700 border border-emerald-200"><i data-lucide="check-circle-2" class="w-3.5 h-3.5"></i> Aktif</span>`;
  } else if (item.status === 'full') {
    statusHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-orange-100 text-coral border border-orange-200"><i data-lucide="alert-circle" class="w-3.5 h-3.5"></i> Penuh (8/8)</span>`;
  } else if (item.status === 'maintenance') {
    statusHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-700 border border-amber-200"><i data-lucide="wrench" class="w-3.5 h-3.5"></i> Maintenance</span>`;
  } else {
    statusHtml = `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-yellow-100 text-amber-800 border border-yellow-300"><i data-lucide="clock" class="w-3.5 h-3.5"></i> Pending Pasang</span>`;
  }

  let specificHtml = '';
  if (item.type === 'ODP') {
    const pct = Math.round((item.usedPorts / item.capacity) * 100);
    const odpCustomers = ASSETS.customers.filter(c => (c.odpCode || '').toUpperCase() === item.code.toUpperCase());
    const portSlotsHtml = Array.from({ length: item.capacity || 8 }, (_, idx) => {
      const portLabel = `Port ${idx + 1}`;
      const occ = odpCustomers.find(c => (c.odpPort || '').toLowerCase().startsWith(portLabel.toLowerCase()));
      if (occ) {
        return `<div class="px-2 py-1 bg-rose-50 border border-rose-300 text-[10px] font-mono truncate" title="${escapeHtml(occ.name)}">🔴 <b>P${idx + 1}</b>: ${escapeHtml(occ.name)}</div>`;
      }
      return `<button type="button" onclick="openAddCustomerFromOdp('${item.id}', '${portLabel}')" class="px-2 py-1 bg-emerald-50 hover:bg-limepop hover:text-white border border-emerald-300 text-[10px] font-mono text-left truncate" title="Klik untuk tambah pelanggan di ${portLabel}">🟢 <b>P${idx + 1}</b>: Kosong</button>`;
    }).join('');

    specificHtml = `
      <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
        <div class="flex justify-between text-xs font-bold">
          <span>Kapasitas Port ODP</span>
          <span class="font-mono">${item.usedPorts} / ${item.capacity} Port (${pct}%)</span>
        </div>
        <div class="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
          <div class="h-full ${pct >= 100 ? 'bg-coral' : 'bg-cobalt'} rounded-full" style="width:${pct}%"></div>
        </div>
        <div class="pt-1">
          <div class="text-[10px] font-mono font-bold text-slate-500 uppercase mb-1.5">Daftar Port Splitter (1–${item.capacity})</div>
          <div class="grid grid-cols-2 gap-1 max-h-36 overflow-y-auto">${portSlotsHtml}</div>
        </div>
        <button type="button" onclick="openAddCustomerFromOdp('${item.id}')" class="w-full py-2 px-3 bg-limepop hover:bg-[#2563EB] text-white border border-slate-200 text-xs font-bold flex items-center justify-center gap-1.5">
          ➕ Tambah Pelanggan &amp; DropCore di ODP Ini
        </button>
      </div>
      <div class="p-3.5 rounded-2xl bg-purple-50 border border-purple-200 space-y-2">
        <div class="text-[11px] font-bold text-lilac uppercase tracking-wider">Sumber OLT & Konektivitas</div>
        <div class="grid grid-cols-3 gap-1.5 text-[11px]">
          <div class="p-2 rounded-xl bg-white border border-purple-100">
            <div class="text-[10px] text-slate-400 font-semibold">OLT</div>
            <div class="font-mono font-bold text-ink truncate" title="${item.oltName || '-'}">${item.oltName || '-'}</div>
          </div>
          <div class="p-2 rounded-xl bg-white border border-purple-100">
            <div class="text-[10px] text-slate-400 font-semibold">Merk</div>
            <div class="font-bold text-ink truncate" title="${item.oltBrand || '-'}">${item.oltBrand || '-'}</div>
          </div>
          <div class="p-2 rounded-xl bg-white border border-purple-100">
            <div class="text-[10px] text-slate-400 font-semibold">PON</div>
            <div class="font-mono font-bold text-lilac truncate">${item.ponPort || '-'}</div>
          </div>
        </div>
        <div class="text-xs font-mono font-semibold text-slate-700">${item.oltName || 'OLT'} (${item.ponPort || 'PON'}) → ${item.parentOdc} → <span class="text-cobalt font-bold">${item.code}</span></div>
      </div>
    `;
  } else if (item.type === 'CUSTOMER') {
    const rxVal = parseFloat(item.rxPowerDbm);
    let rxBadge = '<span class="px-2 py-0.5 text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-300">Belum diukur</span>';
    if (!isNaN(rxVal)) {
      const rxText = `${rxVal.toFixed(2)} dBm`;
      const ponLabel = String(item.ponPort || '-').replace(/'/g, '');
      const custLabel = String(item.name || '-').replace(/'/g, '');
      const copyLine = `${ponLabel} | ${custLabel} | ${rxText}`;
      const copyBtn = `<button type="button" onclick="copyRedamanText('${copyLine}', 'Redaman ${escapeHtml(custLabel)}')" title="Salin PON, Nama & Redaman" class="ml-1.5 px-1.5 py-0.5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-700">📋 Salin</button>`;
      if (rxVal >= -24) {
        rxBadge = `<span class="px-2 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-300">🟢 ${rxVal.toFixed(1)} dBm (Normal)</span>${copyBtn}`;
      } else if (rxVal >= -27) {
        rxBadge = `<span class="px-2 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">🟡 ${rxVal.toFixed(1)} dBm (Waspada)</span>${copyBtn}`;
      } else {
        rxBadge = `<span class="px-2 py-0.5 text-[10px] font-bold bg-red-100 text-coral border border-red-300">🔴 ${rxVal.toFixed(1)} dBm (Tinggi)</span>${copyBtn}`;
      }
    }

    specificHtml = `
      <div class="grid grid-cols-2 gap-2 text-xs">
        <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
          <div class="text-slate-400 font-semibold">Paket</div>
          <div class="font-bold text-ink mt-0.5">${item.package}</div>
        </div>
        <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
          <div class="text-slate-400 font-semibold">No. HP Pelanggan</div>
          <div class="font-mono font-bold text-ink mt-0.5">${item.phone || '-'}</div>
        </div>
      </div>
      <div class="p-3.5 bg-slate-50 border border-slate-200 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-bold text-cobalt uppercase tracking-wider">${item.oltCode || 'OLT Terhubung'}</span>
          <div class="flex items-center gap-1">
            <button onclick="toggleEditCustomerOltPon('${item.id}')" class="px-2 py-0.5 bg-butter hover:bg-yellow-300 border border-slate-200 text-[10px] font-bold">✏️ Update PON</button>
            <button onclick="syncSingleCustomerRx('${item.id}')" class="px-2 py-0.5 bg-white hover:bg-butter border border-slate-200 text-[10px] font-bold">🔄 Sync Rx</button>
          </div>
        </div>
        <div class="flex items-center justify-between text-xs">
          <span class="text-slate-500 font-semibold">Redaman (Rx):</span>
          ${rxBadge}
        </div>
        <div class="text-[11px] font-mono text-slate-600">
          ${item.ponPort || 'PON 1'} ${item.onuMac ? `• MAC/SN: ${item.onuMac}` : ''}
        </div>

        <!-- Panel Inline Update OLT & PON Pelanggan -->
        <div id="editCustOltPonBox" class="hidden pt-2 border-t border-ink/20 space-y-2">
          <div>
            <label class="block text-[10px] font-mono font-bold text-slate-500 mb-0.5">1. Pilih OLT</label>
            <select id="detailCustOltSelect" onchange="onDetailCustOltChange()" class="w-full px-2 py-1.5 bg-white border border-slate-200 text-[11px] font-bold outline-none"></select>
          </div>
          <div class="grid grid-cols-3 gap-1.5">
            <div class="col-span-1">
              <label class="block text-[10px] font-mono font-bold text-slate-500 mb-0.5">2. Port PON</label>
              <select id="detailCustPonSelect" onchange="renderDetailCustOnuOptions()" class="w-full px-1.5 py-1.5 bg-white border border-slate-200 text-[11px] font-bold outline-none"></select>
            </div>
            <div class="col-span-2">
              <label class="block text-[10px] font-mono font-bold text-slate-500 mb-0.5">3. ONU di PON (Opsional)</label>
              <select id="detailCustOnuSelect" class="w-full px-2 py-1.5 bg-white border border-slate-200 text-[11px] font-semibold outline-none"></select>
            </div>
          </div>
          <button type="button" onclick="saveCustomerOltPonUpdate('${item.id}')" class="w-full py-1.5 bg-limepop hover:bg-[#2563EB] text-white border border-slate-200 text-[11px] font-bold">
            💾 Simpan Update OLT & PON
          </button>
        </div>
      </div>
      <div class="p-3.5 rounded-2xl bg-purple-50 border border-purple-200 space-y-1">
        <div class="text-[11px] font-bold text-lilac uppercase tracking-wider">Nama ODP</div>
        <div class="text-xs font-mono font-bold text-ink">${item.odpCode || '-'}</div>
      </div>
      ${isAdminRole()
        ? `<div class="px-3 py-2 rounded-xl bg-limepop/40 border border-slate-200 text-[11px] font-semibold text-ink flex items-center gap-1.5"><span>✋</span> Geser marker pelanggan langsung di peta untuk mengoreksi koordinat.</div>`
        : `<div class="px-3 py-2 rounded-xl bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-600 flex items-center gap-1.5"><span>📍</span> Untuk mengubah koordinat pelanggan, gunakan tombol <b>Edit Data → Pilih di Peta</b>.</div>`
      }
    `;
  } else if (item.type === 'ODC') {
    const pct = Math.round((item.usedCore / item.capacity) * 100);
    specificHtml = `
      <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
        <div class="flex justify-between text-xs font-bold">
          <span>Utilisasi Core</span>
          <span class="font-mono">${item.usedCore} / ${item.capacity} Core</span>
        </div>
        <div class="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
          <div class="h-full bg-lilac rounded-full" style="width:${pct}%"></div>
        </div>
        <div class="text-[11px] font-mono text-slate-500">Parent: ${item.parentOlt}</div>
      </div>
    `;
  } else if (item.type === 'JOINT_BOX') {
    specificHtml = `
      <div class="grid grid-cols-2 gap-2 text-xs">
        <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
          <div class="text-slate-400 font-semibold">Tipe Closure</div>
          <div class="font-bold text-ink mt-0.5">${item.closureType}</div>
        </div>
        <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
          <div class="text-slate-400 font-semibold">Total Splice</div>
          <div class="font-mono font-bold text-cyan-600 mt-0.5">${item.spliceCount} Core</div>
        </div>
      </div>
    `;
  } else if (item.type === 'POP') {
    specificHtml = `
      <div class="grid grid-cols-2 gap-2 text-xs">
        <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
          <div class="text-slate-400 font-semibold">Jumlah OLT</div>
          <div class="font-bold text-ink mt-0.5">${item.oltCount} Unit OLT</div>
        </div>
        <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
          <div class="text-slate-400 font-semibold">Kapasitas Uplink</div>
          <div class="font-mono font-bold text-pink-600 mt-0.5">${item.uplinkCapacity}</div>
        </div>
      </div>
    `;
  } else if (item.type === 'CABLE') {
    const typeLabel = {
      feeder: '🔵 Kabel Feeder (Backbone)',
      distribution: '🟠 Feeder Distribusi',
      drop: '🟡 DropCore (End User)'
    }[item.cableType] || item.cableType;
    specificHtml = `
      <div class="grid grid-cols-2 gap-2 text-xs">
        <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
          <div class="text-slate-400 font-semibold">Kategori / Core</div>
          <div class="font-bold text-ink mt-0.5">${typeLabel} • ${item.cores} Core</div>
        </div>
        <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
          <div class="text-slate-400 font-semibold">Estimasi Panjang</div>
          <div class="font-mono font-bold text-cobalt mt-0.5">${item.estLengthM} meter</div>
        </div>
      </div>
    `;
  }

  const canEditThis = isAdminRole() || canTeknisiEditAsset(item);
  const actionBtnLabel = canEditThis ? 'Edit Data' : 'Akses Terbatas';
  const actionBtnClass = canEditThis
    ? 'bg-limepop text-white hover:bg-[#2563EB]'
    : 'bg-slate-200 text-slate-500 cursor-not-allowed';
  const coords = getAssetMapCoordinates(item);
  const isSearchedHighlight = Boolean(opts.fromSearch || (searchedAssetId && searchedAssetId === item.id));

  body.innerHTML = `
    ${isSearchedHighlight ? `
      <div class="px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold flex items-center gap-2">
        <span>🎯</span>
        <span>Aset Hasil Pencarian Aktif di Peta</span>
      </div>
    ` : ''}
    <div>
      <div class="flex items-start justify-between gap-2">
        <h3 class="font-display font-bold text-lg leading-snug">${item.name}</h3>
        ${statusHtml}
      </div>
      <div class="text-xs text-slate-500 font-medium mt-1 flex flex-wrap items-center gap-1.5">
        <i data-lucide="map-pin" class="w-3.5 h-3.5"></i> Area ${item.area}
        ${coords ? `• <span class="font-mono">${coords[0].toFixed(4)}, ${coords[1].toFixed(4)}</span>` : ''}
      </div>
    </div>

    ${specificHtml}

    ${item.description ? `
      <div class="p-3.5 rounded-2xl bg-sky-50/70 border border-sky-200 text-xs text-slate-700">
        <span class="font-bold text-cobalt block mb-1">Deskripsi Aset:</span>
        <div class="whitespace-pre-line break-words leading-relaxed">${item.description}</div>
      </div>
    ` : ''}

    ${item.notes ? `
      <div class="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 text-xs text-slate-700">
        <span class="font-bold text-amber-800 block mb-1">Catatan Lapangan:</span>
        <div class="whitespace-pre-line break-words leading-relaxed">${item.notes}</div>
      </div>
    ` : ''}
  `;
  body.scrollTop = 0;

  const actionsHtml = `
    <div class="flex gap-2">
      <button onclick="openEditModal('${item.id}')" class="flex-1 py-2.5 px-3 rounded-2xl ${actionBtnClass} border border-slate-200 shadow-pop-sm font-bold text-xs flex items-center justify-center gap-1.5">
        <i data-lucide="edit-3" class="w-3.5 h-3.5"></i> ${actionBtnLabel}
      </button>
      <button onclick="showToast('Foto dokumentasi diunggah ke private storage 📸', 'success')" title="Dokumentasi Foto" class="py-2.5 px-3 rounded-2xl bg-white hover:bg-slate-100 border border-slate-200 shadow-pop-sm font-bold text-xs flex items-center justify-center gap-1">
        <i data-lucide="camera" class="w-3.5 h-3.5"></i>
      </button>
      ${isAdminRole() ? `
        <button onclick="deleteAsset('${item.id}')" title="Hapus Data" class="py-2.5 px-3 rounded-2xl bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 shadow-pop-sm font-bold text-xs flex items-center justify-center gap-1">
          <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
        </button>
      ` : ''}
    </div>
    ${gmapsUrl ? `
      <a href="${gmapsUrl}" target="_blank" rel="noopener noreferrer" class="w-full py-2.5 px-3 rounded-2xl bg-sky-50 hover:bg-sky-100 text-[#2563EB] border-2 border-sky-200 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors">
        <i data-lucide="external-link" class="w-3.5 h-3.5"></i> Buka Lokasi di Google Maps
      </a>
    ` : ''}
  `;

  if (footer) {
    footer.innerHTML = actionsHtml;
  } else {
    body.insertAdjacentHTML('beforeend', `<div class="pt-2 flex flex-col gap-2">${actionsHtml}</div>`);
  }

  lucide.createIcons();
  showAssetBeacon(item, isSearchedHighlight);
}

function showAssetBeacon(item, isFromSearch = false) {
  if (!map || !item) return;
  const targetLatLng = getAssetMapCoordinates(item);
  if (!targetLatLng) return;

  if (searchHighlightMarker) map.removeLayer(searchHighlightMarker);

  const isSearched = Boolean(isFromSearch || (searchedAssetId && searchedAssetId === item.id));
  const typeEmoji = {
    CUSTOMER: '🏠 PELANGGAN',
    ODP: '📦 ODP',
    ODC: '⚡ ODC',
    JOINT_BOX: '🔗 JOINT BOX',
    POP: '🏢 POP',
    CABLE: '〰️ KABEL'
  }[item.type] || item.type;

  const beaconSize = isSearched ? 64 : 52;
  const beaconHalf = beaconSize / 2;
  const tagText = isSearched
    ? `🎯 DICARI • ${typeEmoji} • ${escapeHtml(item.name)} (${escapeHtml(item.code)})`
    : `${typeEmoji} • ${escapeHtml(item.name)} (${escapeHtml(item.code)})`;
  const beaconIcon = L.divIcon({
    className: '',
    html: `
      <div class="gz-search-beacon ${isSearched ? 'is-searched' : ''}">
        <div class="gz-search-tag ${isSearched ? 'is-searched' : ''}">${tagText}</div>
      </div>
    `,
    iconSize: [beaconSize, beaconSize],
    iconAnchor: [beaconHalf, beaconHalf]
  });
  searchHighlightMarker = L.marker(targetLatLng, { icon: beaconIcon, interactive: false, zIndexOffset: 1500 }).addTo(map);
}

function closeDetailPanel() {
  const panel = document.getElementById('detailPanel');
  const headerGmapsBtn = document.getElementById('detailHeaderGmapsBtn');
  const footer = document.getElementById('detailFooter');
  if (panel) {
    panel.classList.add('hidden');
    panel.classList.remove('flex');
  }
  if (headerGmapsBtn) {
    headerGmapsBtn.href = '#';
    headerGmapsBtn.classList.add('hidden');
    headerGmapsBtn.classList.remove('flex');
  }
  if (footer) footer.innerHTML = '';
  if (searchHighlightMarker && map) {
    map.removeLayer(searchHighlightMarker);
    searchHighlightMarker = null;
  }
  if (searchedAssetId) {
    searchedAssetId = null;
    if (typeof renderMapAssets === 'function') renderMapAssets();
  }
}

// ==========================================
// 4. ROLE SWITCHER (SUPERVISOR VS TEKNISI)
// ==========================================
function switchRole(role) {
  currentRole = role;
  const roleBadge = document.getElementById('headerRoleBadge');
  const nameLbl = document.getElementById('userNameLabel');
  const scopeLbl = document.getElementById('userScopeLabel');
  const areaDesc = document.getElementById('areaScopeDesc');
  const permChips = document.getElementById('permissionChips');
  const quickAddLabel = document.getElementById('quickAddLabel');

  if (role === 'owner') {
    if (roleBadge) roleBadge.innerHTML = `<i data-lucide="crown" class="w-3.5 h-3.5 text-[#F59A38]"></i><span>Owner</span>`;
    if (nameLbl && currentUser) nameLbl.textContent = currentUser.fullName;
    if (scopeLbl) scopeLbl.textContent = 'All Areas • Full Owner';
    if (areaDesc) areaDesc.textContent = (SERVICE_AREAS.length ? SERVICE_AREAS.map(a => a.name).join(', ') : 'Semua Area') + ' (Akses Penuh)';
    if (permChips) {
      permChips.innerHTML = `
        <span class="text-[10px] font-mono bg-white/90 px-2 py-0.5 rounded-lg border border-sky-200 text-slate-600">owner.full</span>
        <span class="text-[10px] font-mono bg-white/90 px-2 py-0.5 rounded-lg border border-sky-200 text-slate-600">user.manage</span>
        <span class="text-[10px] font-mono bg-white/90 px-2 py-0.5 rounded-lg border border-sky-200 text-slate-600">olt.manage</span>
      `;
    }
    if (quickAddLabel) quickAddLabel.textContent = 'Tambah Aset / Titik';
  } else if (role === 'supervisor') {
    if (roleBadge) roleBadge.innerHTML = `<i data-lucide="shield-check" class="w-3.5 h-3.5 text-[#3978E8]"></i><span>Supervisor</span>`;
    if (nameLbl && currentUser) nameLbl.textContent = currentUser.fullName;
    if (scopeLbl) scopeLbl.textContent = 'All Areas • Supervisor';
    if (areaDesc) areaDesc.textContent = (SERVICE_AREAS.length ? SERVICE_AREAS.map(a => a.name).join(', ') : 'Semua Area') + ' (Akses Penuh)';
    if (permChips) {
      permChips.innerHTML = `
        <span class="text-[10px] font-mono bg-white/90 px-2 py-0.5 rounded-lg border border-sky-200 text-slate-600">map.full</span>
        <span class="text-[10px] font-mono bg-white/90 px-2 py-0.5 rounded-lg border border-sky-200 text-slate-600">olt.manage</span>
        <span class="text-[10px] font-mono bg-white/90 px-2 py-0.5 rounded-lg border border-sky-200 text-slate-600">audit.view</span>
      `;
    }
    if (quickAddLabel) quickAddLabel.textContent = 'Tambah Aset / Titik';
  } else {
    if (roleBadge) roleBadge.innerHTML = `<i data-lucide="hard-hat" class="w-3.5 h-3.5 text-[#E96CA8]"></i><span>Teknisi</span>`;
    if (nameLbl && currentUser) nameLbl.textContent = currentUser.fullName;
    const allowed = getAllowedAreasForCurrentUser();
    if (scopeLbl) scopeLbl.textContent = allowed ? `Area: ${allowed.join(', ')}` : 'Teknisi Lapangan';
    if (areaDesc) areaDesc.textContent = 'Akses: Tambah/Edit Pelanggan, Edit ODP, ODC & DropCore';
    if (permChips) {
      permChips.innerHTML = `
        <span class="text-[10px] font-mono bg-white/90 px-2 py-0.5 rounded-lg border border-sky-200 text-slate-600">customer.add_edit</span>
        <span class="text-[10px] font-mono bg-white/90 px-2 py-0.5 rounded-lg border border-sky-200 text-slate-600">odp_odc.edit</span>
        <span class="text-[10px] font-mono bg-white/90 px-2 py-0.5 rounded-lg border border-sky-200 text-slate-600">dropcore.edit</span>
      `;
    }
    if (quickAddLabel) quickAddLabel.textContent = 'Tambah Pelanggan';
  }

  closeDetailPanel();
  syncScopeDropdown();
  renderMapAssets();
  renderAreaScopeCards();
  renderAssetTable();
  renderOltList();
  renderApprovals();
  renderUsers();
  renderBackupSettingsUI();
  renderDashboard();
  lucide.createIcons();
}

// ==========================================
// 5. NAVIGATION TABS & LAYER TOGGLES
// ==========================================
function toggleMobileWorkspace() {
  const sidebar = document.getElementById('desktopSidebar');
  const backdrop = document.getElementById('mobileWorkspaceBackdrop');
  if (!sidebar) return;
  const isOpen = sidebar.classList.toggle('mobile-open');
  if (backdrop) backdrop.classList.toggle('hidden', !isOpen);
}

function closeMobileWorkspace() {
  const sidebar = document.getElementById('desktopSidebar');
  const backdrop = document.getElementById('mobileWorkspaceBackdrop');
  if (sidebar) sidebar.classList.remove('mobile-open');
  if (backdrop) backdrop.classList.add('hidden');
}

function switchTab(tabName) {
  closeMobileWorkspace();
  ['map', 'areas', 'assets', 'olt', 'dashboard', 'approvals', 'users', 'audit'].forEach(t => {
    document.getElementById(`tab-${t}`)?.classList.add('hidden');
    document.getElementById(`nav-${t}`)?.classList.remove('active');
    document.getElementById(`mnav-${t}`)?.classList.remove('active');
  });

  document.getElementById(`tab-${tabName}`)?.classList.remove('hidden');
  document.getElementById(`nav-${tabName}`)?.classList.add('active');
  document.getElementById(`mnav-${tabName}`)?.classList.add('active');

  const mobileSubBar = document.getElementById('mobileSubpageBar');
  if (mobileSubBar) {
    mobileSubBar.classList.toggle('hidden', tabName === 'map');
  }

  if (tabName === 'assets') renderAssetTable();
  if (tabName === 'olt') {
    renderOltList();
    checkAllOltsRealtime(false);
  }
  if (tabName === 'map' && map) {
    setTimeout(() => map.invalidateSize(), 100);
  }
}

function updateLayerCountBadge() {
  const keys = ['customers', 'odps', 'odcs', 'jointboxes', 'pops', 'areas', 'cables'];
  const activeCount = keys.filter(k => activeLayers[k]).length;
  const badge = document.getElementById('assetLayerCountBadge');
  if (badge) badge.textContent = `${activeCount}/${keys.length}`;
}

function syncMapHudCollision() {
  const hud = document.getElementById('mapBottomHud');
  if (!hud) return;
  const layerMenuOpen = !document.getElementById('assetLayerMenu')?.classList.contains('hidden');
  const globalSearchOpen = !document.getElementById('searchDropdown')?.classList.contains('hidden');
  const mobileSearchOpen = !document.getElementById('mobileSearchDropdown')?.classList.contains('hidden');
  const shouldHideHud = layerMenuOpen || globalSearchOpen || mobileSearchOpen;

  hud.classList.toggle('opacity-0', shouldHideHud);
  hud.classList.toggle('translate-y-2', shouldHideHud);
  hud.classList.toggle('pointer-events-none', shouldHideHud);
}

function toggleAssetLayerMenu() {
  const menu = document.getElementById('assetLayerMenu');
  if (menu) menu.classList.toggle('hidden');
  syncMapHudCollision();
}

let isRestoringMapPrefs = false;

function getUserMapPrefsKey(username) {
  const raw = username || (currentUser && currentUser.username) || '';
  const clean = String(raw).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  return clean ? `bnm_map_prefs_v1_${clean}` : '';
}

function saveUserMapPrefs() {
  if (isRestoringMapPrefs) return;
  const key = getUserMapPrefsKey();
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify({
      mapStyle,
      activeLayers: { ...activeLayers },
      visibleCableTypes: { ...visibleCableTypes },
      activeAreaScope
    }));
  } catch {}
}

function loadAndApplyUserMapPrefs(username) {
  isRestoringMapPrefs = true;
  try {
    const defaults = {
      mapStyle: 'satellite',
      activeLayers: { customers: true, odps: true, odcs: true, jointboxes: true, pops: true, cables: true, areas: true },
      visibleCableTypes: { feeder: true, distribution: true, drop: true },
      activeAreaScope: 'ALL'
    };
    const key = getUserMapPrefsKey(username);
    let saved = null;
    if (key) {
      try {
        const raw = localStorage.getItem(key);
        if (raw) saved = JSON.parse(raw);
      } catch {}
    }

    const prefs = {
      mapStyle: (saved && (saved.mapStyle === 'street' || saved.mapStyle === 'satellite')) ? saved.mapStyle : defaults.mapStyle,
      activeLayers: { ...defaults.activeLayers, ...((saved && saved.activeLayers) || {}) },
      visibleCableTypes: { ...defaults.visibleCableTypes, ...((saved && saved.visibleCableTypes) || {}) },
      activeAreaScope: (saved && typeof saved.activeAreaScope === 'string') ? saved.activeAreaScope : defaults.activeAreaScope
    };

    applyMapStyleVisual(prefs.mapStyle, false);

    Object.keys(defaults.activeLayers).forEach(k => {
      activeLayers[k] = Boolean(prefs.activeLayers[k]);
      const chk = document.getElementById(`chk-layer-${k}`);
      if (chk) chk.checked = activeLayers[k];
      const btn = document.getElementById(`layer-${k}`);
      if (btn) btn.classList.toggle('active-layer', activeLayers[k]);
      if (map && layerGroups[k]) {
        if (activeLayers[k] && !map.hasLayer(layerGroups[k])) map.addLayer(layerGroups[k]);
        if (!activeLayers[k] && map.hasLayer(layerGroups[k])) map.removeLayer(layerGroups[k]);
      }
    });

    ['feeder', 'distribution', 'drop'].forEach(t => {
      visibleCableTypes[t] = Boolean(prefs.visibleCableTypes[t]);
      const chk = document.getElementById(`chk-cable-${t}`);
      if (chk) chk.checked = visibleCableTypes[t];
      const btn = document.getElementById(`cfilter-${t}`);
      if (btn) {
        btn.classList.toggle('opacity-40', !visibleCableTypes[t]);
        btn.classList.toggle('line-through', !visibleCableTypes[t]);
      }
    });

    const anyCable = Object.values(visibleCableTypes).some(Boolean);
    activeLayers.cables = anyCable && Boolean(prefs.activeLayers.cables !== false);
    if (map && layerGroups.cables) {
      if (activeLayers.cables && !map.hasLayer(layerGroups.cables)) map.addLayer(layerGroups.cables);
      if (!activeLayers.cables && map.hasLayer(layerGroups.cables)) map.removeLayer(layerGroups.cables);
    }

    const allowedAreas = getAllowedAreasForCurrentUser();
    if (allowedAreas && allowedAreas.length > 0) {
      activeAreaScope = allowedAreas.includes(prefs.activeAreaScope) ? prefs.activeAreaScope : allowedAreas[0];
    } else {
      activeAreaScope = prefs.activeAreaScope || 'ALL';
    }
    const scopeSel = document.getElementById('mapScopeSelect');
    if (scopeSel) scopeSel.value = activeAreaScope;

    updateLayerCountBadge();
  } finally {
    isRestoringMapPrefs = false;
  }
}

function setAllMapLayers(visible) {
  ['customers', 'odps', 'odcs', 'jointboxes', 'pops', 'areas'].forEach(k => {
    toggleLayer(k, visible);
  });
  ['feeder', 'distribution', 'drop'].forEach(t => {
    visibleCableTypes[t] = visible;
    const chk = document.getElementById(`chk-cable-${t}`);
    if (chk) chk.checked = visible;
    const btn = document.getElementById(`cfilter-${t}`);
    if (btn) {
      btn.classList.toggle('opacity-40', !visible);
      btn.classList.toggle('line-through', !visible);
    }
  });
  activeLayers.cables = visible;
  if (visible && !map.hasLayer(layerGroups.cables)) map.addLayer(layerGroups.cables);
  if (!visible && map.hasLayer(layerGroups.cables)) map.removeLayer(layerGroups.cables);
  renderMapAssets();
  updateLayerCountBadge();
  saveUserMapPrefs();
}

function toggleLayer(layerKey, forceState = null) {
  activeLayers[layerKey] = typeof forceState === 'boolean' ? forceState : !activeLayers[layerKey];
  const chk = document.getElementById(`chk-layer-${layerKey}`);
  if (chk) chk.checked = activeLayers[layerKey];
  const btn = document.getElementById(`layer-${layerKey}`);
  if (activeLayers[layerKey]) {
    if (btn) btn.classList.add('active-layer');
    map.addLayer(layerGroups[layerKey]);
  } else {
    if (btn) btn.classList.remove('active-layer');
    map.removeLayer(layerGroups[layerKey]);
  }
  updateLayerCountBadge();
  saveUserMapPrefs();
}

function toggleCableMenu() {
  toggleAssetLayerMenu();
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('#assetLayerDropdownWrap')) {
    document.getElementById('assetLayerMenu')?.classList.add('hidden');
    syncMapHudCollision();
  }
});

function toggleCableType(cableType) {
  visibleCableTypes[cableType] = !visibleCableTypes[cableType];

  // Pastikan layer grup kabel aktif di peta jika ada minimal 1 jenis kabel yang dicentang
  const anyVisible = Object.values(visibleCableTypes).some(Boolean);
  activeLayers.cables = anyVisible;
  if (anyVisible && !map.hasLayer(layerGroups.cables)) {
    map.addLayer(layerGroups.cables);
  } else if (!anyVisible && map.hasLayer(layerGroups.cables)) {
    map.removeLayer(layerGroups.cables);
  }

  ['feeder', 'distribution', 'drop'].forEach(t => {
    const chk = document.getElementById(`chk-cable-${t}`);
    if (chk) chk.checked = visibleCableTypes[t];
    const btn = document.getElementById(`cfilter-${t}`);
    if (btn) {
      btn.classList.toggle('opacity-40', !visibleCableTypes[t]);
      btn.classList.toggle('line-through', !visibleCableTypes[t]);
    }
  });

  updateLayerCountBadge();
  renderMapAssets();
  saveUserMapPrefs();
}

function onCableClick(cbl) {
  openDetailPanel(cbl);
  if (isAdminRole()) {
    openEditModal(cbl.id);
  }
}

// ==========================================
// 6. GLOBAL SEARCH & GPS
// ==========================================
function setupSearch() {
  const pairs = [
    { input: document.getElementById('globalSearchInput'), dropdown: document.getElementById('searchDropdown') },
    { input: document.getElementById('mobileSearchInput'), dropdown: document.getElementById('mobileSearchDropdown') }
  ];

  const allItems = () => {
    const raw = [
      ...ASSETS.customers,
      ...ASSETS.odps,
      ...ASSETS.odcs,
      ...ASSETS.jointboxes,
      ...ASSETS.pops,
      ...ASSETS.cables,
    ];
    const allowedAreas = getAllowedAreasForCurrentUser();
    return allowedAreas ? raw.filter(item => allowedAreas.includes(item.area)) : raw;
  };

  const findMatches = (q) => allItems().filter(i =>
    [i.name, i.code, i.area, i.odpCode, i.oltCode, i.phone].some(
      val => val && String(val).toLowerCase().includes(q)
    )
  ).slice(0, 6);

  let geoTimer = null;

  pairs.forEach(({ input, dropdown }) => {
    if (!input || !dropdown) return;

    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const q = input.value.trim().toLowerCase();
      if (!q) return;
      const matches = findMatches(q);
      if (matches.length > 0) {
        e.preventDefault();
        if (typeof input.blur === 'function') input.blur();
        selectSearchResult(matches[0].id);
      }
    });

    input.addEventListener('input', (e) => {
      const raw = e.target.value.trim();
      const q = raw.toLowerCase();
      if (!q) {
        dropdown.classList.add('hidden');
        syncMapHudCollision();
        return;
      }

      const matches = findMatches(q);

      const renderDropdown = (places = [], loadingPlaces = false) => {
        let html = '';

        if (matches.length > 0) {
          const badgeMeta = {
            CUSTOMER: { icon: '🏠', label: 'PELANGGAN', cls: 'bg-limepop text-ink border-ink/30' },
            ODP: { icon: '📦', label: 'ODP', cls: 'bg-sky-100 text-cobalt border-sky-300' },
            ODC: { icon: '⚡', label: 'ODC', cls: 'bg-purple-100 text-lilac border-purple-300' },
            JOINT_BOX: { icon: '🔗', label: 'JOINT BOX', cls: 'bg-cyan-100 text-cyan-700 border-cyan-300' },
            POP: { icon: '🏢', label: 'POP', cls: 'bg-pink-100 text-pink-700 border-pink-300' },
            CABLE: { icon: '〰️', label: 'KABEL', cls: 'bg-orange-100 text-coral border-orange-300' },
          };
          html += `<div class="px-2 py-1 text-[10px] font-mono font-bold uppercase text-slate-400">Aset Jaringan</div>`;
          html += matches.map(m => {
            const meta = badgeMeta[m.type] || { icon: '📍', label: m.type, cls: 'bg-slate-100 text-slate-700 border-slate-200' };
            return `
              <button onclick="selectSearchResult('${m.id}')" class="w-full text-left px-3 py-2 rounded-xl hover:bg-limepop/40 flex items-center justify-between gap-2 transition-colors">
                <div class="min-w-0">
                  <div class="text-xs font-bold text-ink truncate">${m.name}</div>
                  <div class="text-[11px] font-mono text-slate-500 truncate">${m.code} • ${m.area}</div>
                </div>
                <span class="text-[10px] font-mono font-bold px-2.5 py-1 rounded-full border shrink-0 ${meta.cls}">${meta.icon} ${meta.label}</span>
              </button>
            `;
          }).join('');
        }

        html += `<div class="px-2 pt-2 pb-1 text-[10px] font-mono font-bold uppercase text-cobalt border-t border-slate-100 mt-1">Lokasi / Desa / Kabupaten (Maps)</div>`;
        if (loadingPlaces) {
          html += `<div class="px-3 py-2 text-xs text-slate-400">Mencari nama tempat di peta...</div>`;
        } else if (places.length === 0) {
          html += `<div class="px-3 py-2 text-xs text-slate-400">Tidak ada hasil tempat untuk "${raw}".</div>`;
        } else {
          html += places.map((p, idx) => `
            <button onclick="selectPlaceResult(${p.lat}, ${p.lon}, '${p.display_name.replace(/'/g, "\\'")}')" class="w-full text-left px-3 py-2 rounded-xl hover:bg-sky-50 flex items-start gap-2 transition-colors">
              <span class="text-coral mt-0.5">📍</span>
              <div class="min-w-0">
                <div class="text-xs font-bold text-ink truncate">${p.display_name.split(',')[0]}</div>
                <div class="text-[11px] text-slate-500 truncate">${p.display_name}</div>
              </div>
            </button>
          `).join('');
        }

        dropdown.innerHTML = html;
        dropdown.classList.remove('hidden');
        syncMapHudCollision();
      };

      renderDropdown([], raw.length >= 3);

      clearTimeout(geoTimer);
      if (raw.length >= 3) {
        geoTimer = setTimeout(async () => {
          try {
            const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=id&addressdetails=1&limit=5&q=${encodeURIComponent(raw)}`;
            const res = await fetch(url);
            const places = await res.json();
            if (input.value.trim() === raw) {
              renderDropdown(places, false);
            }
          } catch {
            renderDropdown([], false);
          }
        }, 400);
      }
    });

    document.addEventListener('click', (e) => {
      if (!input.contains(e.target) && !dropdown.contains(e.target)) {
        dropdown.classList.add('hidden');
        syncMapHudCollision();
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openMobileGlobalSearch();
    }
  });
}

function openMobileGlobalSearch() {
  switchTab('map');
  setTimeout(() => {
    const inp = document.getElementById('globalSearchInput') || document.getElementById('mobileSearchInput');
    if (inp) {
      inp.focus();
      if (typeof inp.scrollIntoView === 'function') {
        inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, 120);
}

function focusMapOnAssetAbovePanel(targetLatLng, zoom = 18) {
  if (!map || !targetLatLng) return;
  const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
  if (isDesktop) {
    if (typeof map.invalidateSize === 'function') map.invalidateSize({ animate: false });
    map.flyTo(targetLatLng, zoom, { duration: 0.65 });
    return;
  }

  // Di HP, bottom sheet menutup separuh bawah layar -> geser target sedikit ke atas area peta yang terbuka
  const panel = document.getElementById('detailPanel');
  const panelH = (panel && panel.offsetHeight) ? panel.offsetHeight : Math.round(((typeof window !== 'undefined' && window.innerHeight) || 720) * 0.48);
  const offsetY = Math.max(60, Math.round((panelH - 72) / 2));

  let flyTarget = targetLatLng;
  if (typeof map.project === 'function' && typeof map.unproject === 'function') {
    const projected = map.project(targetLatLng, zoom);
    if (projected && typeof projected.add === 'function') {
      flyTarget = map.unproject(projected.add([0, offsetY]), zoom);
    }
  }
  map.flyTo(flyTarget, zoom, { duration: 0.65 });
}

function selectSearchResult(id) {
  const all = [...ASSETS.customers, ...ASSETS.odps, ...ASSETS.odcs, ...ASSETS.jointboxes, ...ASSETS.pops, ...ASSETS.cables];
  const item = all.find(x => x.id === id);
  if (!item) return;

  const allowedAreas = getAllowedAreasForCurrentUser();
  if (allowedAreas && item.area && !allowedAreas.includes(item.area)) {
    showToast('Akses ditolak: Aset berada di luar wilayah tugas teknisi 🔒', 'info');
    return;
  }

  document.getElementById('searchDropdown')?.classList.add('hidden');
  document.getElementById('mobileSearchDropdown')?.classList.add('hidden');
  syncMapHudCollision();
  switchTab('map');

  // Jika filter dropdown scope sedang fokus area lain, buka ke Semua Wilayah agar aset hasil cari terlihat
  if (!allowedAreas && activeAreaScope !== 'ALL' && item.area && activeAreaScope !== item.area) {
    activeAreaScope = 'ALL';
    const sel = document.getElementById('mapScopeSelect');
    if (sel) sel.value = 'ALL';
  }

  // Pastikan layer jenis aset ini aktif agar marker/jalur yang dicari pasti tampil di peta
  const layerKeyMap = {
    CUSTOMER: 'customers',
    ODP: 'odps',
    ODC: 'odcs',
    JOINT_BOX: 'jointboxes',
    POP: 'pops',
    CABLE: 'cables'
  };
  const layerKey = layerKeyMap[item.type];
  if (layerKey) {
    if (!activeLayers[layerKey]) {
      toggleLayer(layerKey, true);
    }
    if (item.type === 'CABLE' && item.cableType && visibleCableTypes[item.cableType] === false) {
      visibleCableTypes[item.cableType] = true;
      const chk = document.getElementById(`chk-cable-${item.cableType}`);
      if (chk) chk.checked = true;
      const btn = document.getElementById(`cfilter-${item.cableType}`);
      if (btn) {
        btn.classList.remove('opacity-40', 'line-through');
      }
      updateLayerCountBadge();
    }
  }

  searchedAssetId = item.id;
  renderMapAssets();

  openDetailPanel(item, { fromSearch: true });

  const targetLatLng = getAssetMapCoordinates(item);
  if (targetLatLng) {
    focusMapOnAssetAbovePanel(targetLatLng, item.type === 'CABLE' ? 17 : 18);
  }
}

function selectPlaceResult(lat, lng, label) {
  document.getElementById('searchDropdown')?.classList.add('hidden');
  document.getElementById('mobileSearchDropdown')?.classList.add('hidden');
  syncMapHudCollision();
  switchTab('map');

  if (searchPlaceMarker) map.removeLayer(searchPlaceMarker);
  searchPlaceMarker = L.marker([lat, lng]).addTo(map);
  searchPlaceMarker.bindPopup(`
    <div style="font-family:'Plus Jakarta Sans',sans-serif; min-width:190px;">
      <div style="font-weight:800; font-size:12px; margin-bottom:4px;">📍 ${label.split(',')[0]}</div>
      <div style="font-size:11px; color:#64748b; margin-bottom:8px;">${label}</div>
      <button onclick="openAddModalAt(${lat}, ${lng})" style="width:100%; padding:6px 10px; border-radius:10px; background:#C4FF4D; border:2px solid #0F172A; font-weight:700; font-size:11px; cursor:pointer;">
        + Tambah Aset di Sini
      </button>
    </div>
  `).openPopup();

  map.flyTo([lat, lng], 15, { duration: 0.8 });
}

function locateUser() {
  const gpsText = document.getElementById('gpsStatusText');
  if (!navigator.geolocation) {
    showToast('Browser tidak mendukung GPS / Geolocation.', 'info');
    return;
  }
  if (gpsText) gpsText.textContent = 'Mencari GPS...';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const lat = parseFloat(pos.coords.latitude.toFixed(6));
      const lng = parseFloat(pos.coords.longitude.toFixed(6));
      const acc = Math.round(pos.coords.accuracy || 10);
      if (map) {
        if (userAccuracyCircle) map.removeLayer(userAccuracyCircle);
        if (userLocationMarker) map.removeLayer(userLocationMarker);
        if (typeof L.circle === 'function') {
          userAccuracyCircle = L.circle([lat, lng], {
            radius: acc,
            color: '#3978E8',
            weight: 1.5,
            fillColor: '#3978E8',
            fillOpacity: 0.14
          }).addTo(map);
        }
        const userDotIcon = L.divIcon({
          className: '',
          html: '<div style="width:16px;height:16px;border-radius:9999px;background:#2563EB;border:3px solid #FFFFFF;box-shadow:0 0 0 4px rgba(37,99,235,0.28);"></div>',
          iconSize: [16, 16],
          iconAnchor: [8, 8]
        });
        userLocationMarker = L.marker([lat, lng], { icon: userDotIcon, zIndexOffset: 1300 })
          .addTo(map)
          .bindTooltip(`📍 Lokasi Anda (±${acc}m)`, { direction: 'top' });
        map.flyTo([lat, lng], 17);
      }
      if (gpsText) gpsText.textContent = `GPS Akurat (±${acc}m)`;
      showToast(`Lokasi GPS ditemukan: ${lat}, ${lng} (±${acc}m) 📍`, 'success');
    },
    (err) => {
      if (gpsText) gpsText.textContent = 'GPS Tidak Aktif';
      showToast(`Gagal membaca GPS: ${err.message || 'Izin lokasi ditolak'}`, 'info');
    },
    { enableHighAccuracy: true, timeout: 8000 }
  );
}

// ==========================================
// 7. APPROVAL CENTER & AUDIT LOG
// ==========================================
function renderApprovals() {
  const container = document.getElementById('approvalList');
  const pendingCount = APPROVALS.filter(a => a.status === 'pending').length;
  document.getElementById('sidebarApprovalCount').textContent = pendingCount;
  const notifEl = document.getElementById('notifBadge');
  if (notifEl) {
    notifEl.textContent = pendingCount;
    notifEl.classList.toggle('hidden', pendingCount === 0);
  }

  if (APPROVALS.length === 0) {
    container.innerHTML = `<div class="p-6 rounded-3xl bg-white border-2 border-slate-200 text-sm text-slate-500">Belum ada change request.</div>`;
    return;
  }

  container.innerHTML = APPROVALS.map(req => {
    const isPending = req.status === 'pending';
    const badgeColor = req.status === 'approved'
      ? 'bg-emerald-100 text-emerald-700 border-emerald-200'
      : req.status === 'rejected'
        ? 'bg-red-100 text-red-700 border-red-200'
        : 'bg-butter text-ink border-ink/20';

    const diffList = Array.isArray(req.changes) && req.changes.length > 0
      ? req.changes
      : [{ field: 'Perubahan', before: req.before || '—', after: req.after || '—' }];

    const diffHtml = diffList.map(c => `
      <div class="grid grid-cols-12 gap-1.5 items-center text-[11px] font-mono p-2 bg-slate-50 border border-slate-200">
        <div class="col-span-4 font-bold text-ink truncate" title="${c.field}">${c.field}</div>
        <div class="col-span-4 text-red-700 bg-red-50 px-1.5 py-0.5 truncate" title="${c.before}">- ${c.before}</div>
        <div class="col-span-4 text-emerald-700 bg-emerald-50 px-1.5 py-0.5 truncate" title="${c.after}">+ ${c.after}</div>
      </div>
    `).join('');

    return `
      <div class="p-5 bg-white border border-slate-200 flex flex-col justify-between gap-4">
        <div class="space-y-2.5">
          <div class="flex items-center justify-between">
            <span class="font-mono text-xs font-bold text-cobalt">${req.id} • ${req.module}</span>
            <span class="px-2.5 py-0.5 text-[11px] font-bold border ${badgeColor} uppercase">${req.status}</span>
          </div>
          <div>
            <div class="font-display font-bold text-base">${req.objectCode} (${req.action})</div>
            <div class="text-xs text-slate-500 font-medium">Oleh ${req.requester} • ${req.time}</div>
          </div>
          <p class="text-xs font-medium text-slate-700 bg-slate-50 p-3 border border-slate-200">${req.reason}</p>

          <!-- Detail Perubahan Apa Saja (Field-by-Field Diff) -->
          <div class="space-y-1">
            <div class="text-[10px] font-mono font-bold uppercase text-slate-400">Detail Perubahan (Sebelum → Sesudah)</div>
            ${diffHtml}
          </div>

          ${req.reviewNote ? `
            <div class="p-3 border ${req.status === 'rejected' ? 'bg-red-50 border-red-200 text-red-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'} text-xs">
              <span class="font-bold block mb-0.5">${req.status === 'rejected' ? 'Alasan Penolakan Supervisor:' : 'Catatan Supervisor:'}</span>
              ${req.reviewNote}
            </div>
          ` : ''}
        </div>

        ${isPending && isAdminRole() ? `
          <div class="space-y-2 pt-1 border-t border-slate-200">
            <input
              id="reviewNote-${req.id}"
              type="text"
              placeholder="Tulis catatan / alasan jika ditolak (wajib saat Reject)..."
              class="w-full px-3 py-2 bg-slate-50 border border-slate-300 focus:border-ink text-xs font-medium outline-none"
            />
            <div class="flex gap-2">
              <button onclick="processApproval('${req.id}', 'approved')" class="flex-1 py-2 bg-limepop hover:bg-[#2563EB] border border-slate-200 font-bold text-xs">Approve ✅</button>
              <button onclick="processApproval('${req.id}', 'rejected')" class="flex-1 py-2 bg-white hover:bg-red-50 border border-slate-200 font-bold text-xs text-coral">Reject ✖</button>
            </div>
          </div>
        ` : isPending ? `<div class="text-[11px] font-semibold text-slate-400 italic">Menunggu review Supervisor...</div>` : ''}
      </div>
    `;
  }).join('');
}

function processApproval(reqId, decision) {
  const req = APPROVALS.find(r => r.id === reqId);
  if (!req) return;

  const noteInput = document.getElementById(`reviewNote-${reqId}`);
  const reviewNote = noteInput ? noteInput.value.trim() : '';

  if (decision === 'rejected' && !reviewNote) {
    if (noteInput) {
      noteInput.focus();
      noteInput.classList.add('border-coral');
    }
    showToast('Harap isi alasan penolakan terlebih dahulu!', 'info');
    return;
  }

  req.status = decision;
  req.reviewNote = reviewNote;

  // Terapkan perubahan ke aset jika disetujui dan memiliki payload
  if (decision === 'approved' && req.payload) {
    const target = findAssetById(req.payload.id);
    if (target) {
      if (req.payload.type === 'moveMarker') {
        target.lat = req.payload.lat;
        target.lng = req.payload.lng;
        syncLinkedCablesForAsset(target);
      } else if (req.payload.type === 'editAsset') {
        Object.assign(target, req.payload.updates);
      }
      renderMapAssets();
    }
  }

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
    action: `change_request.${decision}`,
    obj: req.objectCode,
    summary: `${decision.toUpperCase()} ${req.id} (${req.action})${reviewNote ? ` • Alasan: ${reviewNote}` : ''}`
  });

  saveApprovalsAndAudit();
  renderApprovals();
  renderAuditLogs();
  showToast(`Request ${reqId} berhasil di-${decision}!`, decision === 'approved' ? 'success' : 'info');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let BACKUP_SETTINGS = (() => {
  try {
    const raw = localStorage.getItem('bnm_backup_settings');
    if (raw) return { enabled: true, schedule: 'daily', emailTo: '', lastBackupAt: '', lastBackupStatus: '', lastBackupTrigger: '', ...JSON.parse(raw) };
  } catch {}
  return { enabled: true, schedule: 'daily', emailTo: '', lastBackupAt: '', lastBackupStatus: '', lastBackupTrigger: '' };
})();

function renderBackupSettingsUI() {
  const card = document.getElementById('backupSettingsCard');
  if (card) card.classList.toggle('hidden', !isAdminRole());
  const emailInp = document.getElementById('backupEmailInput');
  const schedSel = document.getElementById('backupScheduleSelect');
  const badge = document.getElementById('backupStatusBadge');
  const lastEl = document.getElementById('backupLastInfo');

  if (emailInp) emailInp.value = BACKUP_SETTINGS.emailTo || '';
  if (schedSel) schedSel.value = BACKUP_SETTINGS.enabled === false ? 'off' : (BACKUP_SETTINGS.schedule || 'daily');
  if (badge) {
    if (BACKUP_SETTINGS.enabled === false) {
      badge.textContent = 'Nonaktif (Manual)';
      badge.className = 'text-[11px] font-mono font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200';
    } else {
      badge.textContent = BACKUP_SETTINGS.schedule === 'weekly' ? 'Aktif • Mingguan' : 'Aktif • Harian';
      badge.className = 'text-[11px] font-mono font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200';
    }
  }
  if (lastEl) {
    lastEl.textContent = BACKUP_SETTINGS.lastBackupAt
      ? `Backup terakhir: ${BACKUP_SETTINGS.lastBackupAt.replace('T', ' ').slice(0, 19)} UTC (${BACKUP_SETTINGS.lastBackupTrigger || 'auto'})`
      : 'Belum pernah backup ke email.';
  }
}

function saveBackupSettings() {
  if (!isAdminRole()) {
    showToast('Akses ditolak: Hanya Owner & Supervisor yang dapat mengubah pengaturan backup 🔒', 'info');
    return;
  }
  const emailTo = (document.getElementById('backupEmailInput')?.value || '').trim();
  const schedVal = document.getElementById('backupScheduleSelect')?.value || 'daily';
  if (emailTo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTo)) {
    showToast('Format email tujuan backup tidak valid.', 'info');
    return;
  }

  BACKUP_SETTINGS = {
    ...BACKUP_SETTINGS,
    emailTo,
    enabled: schedVal !== 'off',
    schedule: schedVal === 'weekly' ? 'weekly' : 'daily',
  };
  try { localStorage.setItem('bnm_backup_settings', JSON.stringify(BACKUP_SETTINGS)); } catch {}
  renderBackupSettingsUI();
  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'owner',
    action: 'backup.config',
    obj: emailTo || 'ENV_DEFAULT',
    summary: `Simpan jadwal backup email (${schedVal})`
  });
  saveApprovalsAndAudit();
  renderAuditLogs();
  flushSupabaseSync(false);
  showToast('Pengaturan backup email disimpan & disinkronkan ke server ✅', 'success');
}

async function triggerManualEmailBackup() {
  if (!isAdminRole()) {
    showToast('Akses ditolak: Hanya Owner & Supervisor yang dapat mengirim backup 🔒', 'info');
    return;
  }
  if (!location.protocol.startsWith('http')) {
    showToast('Jalankan lewat server / Vercel untuk mengirim email backup.', 'info');
    return;
  }
  const emailTo = (document.getElementById('backupEmailInput')?.value || BACKUP_SETTINGS.emailTo || '').trim();
  const btn = document.getElementById('btnSendBackupNow');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Mengirim...';
  }
  try {
    const res = await fetch('/api/backup/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: emailTo, snapshot: buildAppStateSnapshot() }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      BACKUP_SETTINGS.emailTo = data.to || emailTo;
      BACKUP_SETTINGS.lastBackupAt = data.sentAt || new Date().toISOString();
      BACKUP_SETTINGS.lastBackupStatus = 'success';
      BACKUP_SETTINGS.lastBackupTrigger = 'manual-ui';
      try { localStorage.setItem('bnm_backup_settings', JSON.stringify(BACKUP_SETTINGS)); } catch {}
      renderBackupSettingsUI();
      showToast(`Backup terkirim ke ${data.to} (${data.fileName}) 📧`, 'success');
    } else {
      showToast(`Gagal kirim backup: ${data.error || `HTTP ${res.status}`}`, 'info');
    }
  } catch (err) {
    showToast(`Gagal kirim backup: ${err.message || 'Network error'}`, 'info');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '📧 Kirim Backup Sekarang';
    }
  }
}

function downloadLocalJsonBackup() {
  if (!isAdminRole()) {
    showToast('Akses ditolak: Hanya Owner & Supervisor yang dapat mengunduh backup 🔒', 'info');
    return;
  }
  const snap = buildAppStateSnapshot();
  const payload = {
    meta: {
      app: 'BNM - Barada Network Maps',
      version: '1.0',
      exportedAt: new Date().toISOString(),
      trigger: 'local-download',
      counts: {
        customers: snap.assets.customers.length,
        odps: snap.assets.odps.length,
        odcs: snap.assets.odcs.length,
        jointboxes: snap.assets.jointboxes.length,
        pops: snap.assets.pops.length,
        cables: snap.assets.cables.length,
        olts: snap.olts.length,
        users: snap.users.length,
        areas: snap.areas.length,
      }
    },
    data: snap
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  a.href = URL.createObjectURL(blob);
  a.download = `BNM_Backup_${stamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  showToast('File backup sistem lengkap (.json) berhasil diunduh 📥', 'success');
}

function renderAuditLogs() {
  const tbody = document.getElementById('auditTableBody');
  tbody.innerHTML = AUDIT_LOGS.map(log => `
    <tr class="hover:bg-slate-50/80">
      <td class="p-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">${escapeHtml(log.ts)}</td>
      <td class="p-4 font-bold text-ink">${escapeHtml(log.actor)}</td>
      <td class="p-4"><span class="px-2 py-0.5 rounded-lg bg-sky-50 text-cobalt font-mono text-[11px] border border-sky-200">${escapeHtml(log.action)}</span></td>
      <td class="p-4 font-mono font-bold">${escapeHtml(log.obj)}</td>
      <td class="p-4 text-slate-600">${escapeHtml(log.summary)}</td>
    </tr>
  `).join('');
}

// ==========================================
// 8. MODAL TAMBAH ASET & TOAST
// ==========================================
function renderModalAreaOptions() {
  const sel = document.getElementById('newAssetArea');
  if (!sel) return;
  const available = currentRole === 'teknisi'
    ? SERVICE_AREAS.filter(a => a.name === 'Kebumen Kota')
    : SERVICE_AREAS;
  const list = available.length > 0 ? available : [{ name: 'Kebumen Kota' }];
  sel.innerHTML = list.map(a => `<option value="${a.name}">${a.name}</option>`).join('');
  if (activeAreaScope !== 'ALL' && list.some(a => a.name === activeAreaScope)) {
    sel.value = activeAreaScope;
  }
}

function openAddModal() {
  const modal = document.getElementById('addModal');
  const title = document.getElementById('modalTitle');
  const submitBtn = document.getElementById('modalSubmitBtn');
  const typeSel = document.getElementById('newAssetType');

  if (isAdminRole()) {
    title.textContent = 'Tambah Aset Jaringan';
    submitBtn.textContent = 'Simpan ke Peta 🚀';
    if (typeSel) {
      Array.from(typeSel.options).forEach(opt => { opt.disabled = false; opt.hidden = false; });
    }
  } else {
    title.textContent = 'Tambah Pelanggan Baru';
    submitBtn.textContent = 'Simpan Pelanggan ✅';
    if (typeSel) {
      typeSel.value = 'customer';
      Array.from(typeSel.options).forEach(opt => {
        const allow = opt.value === 'customer';
        opt.disabled = !allow;
        opt.hidden = !allow;
      });
    }
  }

  renderModalAreaOptions();
  toggleNewAssetTypeFields();
  modal.classList.remove('hidden');
}

function toggleNewAssetTypeFields() {
  const type = document.getElementById('newAssetType').value;
  const odpSection = document.getElementById('newOdpOltSection');
  const customerOdpSection = document.getElementById('newCustomerOdpSection');
  const cableSection = document.getElementById('newCableSection');
  const singleSection = document.getElementById('newSinglePointSection');

  odpSection.classList.toggle('hidden', type !== 'odp');
  customerOdpSection.classList.toggle('hidden', type !== 'customer');
  cableSection.classList.toggle('hidden', type !== 'cable');
  singleSection.classList.toggle('hidden', type === 'cable');

  if (type === 'customer') {
    renderCustomerOltSelect();
    renderCustomerOdpDatalist();
    const curOdp = document.getElementById('newCustomerOdpName')?.value || '';
    renderCustomerOdpPortOptions(curOdp);
    // Jika ada OLT aktif yang belum punya daftar ONU, otomatis sinkronkan di background
    if (OLT_LIST.some(o => getOltOnuList(o).length === 0)) {
      syncAllConnectedOltCustomers(true);
    }
  }
}

function renderCustomerOdpDatalist() {
  const dl = document.getElementById('odpCodeDatalist');
  if (!dl) return;
  dl.innerHTML = getVisibleAssets(ASSETS.odps)
    .map(o => `<option value="${escapeHtml(o.code)}">${escapeHtml(o.name)} (${o.usedPorts}/${o.capacity})</option>`)
    .join('');
}

function renderCustomerOdpPortOptions(odpCode, preferredPort = '') {
  const sel = document.getElementById('newCustomerOdpPort');
  if (!sel) return;
  const cleanCode = String(odpCode || '').trim().toUpperCase();
  const odp = ASSETS.odps.find(o => o.code.toUpperCase() === cleanCode);
  const cap = odp ? (odp.capacity || 8) : 8;
  const usedCusts = ASSETS.customers.filter(c => (c.odpCode || '').toUpperCase() === cleanCode);

  let firstFree = '';
  const options = [];
  for (let i = 1; i <= cap; i++) {
    const portVal = `Port ${i}`;
    const occ = usedCusts.find(c => (c.odpPort || '').toLowerCase().startsWith(portVal.toLowerCase()));
    if (!occ && !firstFree) firstFree = portVal;
    const label = occ ? `${portVal} (Terpakai: ${occ.name})` : `${portVal} (Kosong)`;
    options.push(`<option value="${portVal}">${escapeHtml(label)}</option>`);
  }
  sel.innerHTML = options.join('');
  if (preferredPort) sel.value = preferredPort;
  else if (firstFree) sel.value = firstFree;
}

function openAddCustomerModal() {
  openAddModal();
  const typeSel = document.getElementById('newAssetType');
  if (typeSel) {
    typeSel.value = 'customer';
    toggleNewAssetTypeFields();
  }
}

function openAddCustomerFromOdp(odpId, preferredPort = '') {
  const odp = findAssetById(odpId);
  if (!odp) return;

  openAddModal();
  const typeSel = document.getElementById('newAssetType');
  if (typeSel) {
    typeSel.value = 'customer';
    toggleNewAssetTypeFields();
  }
  const areaSel = document.getElementById('newAssetArea');
  if (areaSel && odp.area) areaSel.value = odp.area;

  const odpInput = document.getElementById('newCustomerOdpName');
  if (odpInput) odpInput.value = odp.code;
  renderCustomerOdpPortOptions(odp.code, preferredPort);

  const autoChk = document.getElementById('newCustomerAutoDrawDropcore');
  if (autoChk) autoChk.checked = true;

  const hint = document.getElementById('modalCoordsHint');
  if (hint) {
    hint.textContent = `Langkah 1: Tempel/isi titik koordinat pelanggan, lalu lanjut gambar DropCore dari ${odp.code}.`;
  }
  showToast(`Menambah pelanggan di ${odp.code}. Isi titik koordinat pelanggan dulu! 📍`, 'info');
}

function getOltOnuList(olt) {
  if (!olt) return [];
  return Array.isArray(olt.onus) ? olt.onus : [];
}

function renderCustomerOltSelect() {
  renderCustomerOltOnuOptions();
}

function getAllConnectedOltOnus() {
  const visibleOlts = currentRole === 'teknisi'
    ? OLT_LIST.filter(o => o.area === 'Kebumen Kota')
    : OLT_LIST;

  const entries = [];
  visibleOlts.forEach(olt => {
    getOltOnuList(olt).forEach(onu => {
      entries.push({ olt, onu });
    });
  });
  return entries;
}

function renderCustomerOltOnuOptions() {
  const sel = document.getElementById('newCustomerHiosoSelect');
  if (!sel) return;

  const entries = getAllConnectedOltOnus();
  if (entries.length === 0) {
    sel.innerHTML = `<option value="">-- Belum ada pelanggan sinkron di OLT (klik Sync OLT) --</option>`;
    return;
  }

  sel.innerHTML = `<option value="">-- Pilih Nama Pelanggan dari OLT Terhubung (${entries.length}) --</option>` +
    entries.map(({ olt, onu }) =>
      `<option value="${escapeHtml(olt.id)}::${escapeHtml(onu.onuId)}">${escapeHtml(onu.name)} • ${escapeHtml(olt.name)} (${escapeHtml(onu.ponPort)} • ${onu.rxPowerDbm} dBm)</option>`
    ).join('');
}

function renderHiosoOnuOptions() {
  renderCustomerOltOnuOptions();
}

function onSelectHiosoCustomer(compositeVal) {
  if (!compositeVal) return;
  const [oltId, onuId] = compositeVal.includes('::') ? compositeVal.split('::') : ['', compositeVal];
  const entries = getAllConnectedOltOnus();
  const found = entries.find(e => (!oltId || e.olt.id === oltId) && e.onu.onuId === onuId);
  const onu = found ? found.onu : HIOSO_OLT_ONUS.find(o => o.onuId === onuId);
  const olt = found ? found.olt : null;
  if (!onu) return;

  document.getElementById('newAssetCode').value = onu.code;
  document.getElementById('newAssetName').value = onu.name;
  document.getElementById('newCustomerRxPower').value = onu.rxPowerDbm;
  document.getElementById('newCustomerPonPort').value = onu.ponPort;
  document.getElementById('newCustomerOnuMac').value = onu.mac;
  const oltNameEl = document.getElementById('newCustomerOltName');
  if (oltNameEl && olt) oltNameEl.value = olt.name;
  showToast(`Data ${onu.name} (${onu.ponPort} • ${onu.rxPowerDbm} dBm) dimuat dari ${olt ? olt.name : 'OLT'}! ⚡`, 'success');
}

async function syncAllConnectedOltCustomers(silent = false) {
  if (!silent) {
    showToast('Menyinkronkan daftar pelanggan dari semua OLT terhubung...', 'info');
  }
  await checkAllOltsRealtime(false);
  renderCustomerOltOnuOptions();
  const total = getAllConnectedOltOnus().length;
  if (!silent) {
    showToast(`Sinkronisasi OLT selesai (${total} pelanggan/ONU tersedia) 🔄`, 'success');
  }
}

function toggleEditCustomerOltPon(customerId) {
  const box = document.getElementById('editCustOltPonBox');
  const oltSel = document.getElementById('detailCustOltSelect');
  if (!box || !oltSel) return;

  const isHidden = box.classList.contains('hidden');
  box.classList.toggle('hidden', !isHidden);
  if (!isHidden) return;

  const cust = findAssetById(customerId);
  const visibleOlts = currentRole === 'teknisi'
    ? OLT_LIST.filter(o => o.area === 'Kebumen Kota')
    : OLT_LIST;

  oltSel.innerHTML = visibleOlts.map(o => `<option value="${o.id}">${o.name} (${o.brand} • ${o.ponCount} PON)</option>`).join('');
  const matchedOlt = visibleOlts.find(o => o.name === cust?.oltCode) || visibleOlts[0];
  if (matchedOlt) oltSel.value = matchedOlt.id;

  onDetailCustOltChange(cust?.ponPort, cust?.onuMac);
}

function onDetailCustOltChange(preferredPon = '', preferredMac = '') {
  const oltId = document.getElementById('detailCustOltSelect')?.value;
  const ponSel = document.getElementById('detailCustPonSelect');
  const olt = OLT_LIST.find(o => o.id === oltId);
  if (!ponSel || !olt) return;

  const totalPon = parseInt(olt.ponCount || 2, 10);
  const ponSet = new Set();
  for (let i = 1; i <= totalPon; i++) ponSet.add(`PON ${i}`);
  getOltOnuList(olt).forEach(o => { if (o.ponPort) ponSet.add(o.ponPort); });
  if (preferredPon) ponSet.add(preferredPon);

  ponSel.innerHTML = Array.from(ponSet).map(p => `<option value="${p}">${p}</option>`).join('');
  if (preferredPon && ponSet.has(preferredPon)) {
    ponSel.value = preferredPon;
  }
  renderDetailCustOnuOptions(preferredMac);
}

function renderDetailCustOnuOptions(preferredMac = '') {
  const oltId = document.getElementById('detailCustOltSelect')?.value;
  const ponVal = document.getElementById('detailCustPonSelect')?.value;
  const onuSel = document.getElementById('detailCustOnuSelect');
  if (!onuSel) return;

  const olt = OLT_LIST.find(o => o.id === oltId);
  const onus = getOltOnuList(olt).filter(o => !ponVal || o.ponPort === ponVal);
  onuSel.innerHTML = `<option value="">-- Pertahankan ONU / Manual (${ponVal || 'PON'}) --</option>` +
    onus.map(o => `<option value="${o.onuId}">${o.name} • ${o.mac} (${o.rxPowerDbm} dBm)</option>`).join('');

  if (preferredMac) {
    const match = onus.find(o => o.mac === preferredMac);
    if (match) onuSel.value = match.onuId;
  }
}

function saveCustomerOltPonUpdate(customerId) {
  const cust = findAssetById(customerId);
  if (!cust) return;

  const oltId = document.getElementById('detailCustOltSelect')?.value;
  const ponVal = document.getElementById('detailCustPonSelect')?.value;
  const onuId = document.getElementById('detailCustOnuSelect')?.value;
  const olt = OLT_LIST.find(o => o.id === oltId);
  if (!olt) {
    showToast('Pilih OLT terlebih dahulu!', 'info');
    return;
  }

  cust.oltCode = olt.name;
  cust.ponPort = ponVal || cust.ponPort || 'PON 1';

  if (onuId) {
    const onu = getOltOnuList(olt).find(o => o.onuId === onuId);
    if (onu) {
      cust.ponPort = onu.ponPort || cust.ponPort;
      cust.onuMac = onu.mac;
      cust.rxPowerDbm = onu.rxPowerDbm;
    }
  }

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
    action: 'customer.olt_pon_update',
    obj: cust.code,
    summary: `Update OLT/PON ${cust.name} → ${cust.oltCode} (${cust.ponPort})`
  });
  saveApprovalsAndAudit();
  renderMapAssets();
  renderAssetTable();
  renderAuditLogs();
  openDetailPanel(cust);
  showToast(`Pelanggan ${cust.name} dipindahkan ke ${cust.oltCode} (${cust.ponPort}) ✅`, 'success');
}

async function syncSingleCustomerRx(customerId) {
  const cust = findAssetById(customerId);
  if (!cust) return;

  const olt = OLT_LIST.find(o => o.name === cust.oltCode) || OLT_LIST[0];
  let onuList = getOltOnuList(olt);

  if (olt && location.protocol.startsWith('http')) {
    const probe = await probeOltRealtime(olt.ip, olt.port || 80, olt.username || '', olt.password || '', olt.ponCount || 2, olt.brand || 'Hioso', olt.protocol || '');
    if (probe.online && probe.onus && probe.onus.length > 0) {
      olt.onus = probe.onus;
      saveOltList();
      onuList = probe.onus;
    }
  }

  const match = onuList.find(o => (cust.onuMac && o.mac === cust.onuMac) || o.code === cust.code || o.name === cust.name);
  if (match) {
    cust.rxPowerDbm = match.rxPowerDbm;
    cust.ponPort = match.ponPort;
    cust.onuMac = match.mac;
    openDetailPanel(cust);
    showToast(`Redaman ${cust.name} diperbarui: ${cust.rxPowerDbm} dBm (${olt ? olt.name : 'OLT'}) 📡`, 'success');
  } else {
    showToast(`Data ONU ${cust.name} belum ditemukan di ${olt ? olt.name : 'OLT'} — lakukan Sync OLT terlebih dahulu.`, 'info');
  }
}

function closeAddModal() {
  document.getElementById('addModal').classList.add('hidden');
  if (pickPreviewMarker) {
    map.removeLayer(pickPreviewMarker);
    pickPreviewMarker = null;
  }
}

function openAddModalAt(lat, lng) {
  openAddModal();
  document.getElementById('newAssetLat').value = Number(lat).toFixed(6);
  document.getElementById('newAssetLng').value = Number(lng).toFixed(6);
  document.getElementById('modalCoordsHint').textContent = `Menggunakan lokasi hasil pencarian (${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)})`;
}

function startPickOnMap() {
  isPickingOnMap = true;
  document.getElementById('addModal').classList.add('hidden');
  document.getElementById('pickModeBanner').classList.remove('hidden');
  document.getElementById('map').classList.add('map-pick-mode');
  switchTab('map');
}

function cancelPickOnMap(reopenModal = true) {
  isPickingOnMap = false;
  document.getElementById('pickModeBanner').classList.add('hidden');
  document.getElementById('map').classList.remove('map-pick-mode');
  if (reopenModal) {
    document.getElementById('addModal').classList.remove('hidden');
  }
}

function refreshModalGPS() {
  const applyCoords = (latVal, lngVal, label) => {
    const lat = Number(latVal).toFixed(6);
    const lng = Number(lngVal).toFixed(6);
    document.getElementById('newAssetLat').value = lat;
    document.getElementById('newAssetLng').value = lng;
    document.getElementById('modalCoordsHint').textContent = `${label} (${lat}, ${lng})`;
    showToast('Koordinat GPS diperbarui! 📍', 'info');
  };

  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => applyCoords(pos.coords.latitude, pos.coords.longitude, 'GPS perangkat'),
      () => applyCoords(-7.6722 + (Math.random() - 0.5) * 0.003, 109.6611 + (Math.random() - 0.5) * 0.003, 'Koordinat Kebumen'),
      { enableHighAccuracy: true, timeout: 4000 }
    );
  } else {
    applyCoords(-7.6722 + (Math.random() - 0.5) * 0.003, 109.6611 + (Math.random() - 0.5) * 0.003, 'Koordinat Kebumen');
  }
}

function previewPhoto(event) {
  const file = event.target.files[0];
  if (file) {
    document.getElementById('photoLabel').textContent = `Foto siap: ${file.name}`;
  }
}

function handleAddSubmit(e) {
  e.preventDefault();
  const type = document.getElementById('newAssetType').value;

  if (type === 'cable') {
    startDrawCableRoute();
    return;
  }

  const code = document.getElementById('newAssetCode').value.trim().toUpperCase();
  const name = document.getElementById('newAssetName').value.trim();
  const selectedArea = document.getElementById('newAssetArea')?.value || (activeAreaScope !== 'ALL' ? activeAreaScope : (SERVICE_AREAS[0]?.name || 'Kebumen Kota'));
  const description = document.getElementById('newAssetDescription').value.trim();
  const oltName = document.getElementById('newOdpOltName').value.trim();
  const oltBrand = document.getElementById('newOdpOltBrand').value.trim();
  const ponPort = document.getElementById('newOdpPonPort').value.trim();

  if (currentRole === 'teknisi' && type !== 'customer') {
    showToast('Akses ditolak (403): Teknisi hanya dapat menambahkan Pelanggan baru 🔒', 'info');
    return;
  }

  const lat = parseFloat(document.getElementById('newAssetLat').value) || -7.6722;
  const lng = parseFloat(document.getElementById('newAssetLng').value) || 109.6611;

  if (type === 'odp') {
    ASSETS.odps.push({
      id: `odp-${Date.now()}`,
      type: 'ODP',
      code,
      name,
      area: selectedArea,
      lat,
      lng,
      capacity: 8,
      usedPorts: 0,
      status: 'active',
      parentOdc: 'ODC-KBM-01',
      oltName: oltName || 'OLT-GMDP-KBM-01',
      oltBrand: oltBrand || 'Huawei',
      ponPort: ponPort || 'PON 1/1/1',
      description,
      notes: 'Baru ditambahkan via Quick Action.'
    });
  } else if (type === 'customer') {
    const manualOdp = (document.getElementById('newCustomerOdpName').value.trim() || 'ODP-KBM-002').toUpperCase();
    const odpPort = document.getElementById('newCustomerOdpPort')?.value || 'Port 1';
    const manualPhone = document.getElementById('newCustomerPhone').value.trim();
    const rxRaw = parseFloat(document.getElementById('newCustomerRxPower').value);
    const ponPort = document.getElementById('newCustomerPonPort').value || 'PON 1';
    const onuMac = document.getElementById('newCustomerOnuMac').value || '';
    const selectedOltName = document.getElementById('newCustomerOltName')?.value || 'OLT-HIOSO-KBM-01';
    const autoDrawDropcore = document.getElementById('newCustomerAutoDrawDropcore')?.checked;

    const newCust = {
      id: `cust-${Date.now()}`,
      type: 'CUSTOMER',
      code,
      name,
      area: selectedArea,
      lat,
      lng,
      package: '50 Mbps Home',
      status: 'active',
      phone: manualPhone || '-',
      odpCode: manualOdp,
      odpPort,
      odcCode: 'ODC-KBM-01',
      oltCode: selectedOltName,
      ponPort,
      onuMac,
      rxPowerDbm: !isNaN(rxRaw) ? rxRaw : -19.5,
      description,
    };
    ASSETS.customers.push(newCust);

    const linkedOdp = ASSETS.odps.find(o => o.code.toUpperCase() === manualOdp);
    if (linkedOdp) {
      const usedCount = ASSETS.customers.filter(c => (c.odpCode || '').toUpperCase() === manualOdp).length;
      linkedOdp.usedPorts = Math.min(linkedOdp.capacity || 8, Math.max(linkedOdp.usedPorts || 0, usedCount));
    }

    if (autoDrawDropcore && linkedOdp) {
      renderMapAssets();
      renderAreaScopeCards();
      renderAssetTable();
      closeAddModal();
      startDrawDropcoreForCustomer(linkedOdp, newCust);
      return;
    }
  } else if (type === 'jointbox') {
    ASSETS.jointboxes.push({
      id: `jb-${Date.now()}`,
      type: 'JOINT_BOX',
      code,
      name,
      area: selectedArea,
      lat,
      lng,
      closureType: 'Inline 24 Core',
      spliceCount: 12,
      status: 'active',
      description,
      notes: 'Joint Box baru ditambahkan di peta.'
    });
  } else if (type === 'pop') {
    ASSETS.pops.push({
      id: `pop-${Date.now()}`,
      type: 'POP',
      code,
      name,
      area: selectedArea,
      lat,
      lng,
      oltCount: 1,
      uplinkCapacity: '10 Gbps',
      status: 'active',
      description,
      notes: 'POP baru ditambahkan di peta.'
    });
  } else {
    ASSETS.odcs.push({
      id: `odc-${Date.now()}`,
      type: 'ODC',
      code,
      name,
      area: selectedArea,
      lat,
      lng,
      capacity: 96,
      usedCore: 0,
      status: 'active',
      parentOlt: 'OLT-GMDP-KBM-01',
      description,
      notes: 'ODC baru.'
    });
  }

  renderMapAssets();
  map.flyTo([lat, lng], 17);
  closeAddModal();
  showToast(`${code} berhasil ditambahkan ke peta! 🎉`, 'success');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  const bg = type === 'success' ? 'bg-limepop' : 'bg-white';
  toast.className = `pointer-events-auto px-4 py-3 rounded-2xl ${bg} border border-slate-200 shadow-pop text-xs font-bold text-ink flex items-center gap-2 transition-all`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(-6px)';
    setTimeout(() => toast.remove(), 250);
  }, 3200);
}

// ==========================================
// 9. EXPORT EXCEL (.XLSX) DENGAN LINK GOOGLE MAPS
// ==========================================
function exportCustomersToExcel() {
  if (typeof XLSX === 'undefined') {
    showToast('Library Excel belum termuat, pastikan koneksi internet aktif.', 'info');
    return;
  }

  const visibleCustomers = getVisibleAssets(ASSETS.customers);
  if (visibleCustomers.length === 0) {
    showToast('Tidak ada data pelanggan pada area ini.', 'info');
    return;
  }

  const rows = visibleCustomers.map((c, idx) => {
    const gmapsUrl = `https://www.google.com/maps?q=${c.lat},${c.lng}`;
    return {
      'No': idx + 1,
      'Kode Pelanggan': c.code,
      'Nama Pelanggan': c.name,
      'Area': c.area,
      'Paket': c.package,
      'Status': c.status,
      'No. HP (Masked)': c.phone,
      'ODP': c.odpCode,
      'Port': c.odpPort,
      'OLT / PON': `${c.oltCode || 'Hioso EPON 2-PON'} (${c.ponPort || 'PON 1'})`,
      'Redaman (dBm)': c.rxPowerDbm !== undefined ? c.rxPowerDbm : '-',
      'Latitude': c.lat,
      'Longitude': c.lng,
      'Link Google Maps': gmapsUrl
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows);

  // Jadikan kolom "Link Google Maps" (kolom N / index 13) sebagai hyperlink aktif di Excel
  visibleCustomers.forEach((c, idx) => {
    const cellRef = XLSX.utils.encode_cell({ r: idx + 1, c: 13 });
    if (ws[cellRef]) {
      ws[cellRef].l = {
        Target: `https://www.google.com/maps?q=${c.lat},${c.lng}`,
        Tooltip: `Buka lokasi ${c.name} di Google Maps`
      };
    }
  });

  ws['!cols'] = [
    { wch: 5 },  // No
    { wch: 15 }, // Kode
    { wch: 24 }, // Nama
    { wch: 12 }, // Area
    { wch: 16 }, // Paket
    { wch: 20 }, // Status
    { wch: 16 }, // HP
    { wch: 14 }, // ODP
    { wch: 16 }, // Port
    { wch: 12 }, // Lat
    { wch: 12 }, // Lng
    { wch: 44 }, // Link GMaps
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Koordinat Pelanggan');

  const dateTag = new Date().toISOString().slice(0, 10);
  const fileName = `ISP_MAPS_Pelanggan_${currentRole}_${dateTag}.xlsx`;
  XLSX.writeFile(wb, fileName);

  // Catat ke Audit Log sesuai PRD 6.16 & 6.17
  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: isAdminRole() ? 'raka.supervisor' : 'budi.teknisi',
    action: 'data.export_excel',
    obj: `${visibleCustomers.length} customers`,
    summary: `Export Excel koordinat + link Google Maps (${fileName})`
  });
  renderAuditLogs();

  showToast(`Export Excel berhasil (${visibleCustomers.length} pelanggan + link GMaps) 📊`, 'success');
}

// ==========================================
// 10. IMPORT KOORDINAT PELANGGAN VIA LINK GOOGLE MAPS
// ==========================================
let parsedImportRows = [];

function openImportModal() {
  if (currentRole === 'teknisi') {
    showToast('Akses ditolak (403): Teknisi tidak memiliki izin data.import 🔒', 'info');
    return;
  }
  parsedImportRows = [];
  document.getElementById('importFileInput').value = '';
  document.getElementById('importFileName').textContent = 'Pilih file Excel (.xlsx / .xls) atau .csv';
  document.getElementById('importPreviewSection').classList.add('hidden');
  document.getElementById('btnConfirmImport').disabled = true;
  document.getElementById('btnConfirmImport').textContent = 'Import Data Valid 🚀';
  document.getElementById('importModal').classList.remove('hidden');
  lucide.createIcons();
  scheduleSupabaseSync();
}

function closeImportModal() {
  document.getElementById('importModal').classList.add('hidden');
}

function downloadImportTemplate() {
  if (typeof XLSX === 'undefined') {
    showToast('Library Excel belum termuat.', 'info');
    return;
  }
  const sample = [
    {
      'Kode Pelanggan': 'CUST-301',
      'Nama Pelanggan': 'Kedai Kopi Nusantara',
      'Area': 'Kemang',
      'Paket': '100 Mbps Biz',
      'Status': 'active',
      'No. HP': '0812-8899-1122',
      'Alamat': 'Jl. Kemang Timur No. 45',
      'ODP': 'ODP-KMG-002',
      'Port': 'Port 8',
      'Link Google Maps': 'https://www.google.com/maps?q=-6.2618,106.8145'
    },
    {
      'Kode Pelanggan': 'CUST-302',
      'Nama Pelanggan': 'Rizal Fauzi',
      'Area': 'Kemang',
      'Paket': '50 Mbps Home',
      'Status': 'pending_installation',
      'No. HP': '0813-7744-5566',
      'Alamat': 'Jl. Bangka IX No. 12',
      'ODP': 'ODP-KMG-003',
      'Port': 'Port 6',
      'Link Google Maps': 'https://www.google.com/maps/@-6.2591,106.8112,17z'
    }
  ];

  const ws = XLSX.utils.json_to_sheet(sample);
  ws['!cols'] = [
    { wch: 15 }, { wch: 24 }, { wch: 12 }, { wch: 16 }, { wch: 20 },
    { wch: 16 }, { wch: 26 }, { wch: 14 }, { wch: 10 }, { wch: 46 }
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template Import');
  XLSX.writeFile(wb, 'Template_Import_Pelanggan_GMaps.xlsx');
  showToast('Template Excel berhasil diunduh 📄', 'success');
}

function isValidIndonesiaCoord(lat, lng) {
  if (isNaN(lat) || isNaN(lng)) return false;
  if (Math.abs(lat) < 0.01 && Math.abs(lng) < 0.01) return false;
  return lat >= -11.2 && lat <= 6.2 && lng >= 94.9 && lng <= 141.1;
}

function parseCoordValue(val) {
  const s = String(val ?? '').trim();
  if (!s) return NaN;
  // Tangani format koma desimal lokal Indonesia seperti "-7,6722"
  const normalized = (s.includes(',') && !s.includes('.')) ? s.replace(',', '.') : s;
  return parseFloat(normalized);
}

function parseDmsCoordPair(str) {
  const m = String(str || '').match(/(\d{1,2})°\s*(\d{1,2})['′]\s*(\d+(?:\.\d+)?)["″]?\s*([NS])\s*[,\s]+\s*(\d{1,3})°\s*(\d{1,2})['′]\s*(\d+(?:\.\d+)?)["″]?\s*([EW])/i);
  if (!m) return null;
  let lat = parseFloat(m[1]) + parseFloat(m[2]) / 60 + parseFloat(m[3]) / 3600;
  if (m[4].toUpperCase() === 'S') lat = -lat;
  let lng = parseFloat(m[5]) + parseFloat(m[6]) / 60 + parseFloat(m[7]) / 3600;
  if (m[8].toUpperCase() === 'W') lng = -lng;
  return isValidIndonesiaCoord(lat, lng) ? { lat: parseFloat(lat.toFixed(6)), lng: parseFloat(lng.toFixed(6)) } : null;
}

function extractCoordsFromGoogleMapsLink(linkVal, fallbackLat, fallbackLng) {
  let decodedForDms = String(linkVal || '');
  try { decodedForDms = decodeURIComponent(decodedForDms.replace(/\+/g, ' ')); } catch {}
  const dms = parseDmsCoordPair(decodedForDms);
  if (dms) return dms;

  const str = String(linkVal || '')
    .trim()
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002c|\\x2c/gi, ',')
    .replace(/\\u003d|\\x3d/gi, '=')
    .replace(/&amp;/gi, '&')
    .replace(/%2C/gi, ',');

  const patterns = [
    { re: /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/gi, swap: false },
    { re: /\/maps\/(?:search|dir(?:\/[^/?#]+)?)\/(-?\d+(?:\.\d+)?)\s*,\s*\+?(-?\d+(?:\.\d+)?)/gi, swap: false },
    { re: /[?&](?:q|query|destination|daddr|sll|ll)=(?:loc:)?(-?\d+(?:\.\d+)?)\s*,\s*\+?(-?\d+(?:\.\d+)?)/gi, swap: false },
    { re: /<meta[^>]+content=["'][^"']*staticmap[^"']*center=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?=[^"']*zoom=(?:1[5-9]|2[0-2]))/gi, swap: false },
    { re: /[?&]center=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/gi, swap: false },
    { re: /@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/gi, swap: false },
    { re: /!2d(-?\d+(?:\.\d+)?)!3d(-?\d+(?:\.\d+)?)/gi, swap: true },
    { re: /\[null\s*,\s*null\s*,\s*(-?\d+\.\d{4,})\s*,\s*(-?\d+\.\d{4,})\]/gi, swap: false },
    { re: /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/gi, swap: false, allowReverse: true }
  ];

  for (const { re, swap, allowReverse } of patterns) {
    for (const m of str.matchAll(re)) {
      const lat = parseFloat(swap ? m[2] : m[1]);
      const lng = parseFloat(swap ? m[1] : m[2]);
      if (isValidIndonesiaCoord(lat, lng)) {
        return { lat, lng };
      }
      // Jika user menulis langsung "lng, lat" tanpa URL (misal: "109.6611, -7.6722"), perbaiki urutan
      if (allowReverse && isValidIndonesiaCoord(lng, lat)) {
        return { lat: lng, lng: lat };
      }
    }
  }

  const fLat = parseCoordValue(fallbackLat);
  const fLng = parseCoordValue(fallbackLng);
  if (isValidIndonesiaCoord(fLat, fLng)) {
    return { lat: fLat, lng: fLng };
  }
  if (!isNaN(fLat) && !isNaN(fLng) && isValidIndonesiaCoord(fLng, fLat)) {
    return { lat: fLng, lng: fLat };
  }
  return null;
}

const OLC_ALPHABET_CLIENT = '23456789CFGHJMPQRVWX';
function decodeFullPlusCodeClient(code) {
  const clean = String(code || '').toUpperCase().replace(/\+/g, '');
  if (clean.length < 8) return null;
  let lat = 0, lng = 0, latPlace = 20, lngPlace = 20;
  const pairCount = Math.min(5, Math.floor(clean.length / 2));
  for (let i = 0; i < pairCount; i++) {
    const ld = OLC_ALPHABET_CLIENT.indexOf(clean[i * 2]);
    const gd = OLC_ALPHABET_CLIENT.indexOf(clean[i * 2 + 1]);
    if (ld < 0 || gd < 0) return null;
    lat += ld * latPlace;
    lng += gd * lngPlace;
    latPlace /= 20;
    lngPlace /= 20;
  }
  lat -= 90;
  lng -= 180;
  let latStep = latPlace * 20;
  let lngStep = lngPlace * 20;
  for (let i = 10; i < clean.length; i++) {
    const idx = OLC_ALPHABET_CLIENT.indexOf(clean[i]);
    if (idx < 0) break;
    latStep /= 5;
    lngStep /= 4;
    lat += Math.floor(idx / 4) * latStep;
    lng += (idx % 4) * lngStep;
  }
  return { lat: parseFloat((lat + latStep / 2).toFixed(6)), lng: parseFloat((lng + lngStep / 2).toFixed(6)) };
}

function recoverPlusCodeClient(shortCode, refLat = -7.0, refLng = 110.0) {
  const m = String(shortCode || '').toUpperCase().match(/\b([23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4})\b/);
  if (!m) return null;
  const code = m[1];
  const plusIdx = code.indexOf('+');
  if (plusIdx >= 8) return decodeFullPlusCodeClient(code);
  const padLen = 8 - plusIdx;
  if (padLen !== 2 && padLen !== 4) return null;
  const resSize = padLen === 2 ? 20 : 1;
  let best = null, bestDist = Infinity;
  for (const dLat of [-resSize, 0, resSize]) {
    for (const dLng of [-resSize, 0, resSize]) {
      const nLat = Math.min(Math.max(refLat + dLat + 90, 0), 179.9999);
      const nLng = Math.min(Math.max(refLng + dLng + 180, 0), 359.9999);
      const p = padLen === 2
        ? (OLC_ALPHABET_CLIENT[Math.floor(nLat / 20)] + OLC_ALPHABET_CLIENT[Math.floor(nLng / 20)])
        : (OLC_ALPHABET_CLIENT[Math.floor(nLat / 20)] + OLC_ALPHABET_CLIENT[Math.floor(nLng / 20)] + OLC_ALPHABET_CLIENT[Math.floor(nLat % 20)] + OLC_ALPHABET_CLIENT[Math.floor(nLng % 20)]);
      const cand = decodeFullPlusCodeClient(p + code);
      if (cand && isValidIndonesiaCoord(cand.lat, cand.lng)) {
        const dist = Math.hypot(cand.lat - refLat, cand.lng - refLng);
        if (dist < bestDist) { bestDist = dist; best = cand; }
      }
    }
  }
  return best;
}

async function geocodeClientPlace(query) {
  const q = String(query || '').trim();
  if (q.length < 3) return null;
  try {
    const pRes = await fetch(`https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(q + ', Indonesia')}`);
    if (pRes.ok) {
      const pData = await pRes.json();
      const feat = pData && Array.isArray(pData.features) && pData.features[0];
      if (feat && feat.geometry && Array.isArray(feat.geometry.coordinates)) {
        const lng = parseFloat(feat.geometry.coordinates[0]);
        const lat = parseFloat(feat.geometry.coordinates[1]);
        if (isValidIndonesiaCoord(lat, lng)) return { lat, lng };
      }
    }
  } catch {}
  try {
    const nRes = await fetch(`https://nominatim.openstreetmap.org/search?format=json&countrycodes=id&limit=1&q=${encodeURIComponent(q)}`);
    if (nRes.ok) {
      const arr = await nRes.json();
      if (Array.isArray(arr) && arr[0]) {
        const lat = parseFloat(arr[0].lat);
        const lng = parseFloat(arr[0].lon);
        if (isValidIndonesiaCoord(lat, lng)) return { lat, lng };
      }
    }
  } catch {}
  return null;
}

async function resolveGoogleMapsLinkAsync(linkVal, fallbackLat, fallbackLng, hintQuery = '') {
  const direct = extractCoordsFromGoogleMapsLink(linkVal, fallbackLat, fallbackLng);
  if (direct && isValidIndonesiaCoord(direct.lat, direct.lng)) return direct;

  const str = String(linkVal || '').trim();
  if (!/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl|maps\.google\.|www\.google\.|google\.)/i.test(str)) {
    return null;
  }

  // 1. Coba resolver server (/api/resolve-gmaps)
  let resolvedPlaceUrl = '';
  if (location.protocol.startsWith('http')) {
    try {
      const res = await fetch(`/api/resolve-gmaps?url=${encodeURIComponent(str)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.coords && isValidIndonesiaCoord(data.coords.lat, data.coords.lng)) {
          return data.coords;
        }
        if (data.finalUrl) {
          resolvedPlaceUrl = data.finalUrl;
          const fromFinal = extractCoordsFromGoogleMapsLink(resolvedPlaceUrl);
          if (fromFinal && isValidIndonesiaCoord(fromFinal.lat, fromFinal.lng)) return fromFinal;
        }
      }
    } catch {}
  }

  // 1b. Jika finalUrl berupa /maps/place/<Alamat>/ tanpa koordinat eksplisit, cek Plus Code lalu geocode nama tempat
  if (resolvedPlaceUrl) {
    try {
      const m = new URL(resolvedPlaceUrl).pathname.match(/\/maps\/place\/([^/]+)/i);
      if (m) {
        const rawPlace = decodeURIComponent(m[1].replace(/\+/g, ' '));
        const plusMatch = rawPlace.match(/\b([23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4})\b/i);
        if (plusMatch) {
          const regionHint = rawPlace.replace(/\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}\b/gi, '').split(',').slice(-2).join(',').trim();
          const refGeo = regionHint ? await geocodeClientPlace(regionHint) : null;
          const decodedPlus = recoverPlusCodeClient(plusMatch[1], refGeo ? refGeo.lat : -7.67, refGeo ? refGeo.lng : 109.66);
          if (decodedPlus && isValidIndonesiaCoord(decodedPlus.lat, decodedPlus.lng)) return decodedPlus;
        }
        const cleanQ = rawPlace
          .replace(/\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}\b/gi, '')
          .replace(/\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,4}\b/gi, '')
          .replace(/\b(?:RT|RW)\.?\s*\d+(?:\s*\/\s*(?:RW)?\.?\s*\d+)?\b/gi, '')
          .replace(/\bJl\.?\s+/gi, 'Jalan ')
          .replace(/\b(?:Kabupaten|Kab\.?|Kecamatan|Kec\.?)\s+/gi, '')
          .replace(/\b\d{5}\b/g, '')
          .trim();
        const cleanParts = cleanQ.split(',').map(s => s.trim()).filter(Boolean);
        const clientQueries = [cleanQ];
        if (cleanParts.length >= 2) clientQueries.push(cleanParts.slice(1).join(', '));
        for (const cq of clientQueries) {
          const geo = await geocodeClientPlace(cq);
          if (geo) return geo;
        }
      }
    } catch {}
  }

  // 2. Fallback: unshorten.me JSON API
  try {
    const res = await fetch(`https://unshorten.me/json/${encodeURIComponent(str)}`);
    if (res.ok) {
      const data = await res.json();
      const target = data.resolved_url || data.url || '';
      const coords = extractCoordsFromGoogleMapsLink(target);
      if (coords && isValidIndonesiaCoord(coords.lat, coords.lng)) return coords;
    }
  } catch {}

  // 3. Fallback: allorigins CORS proxy
  try {
    const res = await fetch(`https://api.allorigins.win/raw?url=${encodeURIComponent(str)}`);
    if (res.ok) {
      const html = await res.text();
      const coords = extractCoordsFromGoogleMapsLink(html);
      if (coords && isValidIndonesiaCoord(coords.lat, coords.lng)) return coords;
    }
  } catch {}

  // 4. Fallback terakhir: geocode Alamat + Area dari baris Excel/CSV jika link Google Maps valid namun privat/hanya CID
  if (hintQuery) {
    const approx = await geocodeClientPlace(hintQuery);
    if (approx) return { ...approx, approxFromAddress: true };
  }

  return null;
}

function maskPhone(phone) {
  const s = String(phone || '').trim();
  if (!s) return '08**-****-****';
  if (s.length <= 6) return s;
  return `${s.slice(0, 4)}-****-${s.slice(-4)}`;
}

function handleImportFile(event) {
  const file = event.target.files[0];
  if (!file) return;
  document.getElementById('importFileName').textContent = file.name;

  const ext = file.name.split('.').pop().toLowerCase();
  if (ext === 'kmz' || ext === 'kml') {
    handleKmzKmlImport(file, ext);
    return;
  }

  const reader = new FileReader();
  reader.onload = async (e) => {
    const data = new Uint8Array(e.target.result);
    const wb = ext === 'csv'
      ? XLSX.read(new TextDecoder('utf-8').decode(data), { type: 'string' })
      : XLSX.read(data, { type: 'array' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const rawRows = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });

    const existingCodes = new Set(ASSETS.customers.map(c => c.code.toUpperCase()));
    const seenCodes = new Set();
    const resolveCache = new Map();
    const totalRows = rawRows.length;
    let doneCount = 0;

    const fileNameEl = document.getElementById('importFileName');
    if (fileNameEl) fileNameEl.textContent = `${file.name} (Memproses link Google Maps 0/${totalRows}...)`;

    const resolveWithCache = (link, fLat, fLng, hintQuery) => {
      const cacheKey = `${String(link || '').trim()}|${fLat || ''}|${fLng || ''}|${hintQuery || ''}`;
      if (!resolveCache.has(cacheKey)) {
        resolveCache.set(cacheKey, resolveGoogleMapsLinkAsync(link, fLat, fLng, hintQuery));
      }
      return resolveCache.get(cacheKey);
    };

    const results = new Array(totalRows);
    const CONCURRENCY = 5;
    let nextIdx = 0;

    const worker = async () => {
      while (nextIdx < totalRows) {
        const idx = nextIdx++;
        const raw = rawRows[idx];
        const norm = {};
        Object.keys(raw).forEach(k => {
          norm[k.toLowerCase().trim()] = raw[k];
        });

        const code = String(norm['kode pelanggan'] || norm['kode'] || norm['customer_code'] || '').trim().toUpperCase();
        const name = String(norm['nama pelanggan'] || norm['nama'] || norm['customer_name'] || '').trim();
        const area = String(norm['area'] || 'Kebumen Kota').trim();
        const pkg = String(norm['paket'] || norm['package'] || '50 Mbps Home').trim();
        const rawStatus = String(norm['status'] || 'active').trim().toLowerCase();
        const status = (rawStatus === 'aktive' || rawStatus === 'aktif') ? 'active' : rawStatus;
        const phone = maskPhone(norm['no. hp'] || norm['no hp'] || norm['telepon'] || norm['phone'] || '');
        const address = String(norm['alamat'] || norm['address'] || '').trim();
        const odpCode = String(norm['odp'] || 'ODP-KBM-002').trim().toUpperCase();
        const odpPort = String(norm['port'] || 'Port 1').trim();
        const gmapsLink = norm['link google maps'] || norm['google maps'] || norm['link gmaps'] || norm['link'] || '';
        const hintQuery = [address, area].filter(Boolean).join(', ');
        const rawCoords = await resolveWithCache(gmapsLink, norm['latitude'] || norm['lat'], norm['longitude'] || norm['lng'], hintQuery);
        const coords = (rawCoords && isValidIndonesiaCoord(rawCoords.lat, rawCoords.lng)) ? rawCoords : null;

        results[idx] = { idx, raw, code, name, area, pkg, status, phone, address, odpCode, odpPort, coords };
        doneCount++;
        if (fileNameEl && (doneCount % 5 === 0 || doneCount === totalRows)) {
          fileNameEl.textContent = `${file.name} (Memproses link Google Maps ${doneCount}/${totalRows}...)`;
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, totalRows)) }, () => worker()));

    parsedImportRows = results.map((r) => {
      const errors = [];
      if (!r.code) errors.push('Kode wajib diisi');
      if (!r.name) errors.push('Nama wajib diisi');
      if (r.code && (existingCodes.has(r.code) || seenCodes.has(r.code))) errors.push('Kode duplikat');
      if (!r.coords) errors.push('Link Google Maps / koordinat tidak valid atau di luar wilayah Indonesia');
      if (r.code) seenCodes.add(r.code);

      return {
        rowNum: r.idx + 2,
        valid: errors.length === 0,
        errors,
        rawRow: r.raw,
        customer: r.coords ? {
          id: `cust-imp-${Date.now()}-${r.idx}`,
          type: 'CUSTOMER',
          code: r.code,
          name: r.name,
          area: r.area,
          lat: r.coords.lat,
          lng: r.coords.lng,
          package: r.pkg,
          status: ['active', 'pending_installation', 'suspended', 'nonactive'].includes(r.status) ? r.status : 'active',
          phone: r.phone,
          odpCode: r.odpCode,
          odpPort: r.odpPort,
          odcCode: r.area.toLowerCase().includes('pejagoan') ? 'ODC-PJG-02' : 'ODC-KBM-01',
          oltCode: 'OLT-GMDP-KBM-01',
          notes: r.address ? `Alamat: ${r.address} (Imported via Excel)` : 'Imported via Excel (Link GMaps)'
        } : null,
        preview: { code: r.code, name: r.name, pkg: r.pkg, area: r.area, odpCode: r.odpCode, odpPort: r.odpPort, coords: r.coords }
      };
    });

    if (fileNameEl) fileNameEl.textContent = file.name;
    renderImportPreview();
  };
  reader.readAsArrayBuffer(file);
}

function renderImportPreview() {
  const section = document.getElementById('importPreviewSection');
  const summary = document.getElementById('importSummary');
  const tbody = document.getElementById('importPreviewBody');
  const btn = document.getElementById('btnConfirmImport');

  const validCount = parsedImportRows.filter(r => r.valid).length;
  const errCount = parsedImportRows.length - validCount;

  summary.innerHTML = `
    <span class="px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200">Total: ${parsedImportRows.length} baris</span>
    <span class="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200">Valid: ${validCount}</span>
    ${errCount > 0 ? `<span class="px-2.5 py-1 rounded-full bg-red-100 text-coral border border-red-200">Error: ${errCount}</span>` : ''}
    ${errCount > 0 ? `<button type="button" onclick="downloadInvalidImportExcel()" class="ml-auto px-3 py-1 rounded-full bg-coral text-white hover:opacity-90 border border-slate-200 font-bold text-[11px] flex items-center gap-1">📥 Download Excel Tidak Valid (${errCount})</button>` : ''}
  `;

  tbody.innerHTML = parsedImportRows.map(r => `
    <tr class="${r.valid ? 'bg-white' : 'bg-red-50/60'}">
      <td class="p-2.5 font-mono text-slate-400">#${r.rowNum}</td>
      <td class="p-2.5 font-mono font-bold">${escapeHtml(r.preview.code) || '—'}</td>
      <td class="p-2.5">
        <div class="font-bold text-ink">${escapeHtml(r.preview.name) || '—'}</div>
        <div class="text-[10px] text-slate-500">${escapeHtml(r.preview.pkg)}</div>
      </td>
      <td class="p-2.5 font-mono text-[10px]">
        ${r.preview.coords ? `${r.preview.coords.lat.toFixed(5)}, ${r.preview.coords.lng.toFixed(5)}` : '<span class="text-coral">Gagal parse</span>'}
      </td>
      <td class="p-2.5 text-[10px]">${escapeHtml(r.preview.odpCode)} (${escapeHtml(r.preview.odpPort)}) • ${escapeHtml(r.preview.area)}</td>
      <td class="p-2.5">
        ${r.valid
          ? '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold text-[10px]">Siap Import</span>'
          : `<span class="text-coral font-bold text-[10px]">${escapeHtml(r.errors.join(', '))}</span>`}
      </td>
    </tr>
  `).join('');

  section.classList.remove('hidden');
  btn.disabled = validCount === 0;
  btn.textContent = `Import ${validCount} Pelanggan Valid 🚀`;
}

function downloadInvalidImportExcel() {
  const invalidRows = parsedImportRows.filter(r => !r.valid);
  if (invalidRows.length === 0) {
    showToast('Tidak ada data yang tidak valid.', 'info');
    return;
  }

  if (typeof XLSX === 'undefined') {
    showToast('Library Excel (XLSX) belum siap.', 'error');
    return;
  }

  const exportRows = invalidRows.map(r => {
    const base = {
      'Baris Excel': r.rowNum,
      'Alasan Tidak Valid': (r.errors || []).join('; '),
    };
    if (r.rawRow && typeof r.rawRow === 'object') {
      return { ...base, ...r.rawRow };
    }
    return {
      ...base,
      'Kode': r.preview?.code || '',
      'Nama': r.preview?.name || '',
      'Paket': r.preview?.pkg || '',
      'Area': r.preview?.area || '',
      'ODP': r.preview?.odpCode || '',
      'Port': r.preview?.odpPort || '',
    };
  });

  const ws = XLSX.utils.json_to_sheet(exportRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data Tidak Valid');
  const dateStr = new Date().toISOString().slice(0, 10);
  const fileName = `Data_Import_Tidak_Valid_${dateStr}.xlsx`;
  XLSX.writeFile(wb, fileName);
  showToast(`File ${fileName} (${invalidRows.length} baris) berhasil didownload 📥`, 'warning');
}

function confirmImportCustomers() {
  const validRows = parsedImportRows.filter(r => r.valid && (r.customer || r.asset));
  if (validRows.length === 0) return;

  const invalidCount = parsedImportRows.filter(r => !r.valid).length;
  if (invalidCount > 0) {
    downloadInvalidImportExcel();
  }

  let firstLatLng = null;
  validRows.forEach(r => {
    const obj = r.asset || r.customer;
    if (obj.type === 'ODP') ASSETS.odps.push(obj);
    else if (obj.type === 'ODC') ASSETS.odcs.push(obj);
    else if (obj.type === 'JOINT_BOX') ASSETS.jointboxes.push(obj);
    else if (obj.type === 'POP') ASSETS.pops.push(obj);
    else if (obj.type === 'CABLE') ASSETS.cables.push(obj);
    else ASSETS.customers.push(obj);

    if (!firstLatLng) {
      if (obj.lat && obj.lng) firstLatLng = [obj.lat, obj.lng];
      else if (obj.coords && obj.coords[0]) firstLatLng = obj.coords[0];
    }
  });

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
    action: 'data.import',
    obj: `${validRows.length} items`,
    summary: `Import ${validRows.length} data koordinat/aset ke peta`
  });
  saveApprovalsAndAudit();

  renderMapAssets();
  renderAreaScopeCards();
  renderAssetTable();
  renderAuditLogs();
  switchTab('map');

  if (firstLatLng) {
    map.flyTo(firstLatLng, 16, { duration: 0.8 });
  }

  closeImportModal();
  showToast(`Berhasil import ${validRows.length} data ke peta! 🎉`, 'success');
}

// ==========================================
// 10B. DROPDOWN IMPORT/EXPORT & KMZ HANDLER
// ==========================================
function toggleIODropdown(dropdownId) {
  const target = document.getElementById(dropdownId);
  if (!target) return;
  const isHidden = target.classList.contains('hidden');
  closeIODropdowns();
  if (isHidden) target.classList.remove('hidden');
}

function closeIODropdowns() {
  ['mapIODropdown', 'dashIODropdown'].forEach(id => {
    document.getElementById(id)?.classList.add('hidden');
  });
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('#ioDropdownWrap') && !e.target.closest('#dashIODropdown') && !e.target.closest('[onclick*="toggleIODropdown"]')) {
    closeIODropdowns();
  }
});

function escapeXml(str) {
  return String(str || '').replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
}

async function exportAllToKMZ() {
  if (typeof JSZip === 'undefined') {
    showToast('Library JSZip belum termuat, pastikan koneksi internet aktif.', 'info');
    return;
  }

  const customers = getVisibleAssets(ASSETS.customers);
  const odps = getVisibleAssets(ASSETS.odps);
  const odcs = getVisibleAssets(ASSETS.odcs);
  const jbs = getVisibleAssets(ASSETS.jointboxes);
  const pops = getVisibleAssets(ASSETS.pops);
  const cables = getVisibleAssets(ASSETS.cables);

  const pointPlacemarks = [
    ...customers.map(c => ({ name: `${c.code} - ${c.name}`, desc: `Pelanggan | Paket: ${c.package} | ODP: ${c.odpCode}`, lat: c.lat, lng: c.lng })),
    ...odps.map(o => ({ name: `${o.code} - ${o.name}`, desc: `ODP | ${o.usedPorts}/${o.capacity} Port | OLT: ${o.oltName || '-'} (${o.ponPort || '-'})`, lat: o.lat, lng: o.lng })),
    ...odcs.map(o => ({ name: `${o.code} - ${o.name}`, desc: `ODC | ${o.usedCore}/${o.capacity} Core`, lat: o.lat, lng: o.lng })),
    ...jbs.map(j => ({ name: `${j.code} - ${j.name}`, desc: `Joint Box | ${j.closureType}`, lat: j.lat, lng: j.lng })),
    ...pops.map(p => ({ name: `${p.code} - ${p.name}`, desc: `POP | Uplink: ${p.uplinkCapacity}`, lat: p.lat, lng: p.lng })),
  ].map(p => `
    <Placemark>
      <name>${escapeXml(p.name)}</name>
      <description>${escapeXml(p.desc)}</description>
      <Point><coordinates>${p.lng},${p.lat},0</coordinates></Point>
    </Placemark>`).join('');

  const cableStyleMap = {
    feeder: 'ffeb6325',       // Biru (AABBGGRR)
    distribution: 'ff1673f9', // Oranye
    drop: 'ff15ccfa',         // Kuning
  };

  const cablePlacemarks = cables.map(c => {
    const coordStr = (c.coords || []).map(pt => `${pt[1]},${pt[0]},0`).join(' ');
    const kmlColor = cableStyleMap[c.cableType] || 'ff1673f9';
    return `
    <Placemark>
      <name>${escapeXml(`${c.code} - ${c.name}`)}</name>
      <description>${escapeXml(`Kabel ${c.cableType} | ${c.cores} Core | Est. ${c.estLengthM}m`)}</description>
      <Style><LineStyle><color>${kmlColor}</color><width>4</width></LineStyle></Style>
      <LineString><tessellate>1</tessellate><coordinates>${coordStr}</coordinates></LineString>
    </Placemark>`;
  }).join('');

  const kmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>BNM - Barada Network Maps</name>
    <Folder><name>Titik Aset &amp; Pelanggan</name>${pointPlacemarks}</Folder>
    <Folder><name>Jalur Kabel Fiber</name>${cablePlacemarks}</Folder>
  </Document>
</kml>`;

  const zip = new JSZip();
  zip.file('doc.kml', kmlContent);
  const blob = await zip.generateAsync({ type: 'blob' });

  const dateTag = new Date().toISOString().slice(0, 10);
  const fileName = `BNM_Network_${currentRole}_${dateTag}.kmz`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
    action: 'data.export_kmz',
    obj: fileName,
    summary: `Export KMZ (${customers.length} pelanggan, ${odps.length} ODP, ${cables.length} kabel)`
  });
  saveApprovalsAndAudit();
  renderAuditLogs();
  showToast(`Export KMZ berhasil (${fileName}) 🌍`, 'success');
}

function extractPlacemarksFromKml(kmlText) {
  const clean = String(kmlText || '').replace(/^\uFEFF/, '').trim();
  const parser = new DOMParser();

  // 1. Coba XML parser standar (termasuk namespace kml:Placemark)
  const xmlDoc = parser.parseFromString(clean, 'text/xml');
  const hasXmlErr = xmlDoc.getElementsByTagName('parsererror').length > 0;
  if (!hasXmlErr) {
    let pms = Array.from(xmlDoc.getElementsByTagNameNS('*', 'Placemark'));
    if (pms.length === 0) pms = Array.from(xmlDoc.getElementsByTagName('Placemark'));
    if (pms.length > 0) return pms;
  }

  // 2. Fallback: Regex ekstrak blok <Placemark>...</Placemark> lalu parse per blok
  const noCdata = clean.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  const regexBlocks = noCdata.match(/<(?:[\w-]+:)?Placemark\b[^>]*>[\s\S]*?<\/(?:[\w-]+:)?Placemark>/gi);
  if (regexBlocks && regexBlocks.length > 0) {
    return regexBlocks.map(block => {
      const doc = parser.parseFromString(block, 'text/html');
      return doc.body.firstElementChild || doc.body;
    });
  }

  // 3. Fallback terakhir: HTML parser seluruh dokumen
  const htmlDoc = parser.parseFromString(noCdata, 'text/html');
  let htmlPms = Array.from(htmlDoc.querySelectorAll('placemark'));
  if (htmlPms.length === 0) {
    htmlPms = Array.from(htmlDoc.getElementsByTagName('placemark'));
  }
  return htmlPms;
}

function getTagText(parent, tagName) {
  if (!parent) return '';
  const lower = tagName.toLowerCase();
  const byNs = parent.getElementsByTagNameNS ? parent.getElementsByTagNameNS('*', tagName) : [];
  if (byNs && byNs.length > 0) return (byNs[0].textContent || '').trim();
  const byTag = parent.getElementsByTagName(tagName);
  if (byTag && byTag.length > 0) return (byTag[0].textContent || '').trim();
  const byLower = parent.getElementsByTagName(lower);
  if (byLower && byLower.length > 0) return (byLower[0].textContent || '').trim();
  return '';
}

function getFirstElement(parent, tagName) {
  if (!parent) return null;
  const lower = tagName.toLowerCase();
  if (parent.getElementsByTagNameNS) {
    const byNs = parent.getElementsByTagNameNS('*', tagName);
    if (byNs && byNs.length > 0) return byNs[0];
  }
  const byTag = parent.getElementsByTagName(tagName);
  if (byTag && byTag.length > 0) return byTag[0];
  const byLower = parent.getElementsByTagName(lower);
  if (byLower && byLower.length > 0) return byLower[0];
  return null;
}

async function handleKmzKmlImport(file, ext) {
  try {
    let placemarks = [];
    let allKmlTexts = [];
    let zipRef = null;

    if (ext === 'kmz') {
      if (typeof JSZip === 'undefined') {
        showToast('Library JSZip belum termuat.', 'info');
        return;
      }
      const buf = await file.arrayBuffer();
      zipRef = await JSZip.loadAsync(buf);
      const kmlFiles = Object.values(zipRef.files).filter(f => !f.dir && f.name.toLowerCase().endsWith('.kml'));
      if (kmlFiles.length === 0) {
        showToast('File .kml tidak ditemukan di dalam arsip KMZ.', 'info');
        return;
      }
      for (const kf of kmlFiles) {
        const text = await kf.async('string');
        allKmlTexts.push(text);
        placemarks.push(...extractPlacemarksFromKml(text));
      }
    } else {
      const kmlText = await file.text();
      allKmlTexts.push(kmlText);
      placemarks = extractPlacemarksFromKml(kmlText);
    }

    // Jika KMZ berasal dari Google My Maps (berisi <NetworkLink><Link><href>...</href></Link></NetworkLink>)
    if (placemarks.length === 0 && allKmlTexts.length > 0) {
      const combined = allKmlTexts.join('\n').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
      const hrefMatch = combined.match(/<href[^>]*>([\s\S]*?)<\/href>/i);
      if (hrefMatch && hrefMatch[1]) {
        const hrefUrl = hrefMatch[1].trim().replace(/&amp;/g, '&');
        if (/^https?:\/\//i.test(hrefUrl)) {
          document.getElementById('importFileName').textContent = `${file.name} (Mengambil data NetworkLink Google My Maps...)`;
          showToast('Mendeteksi NetworkLink Google My Maps, mengambil data KML... 🌐', 'info');
          try {
            const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(hrefUrl)}`;
            const res = await fetch(proxyUrl);
            if (res.ok) {
              const remoteKml = await res.text();
              placemarks = extractPlacemarksFromKml(remoteKml);
            }
          } catch {}

          if (placemarks.length === 0) {
            document.getElementById('importFileName').textContent = file.name;
            showToast('KMZ ini adalah NetworkLink Google My Maps (privat). Di My Maps, export ulang tanpa centang "Keep data up to date with network link" (atau pilih Export KML/KMZ penuh).', 'info');
            return;
          }
        } else if (zipRef) {
          const linkedFile = Object.values(zipRef.files).find(f => f.name.toLowerCase().endsWith(hrefUrl.toLowerCase()));
          if (linkedFile) {
            const linkedText = await linkedFile.async('string');
            placemarks = extractPlacemarksFromKml(linkedText);
          }
        }
      }
    }

    document.getElementById('importFileName').textContent = file.name;

    if (placemarks.length === 0) {
      showToast('Tidak ada Placemark ditemukan (di Google My Maps, pastikan saat export tidak memakai opsi NetworkLink).', 'info');
      return;
    }

    const area = activeAreaScope !== 'ALL' ? activeAreaScope : (SERVICE_AREAS[0]?.name || 'Kebumen Kota');
    parsedImportRows = placemarks.map((pm, idx) => {
      const rawName = getTagText(pm, 'name') || `KMZ-ITEM-${idx + 1}`;
      const desc = getTagText(pm, 'description');
      const pointEl = getFirstElement(pm, 'Point');
      const lineEl = getFirstElement(pm, 'LineString');

      if (lineEl) {
        const rawCoords = getTagText(lineEl, 'coordinates').split(/\s+/);
        const pts = rawCoords.map(pair => {
          const [lng, lat] = pair.split(',').map(Number);
          return (!isNaN(lat) && !isNaN(lng)) ? [lat, lng] : null;
        }).filter(Boolean);

        const valid = pts.length >= 2;
        const code = `CBL-KMZ-${100 + idx}`;
        const estLengthM = valid && map ? computeRouteLengthMeters(pts) : 0;

        return {
          rowNum: idx + 1,
          valid,
          errors: valid ? [] : ['LineString minimal 2 titik koordinat'],
          asset: valid ? {
            id: `cbl-kmz-${Date.now()}-${idx}`,
            type: 'CABLE',
            code,
            name: rawName,
            area,
            cableType: 'distribution',
            cores: 12,
            estLengthM,
            status: 'active',
            description: desc || 'Imported from KMZ/KML',
            coords: pts
          } : null,
          preview: {
            code,
            name: rawName,
            pkg: `Kabel (${pts.length} titik)`,
            area,
            odpCode: '-',
            odpPort: `${estLengthM}m`,
            coords: pts[0] ? { lat: pts[0][0], lng: pts[0][1] } : null
          }
        };
      }

      if (pointEl) {
        const coordText = getTagText(pointEl, 'coordinates');
        const [lng, lat] = coordText.split(',').map(Number);
        const valid = !isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

        // Auto-deteksi tipe aset dari awalan nama, default CUSTOMER
        const upper = rawName.toUpperCase();
        let assetType = 'CUSTOMER';
        if (upper.includes('ODP')) assetType = 'ODP';
        else if (upper.includes('ODC')) assetType = 'ODC';
        else if (upper.includes('JB') || upper.includes('JOINT')) assetType = 'JOINT_BOX';
        else if (upper.includes('POP')) assetType = 'POP';

        const code = `${assetType === 'CUSTOMER' ? 'CUST' : assetType}-KMZ-${100 + idx}`;
        const baseObj = {
          id: `kmz-${Date.now()}-${idx}`,
          type: assetType,
          code,
          name: rawName,
          area,
          lat,
          lng,
          status: 'active',
          description: desc || 'Imported from KMZ/KML',
        };

        if (assetType === 'ODP') Object.assign(baseObj, { capacity: 8, usedPorts: 0, parentOdc: 'ODC-KMG-01' });
        if (assetType === 'ODC') Object.assign(baseObj, { capacity: 96, usedCore: 0, parentOlt: 'OLT-JKT-SEL-01' });
        if (assetType === 'JOINT_BOX') Object.assign(baseObj, { closureType: 'Inline 24 Core', spliceCount: 0 });
        if (assetType === 'POP') Object.assign(baseObj, { oltCount: 1, uplinkCapacity: '10 Gbps' });
        if (assetType === 'CUSTOMER') Object.assign(baseObj, { package: '50 Mbps Home', phone: '-', odpCode: 'ODP-KMG-002' });

        return {
          rowNum: idx + 1,
          valid,
          errors: valid ? [] : ['Koordinat Point KML tidak valid'],
          asset: valid ? baseObj : null,
          preview: {
            code,
            name: rawName,
            pkg: assetType,
            area,
            odpCode: assetType,
            odpPort: 'KMZ',
            coords: valid ? { lat, lng } : null
          }
        };
      }

      return {
        rowNum: idx + 1,
        valid: false,
        errors: ['Geometri bukan Point / LineString'],
        asset: null,
        preview: { code: '—', name: rawName, pkg: '-', area, odpCode: '-', odpPort: '-', coords: null }
      };
    });

    renderImportPreview();
  } catch (err) {
    showToast(`Gagal membaca KMZ/KML: ${err.message}`, 'info');
  }
}

// ==========================================
// 11. EDIT DATA LANGSUNG / CHANGE REQUEST
// ==========================================
function findAssetById(id) {
  const all = [
    ...ASSETS.customers,
    ...ASSETS.odps,
    ...ASSETS.odcs,
    ...ASSETS.jointboxes,
    ...ASSETS.pops,
    ...ASSETS.cables,
  ];
  return all.find(x => x.id === id);
}

function openEditModal(id) {
  const item = findAssetById(id);
  if (!item) return;

  if (currentRole === 'teknisi' && !canTeknisiEditAsset(item)) {
    showToast('Akses ditolak (403): Teknisi hanya dapat mengedit Pelanggan, ODP, ODC, dan Jalur Kabel DropCore 🔒', 'info');
    return;
  }

  document.getElementById('editAssetId').value = item.id;
  document.getElementById('editModalBadge').textContent = `${item.type} • ${item.code}`;
  document.getElementById('editModalTitle').textContent = 'Edit Data Aset';
  document.getElementById('editSubmitBtn').textContent = 'Simpan Perubahan ✅';

  document.getElementById('editAssetName').value = item.name || '';
  document.getElementById('editAssetStatus').value = item.status || 'active';
  document.getElementById('editAssetArea').value = item.area || (SERVICE_AREAS[0]?.name || 'Kebumen Kota');
  document.getElementById('editAssetDescription').value = item.description || '';
  document.getElementById('editAssetNotes').value = item.notes || '';

  const editOdpOltSection = document.getElementById('editOdpOltSection');
  if (item.type === 'ODP') {
    editOdpOltSection.classList.remove('hidden');
    document.getElementById('editOdpOltName').value = item.oltName || '';
    document.getElementById('editOdpOltBrand').value = item.oltBrand || '';
    document.getElementById('editOdpPonPort').value = item.ponPort || '';
  } else {
    editOdpOltSection.classList.add('hidden');
  }

  const coordsWrap = document.getElementById('editCoordsWrap');
  if (item.lat !== undefined && item.lng !== undefined) {
    coordsWrap.classList.remove('hidden');
    document.getElementById('editAssetLat').value = item.lat;
    document.getElementById('editAssetLng').value = item.lng;
  } else {
    coordsWrap.classList.add('hidden');
  }

  const extraWrap = document.getElementById('editExtraFieldWrap');
  const extraLabel = document.getElementById('editExtraLabel');
  const extraVal = document.getElementById('editExtraValue');

  const editCustomerOdpWrap = document.getElementById('editCustomerOdpWrap');
  const editCableSection = document.getElementById('editCableSection');
  if (item.type === 'CUSTOMER') {
    editCustomerOdpWrap.classList.remove('hidden');
    editCableSection.classList.add('hidden');
    document.getElementById('editCustomerOdpName').value = item.odpCode || '';
    document.getElementById('editCustomerPhone').value = item.phone || '';
    document.getElementById('editCustomerRxPower').value = item.rxPowerDbm !== undefined ? item.rxPowerDbm : '';
    extraWrap.classList.remove('hidden');
    extraLabel.textContent = 'Paket Bandwidth';
    extraVal.value = item.package || '';
  } else if (item.type === 'ODP' || item.type === 'ODC') {
    editCustomerOdpWrap.classList.add('hidden');
    editCableSection.classList.add('hidden');
    extraWrap.classList.remove('hidden');
    extraLabel.textContent = item.type === 'ODP' ? 'Kapasitas Port ODP' : 'Kapasitas Core ODC';
    extraVal.value = item.capacity || '';
  } else if (item.type === 'CABLE') {
    editCustomerOdpWrap.classList.add('hidden');
    extraWrap.classList.add('hidden');
    editCableSection.classList.remove('hidden');
    const cTypeEl = document.getElementById('editCableType');
    cTypeEl.value = item.cableType || 'distribution';
    Array.from(cTypeEl.options).forEach(opt => {
      const lockDrop = currentRole === 'teknisi' && opt.value !== 'drop';
      opt.disabled = lockDrop;
      opt.hidden = lockDrop;
    });
    document.getElementById('editCableCores').value = String(item.cores || 12);
  } else {
    editCustomerOdpWrap.classList.add('hidden');
    editCableSection.classList.add('hidden');
    extraWrap.classList.add('hidden');
  }

  document.getElementById('editModal').classList.remove('hidden');
  lucide.createIcons();
  scheduleSupabaseSync();
}

function closeEditModal() {
  document.getElementById('editModal').classList.add('hidden');
}

function handleEditSubmit(e) {
  e.preventDefault();
  const id = document.getElementById('editAssetId').value;
  const item = findAssetById(id);
  if (!item) return;

  if (currentRole === 'teknisi' && !canTeknisiEditAsset(item)) {
    showToast('Akses ditolak (403): Teknisi hanya dapat mengedit Pelanggan, ODP, ODC, dan Jalur Kabel DropCore 🔒', 'info');
    return;
  }

  const newName = document.getElementById('editAssetName').value.trim();
  const newStatus = document.getElementById('editAssetStatus').value;
  const newArea = document.getElementById('editAssetArea').value.trim();
  const newDescription = document.getElementById('editAssetDescription').value.trim();
  const newNotes = document.getElementById('editAssetNotes').value.trim();
  const newExtra = document.getElementById('editExtraValue').value.trim();

  const hasCoords = item.lat !== undefined && item.lng !== undefined;
  const newLat = hasCoords ? parseFloat(document.getElementById('editAssetLat').value) : null;
  const newLng = hasCoords ? parseFloat(document.getElementById('editAssetLng').value) : null;

  if (hasCoords && (isNaN(newLat) || isNaN(newLng) || newLat < -90 || newLat > 90 || newLng < -180 || newLng > 180)) {
    showToast('Koordinat Latitude/Longitude tidak valid!', 'info');
    return;
  }

  const oldSummary = `${item.name} [${item.status}]`;
  item.name = newName;
  item.status = newStatus;
  item.area = newArea;
  item.description = newDescription;
  item.notes = newNotes;

  if (item.type === 'ODP') {
    item.oltName = document.getElementById('editOdpOltName').value.trim();
    item.oltBrand = document.getElementById('editOdpOltBrand').value.trim();
    item.ponPort = document.getElementById('editOdpPonPort').value.trim();
  }

  if (hasCoords) {
    item.lat = newLat;
    item.lng = newLng;
  }
  if (item.type === 'CUSTOMER') {
    if (newExtra) item.package = newExtra;
    item.odpCode = document.getElementById('editCustomerOdpName').value.trim();
    item.phone = document.getElementById('editCustomerPhone').value.trim();
    const rxParsed = parseFloat(document.getElementById('editCustomerRxPower').value);
    if (!isNaN(rxParsed)) item.rxPowerDbm = rxParsed;
  } else if ((item.type === 'ODP' || item.type === 'ODC') && newExtra) {
    const parsedCap = parseInt(newExtra, 10);
    if (!isNaN(parsedCap) && parsedCap > 0) item.capacity = parsedCap;
  } else if (item.type === 'CABLE') {
    item.cableType = document.getElementById('editCableType').value;
    item.cores = parseInt(document.getElementById('editCableCores').value, 10) || 12;
  }

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: 'raka.supervisor',
    action: `${item.type.toLowerCase()}.update`,
    obj: item.code,
    summary: `Edit data: ${oldSummary} → ${item.name} [${item.status}]`
  });

  renderMapAssets();
  renderAssetTable();
  renderAuditLogs();
  openDetailPanel(item);
  closeEditModal();
  showToast(`Data ${item.code} berhasil diperbarui! ✅`, 'success');
}

// ==========================================
// 12. MANAJEMEN USER & TAMBAH USER BARU
// ==========================================
const DEFAULT_USERS = [
  {
    id: 'usr-owner',
    fullName: 'Owner',
    username: 'owner',
    password: 'owner123',
    role: 'Owner',
    areas: ['ALL'],
    template: 'Full Owner',
    permissions: ['owner.full', 'user.manage', 'olt.manage', 'area.manage', 'map.full', 'audit.view'],
    active: true
  },
  {
    id: 'usr-1',
    fullName: 'Barada',
    username: 'barada',
    password: 'barada',
    role: 'Supervisor',
    areas: ['ALL'],
    template: 'Full Supervisor',
    permissions: ['map.full', 'olt.manage', 'area.manage', 'user.manage', 'audit.view'],
    active: true
  },
  {
    id: 'usr-2',
    fullName: 'Teknisi Lapangan',
    username: 'teknisi',
    password: 'teknisi123',
    role: 'Teknisi',
    areas: ['ALL'],
    template: 'Field Technician',
    permissions: ['customer.add_edit', 'odp_odc.edit', 'dropcore.edit'],
    active: true
  }
];

function ensureDefaultOwnerExists(list) {
  const arr = Array.isArray(list) ? [...list] : [];
  if (!arr.some(u => String(u.role || '').toLowerCase() === 'owner')) {
    arr.unshift({ ...DEFAULT_USERS[0] });
  }
  return arr;
}

let USERS = (() => {
  try {
    const saved = localStorage.getItem('bnm_users');
    const parsed = saved ? JSON.parse(saved) : null;
    return ensureDefaultOwnerExists(Array.isArray(parsed) && parsed.length ? parsed : DEFAULT_USERS);
  } catch {
    return ensureDefaultOwnerExists(DEFAULT_USERS);
  }
})();

function saveUsersList() {
  try {
    localStorage.setItem('bnm_users', JSON.stringify(USERS));
  } catch {}
  flushSupabaseSync(false);
}

function getCurrentActorName() {
  return (currentUser && currentUser.username) || document.getElementById('userNameLabel')?.textContent?.toLowerCase() || currentRole || 'owner';
}

function renderUsers() {
  const tbody = document.getElementById('userTableBody');
  const badge = document.getElementById('userCountBadge');
  if (!tbody) return;

  if (badge) badge.textContent = `${USERS.length} User`;
  tbody.innerHTML = USERS.map(u => {
    const roleLower = String(u.role || '').toLowerCase();
    const isOwnerAccount = roleLower === 'owner';
    const roleBadgeClass = isOwnerAccount
      ? 'bg-amber-100 text-amber-800 border border-amber-300'
      : (roleLower === 'supervisor' ? 'bg-sky-100 text-cobalt border border-sky-200' : 'bg-pink-50 text-[#E96CA8] border border-pink-200');
    const canModifyTarget = currentRole === 'owner' || (currentRole === 'supervisor' && !isOwnerAccount);
    const canDeleteTarget = canModifyTarget && !(currentUser && currentUser.id === u.id);
    return `
      <tr class="hover:bg-slate-50/80">
        <td class="p-4">
          <div class="font-bold text-ink">${escapeHtml(u.fullName)}</div>
          <div class="font-mono text-[11px] text-slate-500">@${escapeHtml(u.username)}</div>
        </td>
        <td class="p-4">
          <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${roleBadgeClass}">${escapeHtml(u.role)}</span>
        </td>
        <td class="p-4 font-mono text-[11px] text-slate-600">${escapeHtml((u.areas || ['ALL']).join(', '))}</td>
        <td class="p-4">
          <div class="font-bold text-ink">${escapeHtml(u.template || u.role)}</div>
          <div class="text-[10px] font-mono text-slate-400">${escapeHtml((u.permissions || []).slice(0, 3).join(', '))}${(u.permissions || []).length > 3 ? '...' : ''}</div>
        </td>
        <td class="p-4">
          <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold ${u.active ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500 border border-slate-200'}">
            ${u.active ? 'Aktif' : 'Nonaktif'}
          </span>
        </td>
        <td class="p-4 text-right whitespace-nowrap">
          ${canModifyTarget ? `
            <div class="inline-flex items-center gap-1.5">
              <button onclick="openEditUserModal('${escapeHtml(u.id)}')" title="Edit User" class="px-2.5 py-1 rounded-xl border border-slate-200 bg-butter hover:bg-yellow-300 text-[11px] font-bold">✏️</button>
              <button onclick="toggleUserStatus('${escapeHtml(u.id)}')" class="px-3 py-1 rounded-xl border border-slate-200 hover:bg-slate-100 text-[11px] font-bold">
                ${u.active ? 'Nonaktifkan' : 'Aktifkan'}
              </button>
              ${canDeleteTarget ? `<button onclick="deleteUserAccount('${escapeHtml(u.id)}')" title="Hapus User" class="px-2.5 py-1 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-600 text-[11px] font-bold">🗑️</button>` : ''}
            </div>
          ` : `<span class="text-[10px] font-mono text-slate-400">Protected</span>`}
        </td>
      </tr>
    `;
  }).join('');
}

function toggleUserStatus(userId) {
  if (!isAdminRole()) {
    showToast('Akses ditolak (403): Hanya Owner/Supervisor yang dapat mengubah status akun 🔒', 'info');
    return;
  }
  const u = USERS.find(x => x.id === userId);
  if (!u) return;
  if (String(u.role || '').toLowerCase() === 'owner' && currentRole !== 'owner') {
    showToast('Akses ditolak (403): Supervisor tidak dapat menonaktifkan akun Owner 🔒', 'info');
    return;
  }
  if (currentUser && currentUser.id === u.id) {
    showToast('Tidak dapat menonaktifkan akun yang sedang aktif login!', 'info');
    return;
  }
  u.active = !u.active;

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: getCurrentActorName(),
    action: u.active ? 'user.activate' : 'user.deactivate',
    obj: u.username,
    summary: `Status akun ${u.fullName} diubah menjadi ${u.active ? 'Aktif' : 'Nonaktif'}`
  });

  saveApprovalsAndAudit();
  saveUsersList();
  renderUsers();
  renderAuditLogs();
  renderDashboard();
  showToast(`Akun ${u.fullName} sekarang ${u.active ? 'Aktif ✅' : 'Nonaktif 🔒'}`, 'info');
}

function deleteUserAccount(userId) {
  if (!isAdminRole()) {
    showToast('Akses ditolak (403): Hanya Owner/Supervisor yang dapat menghapus akun 🔒', 'info');
    return;
  }
  const u = USERS.find(x => x.id === userId);
  if (!u) return;
  if (String(u.role || '').toLowerCase() === 'owner' && currentRole !== 'owner') {
    showToast('Akses ditolak (403): Supervisor tidak dapat menghapus akun Owner 🔒', 'info');
    return;
  }
  if (currentUser && currentUser.id === u.id) {
    showToast('Tidak dapat menghapus akun yang sedang aktif login!', 'info');
    return;
  }
  if (!confirm(`Hapus akun "${u.fullName}" (@${u.username})?`)) return;

  USERS = USERS.filter(x => x.id !== userId);
  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: getCurrentActorName(),
    action: 'user.delete',
    obj: u.username,
    summary: `Hapus user ${u.fullName} (${u.role})`
  });

  saveApprovalsAndAudit();
  saveUsersList();
  renderUsers();
  renderAuditLogs();
  renderAreaScopeCards();
  renderDashboard();
  showToast(`User ${u.fullName} (@${u.username}) berhasil dihapus.`, 'info');
}

function renderUserAreaCheckboxes(selectedAreas = ['ALL']) {
  const wrap = document.getElementById('userAreaCheckboxes');
  if (!wrap) return;
  const selSet = new Set(selectedAreas || ['ALL']);
  const areaNames = ['ALL', ...SERVICE_AREAS.map(a => a.name)];
  wrap.innerHTML = areaNames.map(name => `
    <label class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold cursor-pointer">
      <input type="checkbox" name="userArea" value="${escapeHtml(name)}" ${selSet.has(name) ? 'checked' : ''} class="accent-cobalt" />
      ${name === 'ALL' ? 'Semua Wilayah (ALL)' : escapeHtml(name)}
    </label>
  `).join('');
}

function openAddUserModal() {
  if (!isAdminRole()) {
    showToast('Akses ditolak (403): Teknisi tidak memiliki izin user.manage 🔒', 'info');
    return;
  }
  document.getElementById('editUserId').value = '';
  const titleEl = document.getElementById('userModalTitle');
  const btnEl = document.getElementById('userModalSubmitBtn');
  if (titleEl) titleEl.textContent = 'Tambah User Baru';
  if (btnEl) btnEl.textContent = 'Simpan & Aktifkan User 🚀';

  const roleSel = document.getElementById('newUserRole');
  if (roleSel) {
    const ownerOpt = Array.from(roleSel.options).find(o => o.value === 'Owner');
    if (ownerOpt) {
      ownerOpt.disabled = currentRole !== 'owner';
      ownerOpt.hidden = currentRole !== 'owner';
    }
    roleSel.value = 'Teknisi';
  }
  document.getElementById('newUserFullName').value = '';
  document.getElementById('newUserUsername').value = '';
  document.getElementById('newUserPassword').value = '';
  document.getElementById('newUserPassword').required = true;
  document.getElementById('newUserPassword').placeholder = 'Masukkan password...';
  renderUserAreaCheckboxes(['ALL']);
  document.getElementById('addUserModal').classList.remove('hidden');
  lucide.createIcons();
}

function openEditUserModal(userId) {
  if (!isAdminRole()) {
    showToast('Akses ditolak (403): Hanya Owner/Supervisor yang dapat mengedit user 🔒', 'info');
    return;
  }
  const u = USERS.find(x => x.id === userId);
  if (!u) return;
  if (String(u.role || '').toLowerCase() === 'owner' && currentRole !== 'owner') {
    showToast('Akses ditolak (403): Supervisor tidak dapat mengedit akun Owner 🔒', 'info');
    return;
  }

  document.getElementById('editUserId').value = u.id;
  const titleEl = document.getElementById('userModalTitle');
  const btnEl = document.getElementById('userModalSubmitBtn');
  if (titleEl) titleEl.textContent = `Edit User: ${u.fullName}`;
  if (btnEl) btnEl.textContent = 'Simpan Perubahan User ✅';

  const roleSel = document.getElementById('newUserRole');
  if (roleSel) {
    const ownerOpt = Array.from(roleSel.options).find(o => o.value === 'Owner');
    if (ownerOpt) {
      ownerOpt.disabled = currentRole !== 'owner';
      ownerOpt.hidden = currentRole !== 'owner';
    }
    roleSel.value = u.role || 'Teknisi';
  }
  document.getElementById('newUserFullName').value = u.fullName || '';
  document.getElementById('newUserUsername').value = u.username || '';
  document.getElementById('newUserPassword').value = '';
  document.getElementById('newUserPassword').required = false;
  document.getElementById('newUserPassword').placeholder = 'Kosongkan jika tidak ubah password';
  document.getElementById('newUserTemplate').value = u.template || 'Field Technician';
  renderUserAreaCheckboxes(u.areas && u.areas.length ? u.areas : ['ALL']);
  const permSet = new Set(u.permissions || []);
  document.querySelectorAll('input[name="userPerm"]').forEach(cb => {
    cb.checked = permSet.has(cb.value);
  });

  document.getElementById('addUserModal').classList.remove('hidden');
  lucide.createIcons();
}

function closeAddUserModal() {
  document.getElementById('addUserModal').classList.add('hidden');
}

function handleAddUserSubmit(e) {
  e.preventDefault();
  if (!isAdminRole()) {
    showToast('Akses ditolak (403): Hanya Owner/Supervisor yang dapat mengelola user 🔒', 'info');
    return;
  }
  const editId = document.getElementById('editUserId')?.value || '';
  const fullName = document.getElementById('newUserFullName').value.trim();
  const username = document.getElementById('newUserUsername').value.trim().toLowerCase();
  const password = document.getElementById('newUserPassword').value;
  const role = document.getElementById('newUserRole').value;
  const template = document.getElementById('newUserTemplate').value;

  if (String(role).toLowerCase() === 'owner' && currentRole !== 'owner') {
    showToast('Akses ditolak (403): Supervisor tidak dapat membuat atau mengubah role ke Owner 🔒', 'info');
    return;
  }

  const areas = Array.from(document.querySelectorAll('input[name="userArea"]:checked')).map(cb => cb.value);
  const permissions = Array.from(document.querySelectorAll('input[name="userPerm"]:checked')).map(cb => cb.value);
  const finalAreas = areas.length ? areas : ['ALL'];
  const finalPerms = permissions.length ? permissions : ['map.view'];

  if (editId) {
    const existing = USERS.find(u => u.id === editId);
    if (!existing) return;
    if (String(existing.role || '').toLowerCase() === 'owner' && currentRole !== 'owner') {
      showToast('Akses ditolak (403): Supervisor tidak dapat mengubah akun Owner 🔒', 'info');
      return;
    }
    if (USERS.some(u => u.id !== editId && u.username === username)) {
      showToast(`Username @${username} sudah digunakan user lain!`, 'info');
      return;
    }
    existing.fullName = fullName;
    existing.username = username;
    if (password) existing.password = password;
    existing.role = role;
    existing.areas = finalAreas;
    existing.template = template;
    existing.permissions = finalPerms;

    AUDIT_LOGS.unshift({
      ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
      actor: getCurrentActorName(),
      action: 'user.update',
      obj: username,
      summary: `Edit user ${fullName} (${role}) • Area: ${finalAreas.join(', ')}`
    });
    if (currentUser && currentUser.id === existing.id) {
      applyLoggedInUser(existing, false);
    }
    saveApprovalsAndAudit();
    saveUsersList();
    renderUsers();
    renderAuditLogs();
    renderAreaScopeCards();
    renderDashboard();
    closeAddUserModal();
    showToast(`Data user ${fullName} (@${username}) diperbarui! ✅`, 'success');
    return;
  }

  if (USERS.some(u => u.username === username)) {
    showToast(`Username @${username} sudah terdaftar!`, 'info');
    return;
  }
  if (!password) {
    showToast('Password wajib diisi untuk user baru!', 'info');
    return;
  }

  USERS.push({
    id: `usr-${Date.now()}`,
    fullName,
    username,
    password,
    role,
    areas: finalAreas,
    template,
    permissions: finalPerms,
    active: true
  });

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: getCurrentActorName(),
    action: 'user.create',
    obj: username,
    summary: `Tambah user ${fullName} (${role}) • Area: ${finalAreas.join(', ')}`
  });

  saveApprovalsAndAudit();
  saveUsersList();
  renderUsers();
  renderAuditLogs();
  renderAreaScopeCards();
  renderDashboard();
  closeAddUserModal();
  showToast(`User ${fullName} (@${username}) berhasil ditambahkan! 🎉`, 'success');
}

// ==========================================
// 13. SCOPE WILAYAH (SERVICE AREAS)
// ==========================================
function syncScopeDropdown() {
  const sel = document.getElementById('mapScopeSelect');
  if (!sel) return;

  const allowedAreas = getAllowedAreasForCurrentUser();
  if (allowedAreas && allowedAreas.length > 0) {
    if (!allowedAreas.includes(activeAreaScope)) activeAreaScope = allowedAreas[0];
    sel.innerHTML = allowedAreas.map(name => `<option value="${escapeHtml(name)}">📍 Scope: ${escapeHtml(name)}</option>`).join('');
    sel.value = activeAreaScope;
    return;
  }

  sel.innerHTML = `<option value="ALL">🌐 Semua Wilayah</option>` +
    SERVICE_AREAS.map(a => `<option value="${escapeHtml(a.name)}">📍 Scope: ${escapeHtml(a.name)}</option>`).join('');
  if (activeAreaScope !== 'ALL' && !SERVICE_AREAS.some(a => a.name === activeAreaScope)) {
    activeAreaScope = 'ALL';
  }
  sel.value = activeAreaScope;
}

function selectAreaScope(areaName) {
  const allowedAreas = getAllowedAreasForCurrentUser();
  if (allowedAreas && !allowedAreas.includes(areaName)) {
    showToast('Akses ditolak: Wilayah di luar area tugas teknisi 🔒', 'info');
    return;
  }

  activeAreaScope = areaName;
  const sel = document.getElementById('mapScopeSelect');
  if (sel) sel.value = areaName;

  renderMapAssets();

  if (areaName === 'ALL') {
    const pts = [
      ...ASSETS.odps.map(a => [a.lat, a.lng]),
      ...ASSETS.odcs.map(a => [a.lat, a.lng]),
      ...ASSETS.customers.map(a => [a.lat, a.lng]),
    ].filter(p => p[0] && p[1]);
    if (pts.length > 0 && map) {
      map.fitBounds(pts, { padding: [40, 40], maxZoom: 17 });
    }
    showToast('Menampilkan seluruh Scope Wilayah 🌐', 'info');
  } else {
    const areaObj = SERVICE_AREAS.find(a => a.name === areaName);
    if (areaObj && areaObj.polygon && map) {
      map.fitBounds(areaObj.polygon, { padding: [30, 30], maxZoom: 17 });
    }
    showToast(`Filter Scope Wilayah: ${areaName} 📍`, 'info');
  }
}

function openAreaOnMap(areaName) {
  switchTab('map');
  setTimeout(() => selectAreaScope(areaName), 150);
}

function renderAreaScopeCards() {
  const grid = document.getElementById('areaScopeGrid');
  if (!grid) return;

  const allowedAreas = getAllowedAreasForCurrentUser();
  const areasToShow = allowedAreas
    ? SERVICE_AREAS.filter(a => allowedAreas.includes(a.name))
    : SERVICE_AREAS;

  if (areasToShow.length === 0) {
    grid.innerHTML = `<div class="col-span-full p-8 rounded-3xl bg-white border border-slate-200 text-center text-xs text-slate-500">Belum ada scope wilayah terdaftar. Klik <b>+ Tambah Wilayah</b> untuk membuat scope baru.</div>`;
    return;
  }

  grid.innerHTML = areasToShow.map(area => {
    const custCount = ASSETS.customers.filter(c => c.area === area.name).length;
    const odpList = ASSETS.odps.filter(o => o.area === area.name);
    const odpFull = odpList.filter(o => o.usedPorts >= o.capacity).length;
    const odcCount = ASSETS.odcs.filter(o => o.area === area.name).length;
    const jbCount = ASSETS.jointboxes.filter(j => j.area === area.name).length;
    const popCount = ASSETS.pops.filter(p => p.area === area.name).length;
    const cableLen = ASSETS.cables.filter(c => c.area === area.name).reduce((s, c) => s + (c.estLengthM || 0), 0);
    const assignedUsers = USERS.filter(u => u.active && u.areas.includes(area.name));

    return `
      <div class="p-5 rounded-3xl bg-white border border-slate-200 shadow-pop flex flex-col justify-between gap-4">
        <div class="space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div>
              <span class="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border border-slate-200 mb-1" style="background:${area.color}20; color:${area.color};">${area.code}</span>
              <h3 class="font-display font-bold text-xl">Wilayah ${area.name}</h3>
            </div>
            <span class="w-4 h-4 rounded-full border border-slate-200 shrink-0 mt-1" style="background:${area.color};"></span>
          </div>

          <p class="text-xs text-slate-500 font-medium">${area.description}</p>

          <!-- Asset Counts Grid -->
          <div class="grid grid-cols-3 gap-2 text-center">
            <div class="p-2.5 rounded-2xl bg-limepop/30 border border-slate-200">
              <div class="font-display font-bold text-lg">${custCount}</div>
              <div class="text-[10px] font-bold text-slate-600">Pelanggan</div>
            </div>
            <div class="p-2.5 rounded-2xl bg-sky-50 border border-sky-200">
              <div class="font-display font-bold text-lg text-cobalt">${odpList.length}</div>
              <div class="text-[10px] font-bold text-slate-600">ODP ${odpFull > 0 ? `(${odpFull} Full)` : ''}</div>
            </div>
            <div class="p-2.5 rounded-2xl bg-purple-50 border border-purple-200">
              <div class="font-display font-bold text-lg text-lilac">${odcCount}</div>
              <div class="text-[10px] font-bold text-slate-600">ODC</div>
            </div>
            <div class="p-2 rounded-xl bg-cyan-50 border border-cyan-200">
              <div class="font-mono font-bold text-sm text-cyan-700">${jbCount}</div>
              <div class="text-[10px] font-semibold text-slate-500">Joint Box</div>
            </div>
            <div class="p-2 rounded-xl bg-pink-50 border border-pink-200">
              <div class="font-mono font-bold text-sm text-pink-600">${popCount}</div>
              <div class="text-[10px] font-semibold text-slate-500">POP</div>
            </div>
            <div class="p-2 rounded-xl bg-orange-50 border border-orange-200">
              <div class="font-mono font-bold text-sm text-coral">${cableLen}m</div>
              <div class="text-[10px] font-semibold text-slate-500">Kabel</div>
            </div>
          </div>

          <!-- Assigned Users -->
          <div class="pt-1">
            <div class="text-[10px] font-mono font-bold uppercase text-slate-400 mb-1.5">Tim / Teknisi Bertugas (${assignedUsers.length})</div>
            <div class="flex flex-wrap gap-1.5">
              ${assignedUsers.length > 0
                ? assignedUsers.map(u => `<span class="px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-bold">${u.fullName} <span class="text-slate-400 font-normal">(${u.role})</span></span>`).join('')
                : `<span class="text-xs text-slate-400 italic">Belum ada teknisi ditugaskan</span>`
              }
            </div>
          </div>
        </div>

        <div class="flex gap-2">
          <button onclick="openAreaOnMap('${area.name}')" class="flex-1 py-2.5 px-3 rounded-2xl bg-limepop hover:bg-[#2563EB] text-ink font-display font-bold text-xs border border-slate-200 shadow-pop-sm flex items-center justify-center gap-1.5 transition-all">
            <i data-lucide="map" class="w-4 h-4"></i> Buka Peta
          </button>
          ${isAdminRole() ? `
            <button onclick="startEditAreaPolygon('${area.id}')" class="py-2.5 px-3 rounded-2xl bg-butter hover:bg-yellow-300 text-ink font-display font-bold text-xs border border-slate-200 shadow-pop-sm flex items-center justify-center gap-1 transition-all" title="Gambar ulang poligon batas wilayah di peta">
              <i data-lucide="pentagon" class="w-4 h-4"></i> Gambar Poligon
            </button>
            <button onclick="deleteServiceArea('${area.id}')" class="py-2.5 px-3 rounded-2xl bg-red-50 hover:bg-red-100 text-coral font-display font-bold text-xs border border-red-200 shadow-pop-sm flex items-center justify-center gap-1 transition-all" title="Hapus scope wilayah ini">
              <i data-lucide="trash-2" class="w-4 h-4"></i> Hapus
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');

  lucide.createIcons();
  scheduleSupabaseSync();
}

function deleteServiceArea(areaId) {
  if (currentRole === 'teknisi') {
    showToast('Akses ditolak (403): Teknisi tidak memiliki izin area.manage 🔒', 'info');
    return;
  }
  const area = SERVICE_AREAS.find(a => a.id === areaId);
  if (!area) return;

  const relatedCount =
    ASSETS.customers.filter(c => c.area === area.name).length +
    ASSETS.odps.filter(o => o.area === area.name).length +
    ASSETS.odcs.filter(o => o.area === area.name).length +
    ASSETS.jointboxes.filter(j => j.area === area.name).length +
    ASSETS.pops.filter(p => p.area === area.name).length +
    ASSETS.cables.filter(c => c.area === area.name).length;

  const warnText = relatedCount > 0
    ? `\n\nCatatan: Ada ${relatedCount} aset yang tercatat di wilayah ini (aset tidak ikut terhapus, hanya scope wilayahnya).`
    : '';
  if (!confirm(`Hapus Scope Wilayah "${area.name}" (${area.code})?${warnText}`)) return;

  SERVICE_AREAS = SERVICE_AREAS.filter(a => a.id !== areaId);
  if (activeAreaScope === area.name) activeAreaScope = 'ALL';

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
    action: 'area.delete',
    obj: area.code,
    summary: `Hapus Scope Wilayah ${area.name} (${area.code})`
  });

  saveApprovalsAndAudit();
  syncScopeDropdown();
  renderMapAssets();
  renderAreaScopeCards();
  renderAuditLogs();
  showToast(`Scope Wilayah ${area.name} berhasil dihapus 🗑️`, 'info');
}

function openAddAreaModal() {
  if (currentRole === 'teknisi') {
    showToast('Akses ditolak (403): Teknisi tidak memiliki izin area.manage 🔒', 'info');
    return;
  }
  document.getElementById('newAreaCode').value = '';
  document.getElementById('newAreaName').value = '';
  document.getElementById('newAreaDesc').value = '';
  document.getElementById('addAreaModal').classList.remove('hidden');
  lucide.createIcons();
  scheduleSupabaseSync();
}

function closeAddAreaModal() {
  document.getElementById('addAreaModal').classList.add('hidden');
}

function handleAddAreaSubmit(e) {
  e.preventDefault();
  const code = document.getElementById('newAreaCode').value.trim().toUpperCase();
  const name = document.getElementById('newAreaName').value.trim();
  const description = document.getElementById('newAreaDesc').value.trim();

  if (SERVICE_AREAS.some(a => a.name.toLowerCase() === name.toLowerCase())) {
    showToast(`Wilayah ${name} sudah ada!`, 'info');
    return;
  }

  const colors = ['#0EA5E9', '#10B981', '#F59E0B', '#EC4899'];
  const color = colors[SERVICE_AREAS.length % colors.length];
  const center = map.getCenter();

  SERVICE_AREAS.push({
    id: `area-${Date.now()}`,
    code,
    name,
    color,
    description: description || `Wilayah operasional ${name}`,
    polygon: [
      [center.lat + 0.004, center.lng - 0.004],
      [center.lat + 0.004, center.lng + 0.004],
      [center.lat - 0.004, center.lng + 0.004],
      [center.lat - 0.004, center.lng - 0.004],
    ]
  });

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: 'raka.supervisor',
    action: 'area.create',
    obj: code,
    summary: `Tambah Scope Wilayah ${name} (${code})`
  });

  syncScopeDropdown();
  renderMapAssets();
  renderAreaScopeCards();
  renderAuditLogs();
  saveApprovalsAndAudit();
  flushSupabaseSync(false);
  closeAddAreaModal();
  showToast(`Scope Wilayah ${name} berhasil ditambahkan! 🗺️`, 'success');
}

// ==========================================
// 14. GAMBAR POLIGON BATAS WILAYAH DI PETA
// ==========================================
function startEditAreaPolygon(areaId) {
  if (currentRole === 'teknisi') {
    showToast('Akses ditolak (403): Hanya Supervisor yang dapat menggambar batas wilayah 🔒', 'info');
    return;
  }

  const area = SERVICE_AREAS.find(a => a.id === areaId);
  if (!area) return;

  editingAreaId = areaId;
  isDrawingPolygon = true;
  drawnPolygonPoints = [];

  switchTab('map');
  if (!activeLayers.areas) {
    toggleLayer('areas');
  }

  document.getElementById('map').classList.add('map-pick-mode');
  document.getElementById('editAreaBanner').classList.remove('hidden');
  document.getElementById('editAreaBannerText').innerHTML = `<i data-lucide="pentagon" class="w-4 h-4 text-ink"></i> Gambar Poligon <b>${area.name}</b>: Klik titik di peta (0 titik)`;
  lucide.createIcons();

  setTimeout(() => {
    map.fitBounds(area.polygon, { padding: [50, 50], maxZoom: 16 });
    areaEditorLayer.clearLayers();
  }, 150);
}

function renderDrawingPolygon() {
  areaEditorLayer.clearLayers();
  const area = SERVICE_AREAS.find(a => a.id === editingAreaId);
  const color = area ? area.color : '#2563EB';

  document.getElementById('editAreaBannerText').innerHTML = `<i data-lucide="pentagon" class="w-4 h-4 text-ink"></i> Gambar Poligon <b>${area ? area.name : ''}</b>: ${drawnPolygonPoints.length} titik (min. 3)`;
  lucide.createIcons();

  let liveLine = null;
  let livePoly = null;

  if (drawnPolygonPoints.length >= 2) {
    liveLine = L.polyline(drawnPolygonPoints, {
      color,
      weight: 3,
      dashArray: '6, 5',
    }).addTo(areaEditorLayer);
  }

  if (drawnPolygonPoints.length >= 3) {
    livePoly = L.polygon(drawnPolygonPoints, {
      color,
      weight: 3,
      fillColor: color,
      fillOpacity: 0.22,
    }).addTo(areaEditorLayer);
  }

  drawnPolygonPoints.forEach((pt, idx) => {
    const isFirst = idx === 0 && drawnPolygonPoints.length >= 3;
    const dotIcon = L.divIcon({
      className: '',
      html: `<div style="width:22px;height:22px;border-radius:9999px;background:${isFirst ? '#FF6B4A' : '#C4FF4D'};color:${isFirst ? '#FFF' : '#0F172A'};border:2px solid #0F172A;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:2px 2px 0 #0F172A;cursor:move;" title="Geser titik #${idx + 1}">${idx + 1}</div>`,
      iconSize: [22, 22],
      iconAnchor: [11, 11]
    });
    const m = L.marker(pt, { icon: dotIcon, draggable: true, zIndexOffset: 950 }).addTo(areaEditorLayer);

    m.on('drag', (ev) => {
      const pos = ev.target.getLatLng();
      drawnPolygonPoints[idx] = [parseFloat(pos.lat.toFixed(6)), parseFloat(pos.lng.toFixed(6))];
      if (liveLine) liveLine.setLatLngs(drawnPolygonPoints);
      if (livePoly) livePoly.setLatLngs(drawnPolygonPoints);
    });

    m.on('dragend', () => {
      renderDrawingPolygon();
    });

    if (isFirst) {
      m.bindTooltip('Klik titik #1 untuk menutup & simpan (atau geser untuk atur posisi)');
      m.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        saveDrawnPolygon();
      });
    }
  });
}

function undoDrawPolygonPoint() {
  if (drawnPolygonPoints.length === 0) return;
  drawnPolygonPoints.pop();
  renderDrawingPolygon();
}

function saveDrawnPolygon() {
  if (drawnPolygonPoints.length < 3) {
    showToast('Minimal klik 3 titik di peta untuk membentuk poligon!', 'info');
    return;
  }

  const area = SERVICE_AREAS.find(a => a.id === editingAreaId);
  if (area) {
    area.polygon = drawnPolygonPoints.map(pt => [...pt]);
    AUDIT_LOGS.unshift({
      ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
      actor: 'raka.supervisor',
      action: 'area.draw_polygon',
      obj: area.code,
      summary: `Gambar poligon baru Wilayah ${area.name} (${area.polygon.length} titik)`
    });
    renderAuditLogs();
    renderAreaScopeCards();
    showToast(`Poligon Wilayah ${area.name} berhasil disimpan! ✅`, 'success');
  }

  cleanupPolygonDrawMode();
  renderMapAssets();
}

function cancelDrawPolygon() {
  cleanupPolygonDrawMode();
  renderMapAssets();
  showToast('Gambar poligon dibatalkan.', 'info');
}

function cleanupPolygonDrawMode() {
  isDrawingPolygon = false;
  editingAreaId = null;
  drawnPolygonPoints = [];
  areaEditorLayer.clearLayers();
  document.getElementById('map').classList.remove('map-pick-mode');
  document.getElementById('editAreaBanner').classList.add('hidden');
}

function openEditAreaInfoModal(areaId) {
  if (currentRole === 'teknisi') {
    showToast('Akses ditolak (403): Hanya Supervisor yang dapat mengubah scope wilayah 🔒', 'info');
    return;
  }
  const area = SERVICE_AREAS.find(a => a.id === areaId);
  if (!area) return;

  map.closePopup();
  document.getElementById('editAreaInfoId').value = area.id;
  document.getElementById('editAreaInfoCode').value = area.code;
  document.getElementById('editAreaInfoName').value = area.name;
  document.getElementById('editAreaInfoColor').value = area.color || '#2563EB';
  document.getElementById('editAreaInfoDesc').value = area.description || '';
  document.getElementById('editAreaInfoModal').classList.remove('hidden');
  lucide.createIcons();
  scheduleSupabaseSync();
}

function closeEditAreaInfoModal() {
  document.getElementById('editAreaInfoModal').classList.add('hidden');
}

function handleEditAreaInfoSubmit(e) {
  e.preventDefault();
  const id = document.getElementById('editAreaInfoId').value;
  const area = SERVICE_AREAS.find(a => a.id === id);
  if (!area) return;

  const oldName = area.name;
  const newCode = document.getElementById('editAreaInfoCode').value.trim().toUpperCase();
  const newName = document.getElementById('editAreaInfoName').value.trim();
  const newColor = document.getElementById('editAreaInfoColor').value;
  const newDesc = document.getElementById('editAreaInfoDesc').value.trim();

  area.code = newCode;
  area.name = newName;
  area.color = newColor;
  area.description = newDesc;

  // Propagate rename ke aset & user jika nama wilayah berubah
  if (oldName !== newName) {
    [...ASSETS.customers, ...ASSETS.odps, ...ASSETS.odcs, ...ASSETS.jointboxes, ...ASSETS.pops, ...ASSETS.cables].forEach(item => {
      if (item.area === oldName) item.area = newName;
    });
    USERS.forEach(u => {
      u.areas = u.areas.map(a => (a === oldName ? newName : a));
    });
    if (activeAreaScope === oldName) activeAreaScope = newName;
  }

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: 'raka.supervisor',
    action: 'area.update_info',
    obj: area.code,
    summary: `Ubah scope wilayah: ${oldName} → ${newName} (${newCode})`
  });

  syncScopeDropdown();
  renderMapAssets();
  renderAreaScopeCards();
  renderUsers();
  renderAuditLogs();
  saveApprovalsAndAudit();
  flushSupabaseSync(false);
  closeEditAreaInfoModal();
  showToast(`Data Scope Wilayah ${newName} berhasil diperbarui! ✅`, 'success');
}

// ==========================================
// 15. GAMBAR JALUR KABEL MANUAL (UKUR JARAK GOOGLE MAPS)
// ==========================================
function getCableColorByType(cableType) {
  return { feeder: '#2563EB', distribution: '#F97316', drop: '#FACC15' }[cableType] || '#2563EB';
}

function computeRouteLengthMeters(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += map.distance(points[i - 1], points[i]);
  }
  return Math.round(total);
}

let pendingDropcoreTarget = null;
let pendingDropcoreMeta = null;

function startDrawDropcoreForCustomer(odp, cust) {
  const baseCode = `CBL-DROP-${cust.code}`;
  const codeExists = ASSETS.cables.some(c => c.code === baseCode);
  document.getElementById('newAssetCode').value = codeExists ? `${baseCode}-${String(Date.now()).slice(-3)}` : baseCode;
  document.getElementById('newAssetName').value = `DropCore ${cust.name} (${odp.code} ${cust.odpPort})`;
  document.getElementById('newAssetDescription').value = `Jalur DropCore dari ${odp.code} (${cust.odpPort}) ke ${cust.name}`;
  document.getElementById('newCableType').value = 'drop';
  document.getElementById('newCableCores').value = '1';

  isDrawingCable = true;
  editingCableId = null;
  pendingDropcoreTarget = [cust.lat, cust.lng];
  pendingDropcoreMeta = { fromAssetId: odp.id, toAssetId: cust.id };
  drawnCablePoints = [[odp.lat, odp.lng]];
  document.getElementById('drawCableBanner').classList.remove('hidden');
  document.getElementById('map').classList.add('map-pick-mode');
  switchTab('map');
  map.flyTo([(odp.lat + cust.lat) / 2, (odp.lng + cust.lng) / 2], 17);
  renderDrawingCable();
  showToast(`Titik pelanggan ${cust.name} tersimpan! Lanjut klik jalur tiang DropCore dari ${odp.code} ke pelanggan 📍`, 'info');
}

function startDrawCableRoute() {
  const codeInput = document.getElementById('newAssetCode');
  const nameInput = document.getElementById('newAssetName');
  if (!codeInput.value.trim()) codeInput.value = `CBL-${Math.floor(100 + Math.random() * 899)}`;
  if (!nameInput.value.trim()) {
    const cType = document.getElementById('newCableType').value;
    const cCores = document.getElementById('newCableCores').value;
    nameInput.value = `Jalur ${cType.toUpperCase()} (${cCores} Core)`;
  }

  isDrawingCable = true;
  drawnCablePoints = [];
  document.getElementById('addModal').classList.add('hidden');
  document.getElementById('drawCableBanner').classList.remove('hidden');
  document.getElementById('map').classList.add('map-pick-mode');
  switchTab('map');
  renderDrawingCable();
}

function startEditExistingCableRoute() {
  const id = document.getElementById('editAssetId').value;
  const cbl = findAssetById(id);
  if (!cbl || cbl.type !== 'CABLE') return;

  if (currentRole === 'teknisi' && cbl.cableType !== 'drop') {
    showToast('Akses ditolak (403): Teknisi hanya dapat mengedit jalur kabel DropCore 🔒', 'info');
    return;
  }

  editingCableId = cbl.id;
  isDrawingCable = true;
  drawnCablePoints = (cbl.coords || []).map(pt => [...pt]);

  closeEditModal();
  switchTab('map');
  document.getElementById('drawCableBanner').classList.remove('hidden');
  document.getElementById('map').classList.add('map-pick-mode');
  renderDrawingCable(cbl.cableType);
  showToast(`Geser titik atau klik titik baru untuk rute ${cbl.code} 📏`, 'info');
}

function renderDrawingCable(overrideType = null) {
  cableEditorLayer.clearLayers();
  const cableType = overrideType || (editingCableId ? (findAssetById(editingCableId)?.cableType || 'distribution') : document.getElementById('newCableType').value);
  const color = getCableColorByType(cableType);
  const meters = computeRouteLengthMeters(drawnCablePoints);
  const distText = meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${meters} m`;

  document.getElementById('drawCableBannerText').innerHTML = `<i data-lucide="ruler" class="w-4 h-4 text-cobalt"></i> Klik titik jalur kabel: <b>${drawnCablePoints.length} titik</b> • Estimasi <b>${distText}</b>`;
  lucide.createIcons();

  let liveLine = null;
  if (drawnCablePoints.length >= 2) {
    if (cableType === 'drop') {
      L.polyline(drawnCablePoints, { color: '#0F172A', weight: 6, opacity: 0.5 }).addTo(cableEditorLayer);
    }
    liveLine = L.polyline(drawnCablePoints, {
      color,
      weight: 4,
      dashArray: cableType === 'drop' ? '4, 4' : null,
    }).addTo(cableEditorLayer);
  }

  let runningDist = 0;
  drawnCablePoints.forEach((pt, idx) => {
    if (idx > 0) runningDist += Math.round(map.distance(drawnCablePoints[idx - 1], pt));

    const dotIcon = L.divIcon({
      className: '',
      html: `<div style="width:20px;height:20px;border-radius:9999px;background:#FFFFFF;color:#0F172A;border:2.5px solid ${cableType === 'drop' ? '#0F172A' : color};font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:2px 2px 0 #0F172A;cursor:move;" title="Geser titik #${idx + 1}">${idx + 1}</div>`,
      iconSize: [20, 20],
      iconAnchor: [10, 10]
    });

    const m = L.marker(pt, { icon: dotIcon, draggable: true, zIndexOffset: 950 }).addTo(cableEditorLayer);
    if (idx > 0) {
      m.bindTooltip(`${runningDist} m`, { permanent: idx === drawnCablePoints.length - 1, direction: 'top' });
    }

    m.on('drag', (ev) => {
      const pos = ev.target.getLatLng();
      drawnCablePoints[idx] = [parseFloat(pos.lat.toFixed(6)), parseFloat(pos.lng.toFixed(6))];
      if (liveLine) liveLine.setLatLngs(drawnCablePoints);
    });

    m.on('dragend', () => {
      renderDrawingCable();
    });
  });
}

function undoDrawCablePoint() {
  if (drawnCablePoints.length === 0) return;
  drawnCablePoints.pop();
  renderDrawingCable();
}

function saveDrawnCableRoute() {
  const dropcoreLink = pendingDropcoreMeta ? { ...pendingDropcoreMeta } : null;
  if (pendingDropcoreTarget && drawnCablePoints.length >= 1) {
    const last = drawnCablePoints[drawnCablePoints.length - 1];
    const dLat = Math.abs(last[0] - pendingDropcoreTarget[0]);
    const dLng = Math.abs(last[1] - pendingDropcoreTarget[1]);
    if (dLat > 0.00003 || dLng > 0.00003) {
      drawnCablePoints.push([...pendingDropcoreTarget]);
    }
    pendingDropcoreTarget = null;
    pendingDropcoreMeta = null;
  }

  if (drawnCablePoints.length < 2) {
    showToast('Jalur kabel minimal memiliki 2 titik! Klik minimal 2 titik di peta.', 'info');
    return;
  }

  const estLengthM = computeRouteLengthMeters(drawnCablePoints);

  // Jika sedang mengedit rute kabel yang sudah ada (Supervisor)
  if (editingCableId) {
    const existing = findAssetById(editingCableId);
    if (existing) {
      existing.coords = drawnCablePoints.map(pt => [...pt]);
      existing.estLengthM = estLengthM;
      AUDIT_LOGS.unshift({
        ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
        actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
        action: 'cable.update_route',
        obj: existing.code,
        summary: `Perbarui titik rute kabel ${existing.code} (Est. ${estLengthM}m)`
      });
      saveApprovalsAndAudit();
      cleanupCableDrawMode();
      renderMapAssets();
      renderAssetTable();
      renderAuditLogs();
      openDetailPanel(existing);
      showToast(`Rute kabel ${existing.code} (${estLengthM}m) diperbarui! ✅`, 'success');
      return;
    }
  }

  const code = document.getElementById('newAssetCode').value.trim().toUpperCase();
  const name = document.getElementById('newAssetName').value.trim();
  const description = document.getElementById('newAssetDescription').value.trim();
  const cableType = document.getElementById('newCableType').value;
  const cores = parseInt(document.getElementById('newCableCores').value, 10) || 12;
  const area = activeAreaScope !== 'ALL' ? activeAreaScope : (SERVICE_AREAS[0]?.name || 'Kebumen Kota');

  if (currentRole === 'teknisi' && !(editingCableId && findAssetById(editingCableId)?.cableType === 'drop')) {
    showToast('Akses ditolak (403): Teknisi hanya dapat mengedit jalur kabel DropCore 🔒', 'info');
    cleanupCableDrawMode();
    return;
  }

  const newCable = {
    id: `cbl-${Date.now()}`,
    type: 'CABLE',
    code,
    name,
    area,
    cableType,
    cores,
    estLengthM,
    status: 'active',
    description,
    ...(dropcoreLink ? dropcoreLink : {}),
    coords: drawnCablePoints.map(pt => [...pt])
  };

  ASSETS.cables.push(newCable);
  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: 'raka.supervisor',
    action: 'cable.create',
    obj: code,
    summary: `Tambah jalur ${cableType} (${cores} Core, ${estLengthM}m)`
  });

  cleanupCableDrawMode();
  renderMapAssets();
  renderAreaScopeCards();
  renderAuditLogs();
  openDetailPanel(newCable);
  showToast(`Jalur kabel ${code} (${estLengthM}m) berhasil disimpan! 🎉`, 'success');
}

function cancelDrawCableRoute() {
  cleanupCableDrawMode();
  showToast('Pembuatan jalur kabel dibatalkan.', 'info');
}

function cleanupCableDrawMode() {
  isDrawingCable = false;
  editingCableId = null;
  drawnCablePoints = [];
  cableEditorLayer.clearLayers();
  document.getElementById('map').classList.remove('map-pick-mode');
  document.getElementById('drawCableBanner').classList.add('hidden');
}

// ==========================================
// 16. AUTHENTICATION (LOGIN & LOGOUT)
// ==========================================
function checkSessionOnLoad(clearIfInvalid = false) {
  try {
    const raw = localStorage.getItem('bnm_session');
    if (!raw) return;
    const sess = JSON.parse(raw);
    const user = USERS.find(u => u.username === sess.username && u.active);
    if (user) {
      applyLoggedInUser(user, false);
    } else if (clearIfInvalid) {
      localStorage.removeItem('bnm_session');
    }
  } catch {
    if (clearIfInvalid) localStorage.removeItem('bnm_session');
  }
}

function fillDemoLogin(username, password) {
  document.getElementById('loginUsername').value = username;
  document.getElementById('loginPassword').value = password;
  document.getElementById('loginError').classList.add('hidden');
}

function togglePasswordVisibility() {
  const input = document.getElementById('loginPassword');
  input.type = input.type === 'password' ? 'text' : 'password';
}

function handleLogin(e) {
  e.preventDefault();
  const username = document.getElementById('loginUsername').value.trim().toLowerCase();
  const password = document.getElementById('loginPassword').value;
  const errBox = document.getElementById('loginError');
  const errText = document.getElementById('loginErrorText');

  const user = USERS.find(u => u.username.toLowerCase() === username && u.password === password);
  if (!user || !user.active) {
    errText.textContent = 'Username/password salah atau akun sedang nonaktif.';
    errBox.classList.remove('hidden');
    return;
  }

  errBox.classList.add('hidden');
  localStorage.setItem('bnm_session', JSON.stringify({ username: user.username, ts: Date.now() }));

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: user.username,
    action: 'auth.login',
    obj: user.role,
    summary: `Login berhasil sebagai ${user.fullName} (${user.role})`
  });
  renderAuditLogs();

  applyLoggedInUser(user, true);
}

function applyLoggedInUser(user, showWelcomeToast = true) {
  currentUser = user;
  document.getElementById('loginScreen').classList.add('hidden');
  const r = String(user.role || 'Teknisi').toLowerCase();
  const targetRole = r === 'owner' ? 'owner' : (r === 'supervisor' ? 'supervisor' : 'teknisi');
  switchRole(targetRole);
  loadAndApplyUserMapPrefs(user.username);
  renderMapAssets();
  document.getElementById('userNameLabel').textContent = user.fullName;

  setTimeout(() => {
    if (map) map.invalidateSize();
  }, 150);

  if (showWelcomeToast) {
    showToast(`Selamat datang, ${user.fullName} (${user.role})! ⚡`, 'success');
  }
}

function logoutUser() {
  const currentName = document.getElementById('userNameLabel').textContent;
  currentUser = null;
  localStorage.removeItem('bnm_session');

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: currentName.toLowerCase(),
    action: 'auth.logout',
    obj: currentRole,
    summary: `Logout dari sesi aplikasi`
  });
  renderAuditLogs();

  document.getElementById('loginUsername').value = '';
  document.getElementById('loginPassword').value = '';
  document.getElementById('loginError').classList.add('hidden');
  document.getElementById('loginScreen').classList.remove('hidden');
  lucide.createIcons();
  scheduleSupabaseSync();
}

// ==========================================
// 17. DAFTAR ASET PER KATEGORI (KLIK JUMLAH + SEARCH)
// ==========================================
let currentListCategory = 'customers';

function openAssetListModal(category) {
  currentListCategory = category;
  const metaMap = {
    customers: { title: 'Daftar Pelanggan', badge: 'PELANGGAN' },
    odps: { title: 'Daftar ODP', badge: 'ODP' },
    odcs: { title: 'Daftar ODC', badge: 'ODC' },
    jointboxes: { title: 'Daftar Joint Box', badge: 'JOINT BOX' },
    pops: { title: 'Daftar POP', badge: 'POP' },
    cables: { title: 'Daftar Jalur Kabel', badge: 'JALUR KABEL' },
  };
  const meta = metaMap[category] || { title: 'Daftar Aset', badge: category.toUpperCase() };

  document.getElementById('assetListTitle').textContent = meta.title;
  document.getElementById('assetListBadge').textContent = meta.badge;
  document.getElementById('assetListSearchInput').value = '';
  renderAssetListItems();
  document.getElementById('assetListModal').classList.remove('hidden');
  lucide.createIcons();
  setTimeout(() => document.getElementById('assetListSearchInput').focus(), 100);
}

function closeAssetListModal() {
  document.getElementById('assetListModal').classList.add('hidden');
}

function renderAssetListItems() {
  const body = document.getElementById('assetListBody');
  const q = (document.getElementById('assetListSearchInput')?.value || '').trim().toLowerCase();

  const source = getVisibleAssets(ASSETS[currentListCategory] || []);
  const filtered = q
    ? source.filter(item =>
        (item.name || '').toLowerCase().includes(q) ||
        (item.code || '').toLowerCase().includes(q) ||
        (item.area || '').toLowerCase().includes(q)
      )
    : source;

  if (filtered.length === 0) {
    body.innerHTML = `<div class="p-6 text-center text-xs text-slate-500">Tidak ada data yang cocok dengan pencarian "${q}".</div>`;
    return;
  }

  body.innerHTML = filtered.map(item => {
    let subInfo = `${item.code} • ${item.area}`;
    if (item.type === 'ODP') subInfo += ` • ${item.usedPorts}/${item.capacity} Port`;
    if (item.type === 'CUSTOMER') subInfo += ` • ${item.odpCode || '-'}`;
    if (item.type === 'CABLE') subInfo += ` • ${item.cores} Core • ${item.estLengthM}m`;

    const statusBadge = item.status === 'full'
      ? '<span class="px-2 py-0.5 text-[10px] font-bold bg-red-100 text-coral border border-red-200">PENUH</span>'
      : item.status === 'maintenance'
        ? '<span class="px-2 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">MAINT</span>'
        : '<span class="px-2 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-200">AKTIF</span>';

    const gmapsUrl = getAssetGoogleMapsUrl(item);

    return `
      <div class="p-3.5 hover:bg-slate-50 flex items-center justify-between gap-2 transition-colors">
        <button type="button" onclick="jumpToAssetFromList('${item.id}')" class="flex-1 min-w-0 text-left">
          <div class="text-xs font-bold text-ink truncate">${escapeHtml(item.name)}</div>
          <div class="text-[11px] font-mono text-slate-500 truncate mt-0.5">${escapeHtml(subInfo)}</div>
        </button>
        <div class="flex items-center gap-1.5 shrink-0">
          ${statusBadge}
          ${gmapsUrl ? `<a href="${gmapsUrl}" target="_blank" rel="noopener noreferrer" title="Buka di Google Maps" class="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-[#2563EB] border border-sky-200 text-[10px] font-bold">🗺️ GMaps</a>` : ''}
          <button type="button" onclick="jumpToAssetFromList('${item.id}')" class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-cobalt">Lihat →</button>
        </div>
      </div>
    `;
  }).join('');
}

function jumpToAssetFromList(id) {
  closeAssetListModal();
  selectSearchResult(id);
}

// ==========================================
// 18. DATA INVENTARIS ASET (TABEL ODP, ODC, JOINT BOX, POP, KABEL)
// ==========================================
let assetTableFilter = 'all';
let cableTypeSubFilter = 'all';

function setAssetTableFilter(cat) {
  assetTableFilter = cat;
  if (cat !== 'cables' && cat !== 'all') {
    cableTypeSubFilter = 'all';
    const sel = document.getElementById('assetCableTypeFilter');
    if (sel) sel.value = 'all';
  }
  ['all', 'odps', 'odcs', 'jointboxes', 'pops', 'cables', 'customers'].forEach(k => {
    const btn = document.getElementById(`atab-${k}`);
    if (!btn) return;
    if (k === cat) {
      btn.className = 'px-3 py-1.5 text-xs font-bold rounded-lg border border-[#3978E8] bg-[#3978E8] text-white shadow-sm transition-colors';
    } else {
      btn.className = 'px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors';
    }
  });
  renderAssetTable();
}

function onCableTypeFilterChange(val) {
  cableTypeSubFilter = val;
  if (val !== 'all' && assetTableFilter !== 'cables') {
    setAssetTableFilter('cables');
    return;
  }
  renderAssetTable();
}

let selectedAssetIds = new Set();

function toggleAssetSelection(id, checked) {
  if (checked) selectedAssetIds.add(id);
  else selectedAssetIds.delete(id);
  updateAssetBulkBar();
}

function toggleSelectAllAssets(checked) {
  document.querySelectorAll('.asset-row-chk').forEach(chk => {
    chk.checked = checked;
    if (checked) selectedAssetIds.add(chk.value);
    else selectedAssetIds.delete(chk.value);
  });
  updateAssetBulkBar();
}

function clearAssetSelection() {
  selectedAssetIds.clear();
  renderAssetTable();
}

function updateAssetBulkBar(visibleList = null) {
  const bar = document.getElementById('assetBulkBar');
  const cntEl = document.getElementById('assetBulkCount');
  const delCntEl = document.getElementById('assetBulkDeleteCount');
  const selectAllChk = document.getElementById('assetSelectAllChk');

  const count = selectedAssetIds.size;
  if (bar) bar.classList.toggle('hidden', count === 0);
  if (cntEl) cntEl.textContent = String(count);
  if (delCntEl) delCntEl.textContent = String(count);

  if (selectAllChk) {
    const rowChks = Array.from(document.querySelectorAll('.asset-row-chk'));
    selectAllChk.checked = rowChks.length > 0 && rowChks.every(c => c.checked);
  }
}

function deleteSelectedAssets() {
  if (currentRole === 'teknisi') {
    showToast('Akses ditolak (403): Teknisi tidak memiliki izin menghapus aset 🔒', 'info');
    return;
  }
  const idsToDelete = Array.from(selectedAssetIds).filter(id => findAssetById(id));
  if (idsToDelete.length === 0) {
    selectedAssetIds.clear();
    updateAssetBulkBar();
    return;
  }
  if (!confirm(`Yakin ingin menghapus ${idsToDelete.length} aset yang dipilih dari daftar & peta?`)) {
    return;
  }

  const delSet = new Set(idsToDelete);
  ['odps', 'odcs', 'jointboxes', 'pops', 'cables', 'customers'].forEach(key => {
    if (Array.isArray(ASSETS[key])) {
      ASSETS[key] = ASSETS[key].filter(x => !delSet.has(x.id));
    }
  });

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
    action: 'asset.bulk_archive',
    obj: `${idsToDelete.length} aset`,
    summary: `Hapus massal ${idsToDelete.length} aset dari inventaris & peta`
  });
  selectedAssetIds.clear();
  saveApprovalsAndAudit();
  closeDetailPanel();
  renderMapAssets();
  renderAreaScopeCards();
  renderAssetTable();
  renderAuditLogs();
  showToast(`${idsToDelete.length} aset berhasil dihapus secara massal 🗑️`, 'info');
}

function renderAssetTable() {
  const tbody = document.getElementById('assetTableBody');
  if (!tbody) return;

  const q = (document.getElementById('assetTableSearch')?.value || '').trim().toLowerCase();

  let list = [];
  if (assetTableFilter === 'all') {
    list = [
      ...getVisibleAssets(ASSETS.customers),
      ...getVisibleAssets(ASSETS.odps),
      ...getVisibleAssets(ASSETS.odcs),
      ...getVisibleAssets(ASSETS.jointboxes),
      ...getVisibleAssets(ASSETS.pops),
      ...getVisibleAssets(ASSETS.cables),
    ];
  } else {
    list = getVisibleAssets(ASSETS[assetTableFilter] || []);
  }

  if (cableTypeSubFilter !== 'all') {
    list = list.filter(item => item.type === 'CABLE' && item.cableType === cableTypeSubFilter);
  }

  if (q) {
    list = list.filter(item =>
      (item.code || '').toLowerCase().includes(q) ||
      (item.name || '').toLowerCase().includes(q) ||
      (item.area || '').toLowerCase().includes(q) ||
      (item.description || '').toLowerCase().includes(q) ||
      (item.oltName || '').toLowerCase().includes(q) ||
      (item.oltBrand || '').toLowerCase().includes(q)
    );
  }

  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="p-8 text-center text-xs text-slate-500">Tidak ada data aset yang sesuai.</td></tr>`;
    updateAssetBulkBar(list);
    return;
  }

  const typeColors = {
    CUSTOMER: 'bg-emerald-600 text-white',
    ODP: 'bg-ink text-white',
    ODC: 'bg-blue-600 text-white',
    JOINT_BOX: 'bg-teal-700 text-white',
    POP: 'bg-[#E96CA8] text-white',
    CABLE: 'bg-orange-500 text-white',
  };

  tbody.innerHTML = list.map(item => {
    let specs = '-';
    if (item.type === 'CUSTOMER') {
      specs = `<div><b>${escapeHtml(item.package || '-')}</b> • ODP: ${escapeHtml(item.odpCode || '-')}</div>
               <div class="text-[10px] font-mono text-slate-500">${escapeHtml(item.oltCode || '-')} (${escapeHtml(item.ponPort || '-')})${item.rxPowerDbm !== undefined ? ` • ${item.rxPowerDbm} dBm` : ''}</div>`;
    } else if (item.type === 'ODP') {
      specs = `<div><b>${item.usedPorts}/${item.capacity} Port</b> • Parent: ${item.parentOdc}</div>
               <div class="text-[10px] font-mono text-slate-500">${item.oltName || '-'} (${item.oltBrand || '-'}) • ${item.ponPort || '-'}</div>`;
    } else if (item.type === 'ODC') {
      specs = `<div><b>${item.usedCore}/${item.capacity} Core</b></div>
               <div class="text-[10px] font-mono text-slate-500">${item.parentOlt || '-'}</div>`;
    } else if (item.type === 'JOINT_BOX') {
      specs = `<div><b>${item.closureType || '-'}</b></div>
               <div class="text-[10px] font-mono text-slate-500">${item.spliceCount || 0} Core Splice</div>`;
    } else if (item.type === 'POP') {
      specs = `<div><b>${item.oltCount || 1} Unit OLT</b></div>
               <div class="text-[10px] font-mono text-slate-500">Uplink ${item.uplinkCapacity || '-'}</div>`;
    } else if (item.type === 'CABLE') {
      const cat = { feeder: '🔵 Feeder', distribution: '🟠 Distribusi', drop: '🟡 DropCore' }[item.cableType] || item.cableType;
      specs = `<div><b>${cat}</b> • ${item.cores} Core</div>
               <div class="text-[10px] font-mono text-slate-500">Est. ${item.estLengthM} meter</div>`;
    }

    const coordText = item.lat !== undefined
      ? `${item.lat.toFixed(5)}, ${item.lng.toFixed(5)}`
      : `${(item.coords || []).length} titik rute`;

    const statusBadge = item.status === 'full'
      ? '<span class="px-2 py-0.5 text-[10px] font-bold bg-red-100 text-coral border border-red-300">PENUH</span>'
      : item.status === 'maintenance'
        ? '<span class="px-2 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">MAINT</span>'
        : '<span class="px-2 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-300">AKTIF</span>';

    return `
      <tr class="hover:bg-slate-50">
        <td class="p-3.5 text-center">
          <input type="checkbox" class="asset-row-chk accent-[#3978E8] cursor-pointer" value="${item.id}" ${selectedAssetIds.has(item.id) ? 'checked' : ''} onchange="toggleAssetSelection('${item.id}', this.checked)" />
        </td>
        <td class="p-3.5 whitespace-nowrap">
          <span class="inline-block px-2 py-0.5 text-[10px] font-mono font-bold ${typeColors[item.type] || 'bg-slate-800 text-white'} mb-1">${item.type}</span>
          <div class="font-mono font-bold text-ink">${escapeHtml(item.code)}</div>
        </td>
        <td class="p-3.5 max-w-xs">
          <div class="font-bold text-ink">${escapeHtml(item.name)}</div>
          <div class="text-[11px] text-slate-500 whitespace-pre-line line-clamp-2 mt-0.5">${escapeHtml(item.description || item.notes || '—')}</div>
        </td>
        <td class="p-3.5">${specs}</td>
        <td class="p-3.5 whitespace-nowrap">
          <div class="font-bold text-ink">${escapeHtml(item.area)}</div>
          <div class="text-[10px] font-mono text-slate-500">${coordText}</div>
        </td>
        <td class="p-3.5">${statusBadge}</td>
        <td class="p-3.5 text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-1">
            <button onclick="selectSearchResult('${item.id}')" title="Lihat di Peta" class="px-2.5 py-1 border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold">📍 Peta</button>
            ${getAssetGoogleMapsUrl(item) ? `<a href="${getAssetGoogleMapsUrl(item)}" target="_blank" rel="noopener noreferrer" title="Buka Lokasi di Google Maps" class="px-2.5 py-1 border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[#2563EB] text-[11px] font-bold">🗺️ GMaps</a>` : ''}
            ${(isAdminRole() || canTeknisiEditAsset(item)) ? `<button onclick="openEditModal('${item.id}')" title="Edit Data" class="px-2.5 py-1 border border-slate-200 bg-butter hover:bg-yellow-300 text-[11px] font-bold">✏️ Edit</button>` : ''}
            ${isAdminRole() ? `<button onclick="deleteAsset('${item.id}')" title="Hapus Data" class="px-2.5 py-1 border border-slate-200 bg-red-50 hover:bg-red-100 text-coral text-[11px] font-bold">🗑️ Hapus</button>` : ''}
          </div>
        </td>
      </tr>
    `;
  }).join('');
  updateAssetBulkBar(list);
}

function deleteAsset(id) {
  if (currentRole === 'teknisi') {
    showToast('Akses ditolak (403): Teknisi tidak memiliki izin menghapus aset 🔒', 'info');
    return;
  }

  const item = findAssetById(id);
  if (!item) return;

  if (!confirm(`Yakin ingin menghapus/mengarsipkan ${item.type} "${item.name}" (${item.code})?`)) {
    return;
  }

  const keyMap = {
    ODP: 'odps',
    ODC: 'odcs',
    JOINT_BOX: 'jointboxes',
    POP: 'pops',
    CABLE: 'cables',
    CUSTOMER: 'customers'
  };
  const key = keyMap[item.type];
  if (key && Array.isArray(ASSETS[key])) {
    ASSETS[key] = ASSETS[key].filter(x => x.id !== id);
  }

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
    action: `${item.type.toLowerCase()}.archive`,
    obj: item.code,
    summary: `Hapus/arsipkan ${item.type} ${item.name} (${item.code})`
  });
  saveApprovalsAndAudit();

  closeDetailPanel();
  renderMapAssets();
  renderAreaScopeCards();
  renderAssetTable();
  renderAuditLogs();
  showToast(`${item.code} berhasil dihapus dari daftar & peta 🗑️`, 'info');
}

// ==========================================
// 19. CUSTOM MARKER ICON & UPLOAD FOTO LOGO (SUPERVISOR)
// ==========================================
const DEFAULT_MARKER_ICONS = {
  CUSTOMER: { title: 'Pelanggan (End User)', mode: 'default', emoji: '🏠', bgColor: '#FFFFFF', textColor: '#111111', imageDataUrl: '' },
  ODP: { title: 'ODP (Kotak Pink)', mode: 'default', emoji: '■', bgColor: '#FF2E93', textColor: '#FFFFFF', imageDataUrl: '' },
  ODC: { title: 'ODC (Kotak Hijau Tua)', mode: 'default', emoji: '■', bgColor: '#14532D', textColor: '#FFFFFF', imageDataUrl: '' },
  JOINT_BOX: { title: 'Joint Closure / Joint Box (Trapesium Ungu)', mode: 'default', emoji: '⏢', bgColor: '#7E22CE', textColor: '#FFFFFF', imageDataUrl: '' },
  POP: { title: 'POP (Rack Server)', mode: 'default', emoji: '🗄️', bgColor: '#111111', textColor: '#FFFFFF', imageDataUrl: '' },
};

let MARKER_ICONS = (() => {
  try {
    const saved = localStorage.getItem('bnm_marker_icons_v2');
    if (saved) {
      const parsed = JSON.parse(saved);
      const merged = {};
      Object.keys(DEFAULT_MARKER_ICONS).forEach(k => {
        merged[k] = { ...DEFAULT_MARKER_ICONS[k], ...(parsed[k] || {}) };
      });
      return merged;
    }
  } catch {}
  return JSON.parse(JSON.stringify(DEFAULT_MARKER_ICONS));
})();

function getDefaultSymbolHtml(type, cfg, opts = {}) {
  if (type === 'CUSTOMER') {
    const emoji = opts.isPending ? '⏳' : (cfg.emoji || '🏠');
    const bg = opts.isPending ? '#FDE047' : (cfg.bgColor || '#FFFFFF');
    return `<div class="gz-marker gz-pin-customer" style="background:${bg};color:${cfg.textColor};">${emoji}</div>`;
  }
  if (type === 'ODP') {
    const bg = cfg.bgColor || '#FF2E93';
    return `<div class="gz-marker" style="width:20px;height:20px;background:${bg};border:2px solid #111111;border-radius:1px;"></div>`;
  }
  if (type === 'ODC') {
    const bg = cfg.bgColor || '#14532D';
    return `<div class="gz-marker" style="width:22px;height:22px;background:${bg};border:2px solid #111111;border-radius:1px;"></div>`;
  }
  if (type === 'JOINT_BOX') {
    const bg = cfg.bgColor || '#7E22CE';
    return `<div class="gz-marker" style="width:24px;height:20px;">
      <svg viewBox="0 0 24 20" width="24" height="20" xmlns="http://www.w3.org/2000/svg">
        <polygon points="4,2 20,2 23,18 1,18" fill="${bg}" stroke="#111111" stroke-width="2"/>
      </svg>
    </div>`;
  }
  if (type === 'POP') {
    const bg = cfg.bgColor || '#111111';
    return `<div class="gz-marker" style="width:24px;height:28px;">
      <svg viewBox="0 0 24 28" width="24" height="28" xmlns="http://www.w3.org/2000/svg">
        <rect x="2" y="1" width="20" height="26" rx="1" fill="${bg}" stroke="#111111" stroke-width="2"/>
        <rect x="5" y="4" width="14" height="4" fill="#334155"/>
        <circle cx="7" cy="6" r="1" fill="#22C55E"/>
        <rect x="5" y="11" width="14" height="4" fill="#334155"/>
        <circle cx="7" cy="13" r="1" fill="#FF2E93"/>
        <rect x="5" y="18" width="14" height="4" fill="#334155"/>
        <circle cx="7" cy="20" r="1" fill="#38BDF8"/>
      </svg>
    </div>`;
  }
  return `<div class="gz-marker">📍</div>`;
}

function createMarkerDivIcon(innerHtml, w, h, opts = {}) {
  if (opts && opts.isSearched) {
    const pad = 12;
    const wrapW = w + pad;
    const wrapH = h + pad;
    const titleText = opts.searchedLabel ? escapeHtml(opts.searchedLabel) : '';
    const subText = opts.searchedSubLabel ? escapeHtml(opts.searchedSubLabel) : '';
    const chipHtml = (titleText || subText)
      ? `<div class="gz-searched-name-chip">${titleText ? `<div class="gz-searched-name-title">🔍 ${titleText}</div>` : ''}${subText ? `<div class="gz-searched-name-sub">${subText}</div>` : ''}</div>`
      : '';
    return L.divIcon({
      className: '',
      html: `<div class="gz-marker-scale"><div class="gz-marker-searched-wrap"><div class="gz-marker-searched-core">${innerHtml}<span class="gz-marker-searched-pin">🎯</span></div>${chipHtml}</div></div>`,
      iconSize: [wrapW, wrapH],
      iconAnchor: [wrapW / 2, wrapH / 2]
    });
  }
  return L.divIcon({
    className: '',
    html: `<div class="gz-marker-scale">${innerHtml}</div>`,
    iconSize: [w, h],
    iconAnchor: [w / 2, h / 2]
  });
}

function buildMarkerDivIcon(type, label, opts = {}) {
  const cfg = MARKER_ICONS[type] || DEFAULT_MARKER_ICONS[type];

  // Hanya tampilkan gambar logo jika di-upload (tanpa nama/teks sebelum diklik manual)
  if (cfg && cfg.mode === 'image' && cfg.imageDataUrl) {
    const sz = type === 'CUSTOMER' ? 26 : 28;
    const html = `<div class="gz-marker" style="width:${sz}px;height:${sz}px;border:2px solid #111111;background:#FFFFFF;overflow:hidden;"><img src="${cfg.imageDataUrl}" alt="icon" style="width:100%;height:100%;object-fit:cover;" /></div>`;
    return createMarkerDivIcon(html, sz, sz, opts);
  }

  // Jika Supervisor memilih custom emoji secara eksplisit
  if (cfg && cfg.mode === 'emoji') {
    const sz = type === 'CUSTOMER' ? 24 : 26;
    const html = `<div class="gz-marker" style="width:${sz}px;height:${sz}px;background:${cfg.bgColor};color:${cfg.textColor};border:2px solid #111111;font-size:13px;">${cfg.emoji}</div>`;
    return createMarkerDivIcon(html, sz, sz, opts);
  }

  // Default: simbol murni tanpa nama/teks sebelum diklik manual (atau diberi tanda saat hasil search)
  const sizeMap = {
    CUSTOMER: [24, 24],
    ODP: [20, 20],
    ODC: [22, 22],
    JOINT_BOX: [24, 20],
    POP: [24, 28],
  };
  const [w, h] = sizeMap[type] || [24, 24];
  return createMarkerDivIcon(getDefaultSymbolHtml(type, cfg, opts), w, h, opts);
}

function openMarkerIconModal() {
  if (currentRole === 'teknisi') {
    showToast('Akses ditolak (403): Hanya Supervisor yang dapat mengatur Custom Marker Icon 🔒', 'info');
    return;
  }
  renderMarkerIconEditor();
  document.getElementById('markerIconModal').classList.remove('hidden');
  lucide.createIcons();
  scheduleSupabaseSync();
}

function closeMarkerIconModal() {
  document.getElementById('markerIconModal').classList.add('hidden');
}

function renderMarkerIconEditor() {
  const grid = document.getElementById('markerIconGrid');
  if (!grid) return;

  grid.innerHTML = Object.keys(DEFAULT_MARKER_ICONS).map(type => {
    const cfg = MARKER_ICONS[type];
    const previewHtml = (cfg.mode === 'image' && cfg.imageDataUrl)
      ? `<img src="${cfg.imageDataUrl}" class="w-9 h-9 object-cover border border-slate-200 bg-white" />`
      : cfg.mode === 'emoji'
        ? `<div class="w-9 h-9 border border-slate-200 flex items-center justify-center text-base" style="background:${cfg.bgColor};color:${cfg.textColor};">${cfg.emoji}</div>`
        : `<div class="w-9 h-9 border border-slate-200 bg-white flex items-center justify-center">${getDefaultSymbolHtml(type, cfg)}</div>`;

    return `
      <div class="p-3.5 bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          ${previewHtml}
          <div>
            <div class="text-xs font-bold text-ink">${cfg.title}</div>
            <div class="text-[10px] font-mono text-slate-500">Mode: ${cfg.mode === 'image' ? 'Foto Logo Custom' : 'Emoji & Warna'}</div>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value="${cfg.emoji}"
            maxlength="4"
            onchange="updateIconField('${type}', 'emoji', this.value)"
            title="Ubah Emoji / Simbol"
            class="w-12 px-2 py-1.5 bg-white border border-slate-200 text-center text-xs font-bold outline-none"
          />
          <input
            type="color"
            value="${cfg.bgColor}"
            onchange="updateIconField('${type}', 'bgColor', this.value)"
            title="Warna Latar Marker"
            class="w-9 h-8 p-0.5 bg-white border border-slate-200 cursor-pointer"
          />
          <label class="px-2.5 py-1.5 bg-white hover:bg-butter border border-slate-200 text-[11px] font-bold cursor-pointer flex items-center gap-1">
            <i data-lucide="image-plus" class="w-3.5 h-3.5 text-cobalt"></i>
            <span>Upload Logo</span>
            <input type="file" accept="image/*" class="hidden" onchange="handleIconPhotoUpload('${type}', event)" />
          </label>
          <button type="button" onclick="resetSingleMarkerIcon('${type}')" class="px-2 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-200 text-[10px] font-bold">Reset</button>
        </div>
      </div>
    `;
  }).join('');

  lucide.createIcons();
  scheduleSupabaseSync();
}

function updateIconField(type, field, val) {
  if (!MARKER_ICONS[type]) return;
  MARKER_ICONS[type][field] = val;
  MARKER_ICONS[type].mode = 'emoji';
  renderMarkerIconEditor();
}

function handleIconPhotoUpload(type, event) {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    showToast('Ukuran foto logo maksimal 2 MB!', 'info');
    return;
  }
  const reader = new FileReader();
  reader.onload = (e) => {
    MARKER_ICONS[type].imageDataUrl = e.target.result;
    MARKER_ICONS[type].mode = 'image';
    renderMarkerIconEditor();
    showToast(`Logo icon ${type} siap diterapkan! 🖼️`, 'success');
  };
  reader.readAsDataURL(file);
}

function resetSingleMarkerIcon(type) {
  MARKER_ICONS[type] = { ...DEFAULT_MARKER_ICONS[type] };
  renderMarkerIconEditor();
}

function resetAllMarkerIcons() {
  MARKER_ICONS = JSON.parse(JSON.stringify(DEFAULT_MARKER_ICONS));
  localStorage.removeItem('bnm_marker_icons_v2');
  renderMarkerIconEditor();
  renderMapAssets();
  showToast('Semua icon marker dikembalikan ke default.', 'info');
}

function saveMarkerIcons() {
  try {
    localStorage.setItem('bnm_marker_icons_v2', JSON.stringify(MARKER_ICONS));
  } catch {
    showToast('Ukuran gambar terlalu besar untuk penyimpanan browser!', 'info');
  }
  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
    action: 'map.custom_icons',
    obj: 'MARKER_ICONS',
    summary: 'Supervisor memperbarui Custom Marker Icon / Logo aset'
  });
  saveApprovalsAndAudit();
  renderMapAssets();
  renderAuditLogs();
  closeMarkerIconModal();
  showToast('Custom Marker Icon berhasil diterapkan ke peta! 🎨', 'success');
}

// ==========================================
// 20. MANAJEMEN & INTEGRASI OLT
// ==========================================
const DEFAULT_OLTS = [
  {
    id: 'olt-hioso-1',
    name: 'OLT-HIOSO-KBM-01',
    brand: 'Hioso',
    model: 'EPON 2-PON (HA7302CS)',
    ponCount: 2,
    ip: '192.168.100.10',
    port: 80,
    area: 'Kebumen Kota',
    protocol: 'HTTP Web / Telnet',
    status: 'active',
    notes: 'OLT utama pelanggan FTTH PT GMDP Kebumen (sinkronisasi redaman ONU).',
    lastSync: 'Baru saja'
  },
  {
    id: 'olt-huawei-1',
    name: 'OLT-GMDP-KBM-01',
    brand: 'Huawei',
    model: 'MA5608T',
    ponCount: 8,
    ip: '10.10.20.2',
    port: 443,
    area: 'Kebumen Kota',
    protocol: 'SNMP v2c/v3',
    status: 'active',
    notes: 'OLT Core POP PT Global Media Data Prima Kebumen.',
    lastSync: '15 menit lalu'
  }
];

let OLT_LIST = (() => {
  try {
    const saved = localStorage.getItem('bnm_olts');
    return saved ? JSON.parse(saved) : DEFAULT_OLTS;
  } catch {
    return DEFAULT_OLTS;
  }
})();

function saveOltList() {
  try {
    localStorage.setItem('bnm_olts', JSON.stringify(OLT_LIST));
  } catch {}
  scheduleSupabaseSync();
}

let activeOltSubTab = 'all';

function getVisibleOlts() {
  return currentRole === 'teknisi'
    ? OLT_LIST.filter(o => o.area === 'Kebumen Kota')
    : OLT_LIST;
}

function formatOltStatusBadge(olt) {
  if (olt.status === 'checking') {
    return '<span class="px-2.5 py-0.5 text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-300">⏳ CEK KONEKSI...</span>';
  }
  if (olt.status === 'auth_failed') {
    return `<span class="px-2.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300" title="${escapeHtml(olt.lastError || '')}">🔐 AUTH GAGAL</span>`;
  }
  if (olt.status === 'active') {
    return `<span class="px-2.5 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-300">🟢 AKTIF${olt.latencyMs ? ` (${olt.latencyMs}ms)` : ''}</span>`;
  }
  const errNote = olt.lastError ? ` (${escapeHtml(olt.lastError)})` : '';
  return `<span class="px-2.5 py-0.5 text-[10px] font-bold bg-red-100 text-coral border border-red-300" title="${escapeHtml(olt.lastError || '')}">🔴 OFFLINE${errNote}</span>`;
}

function copyRedamanText(text, label = 'Redaman') {
  const value = String(text || '').trim();
  if (!value) {
    showToast('Tidak ada data redaman untuk disalin.', 'info');
    return;
  }
  const done = () => showToast(`📋 ${label} disalin: ${value}`, 'success');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(value).then(done).catch(() => {
      fallbackCopyText(value);
      done();
    });
  } else {
    fallbackCopyText(value);
    done();
  }
}

function fallbackCopyText(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch {}
  document.body.removeChild(ta);
}

let lastFilteredPonOnus = [];
let lastPonReportMeta = { oltName: 'OLT', portLabel: 'Semua PON', lastSync: '—' };

function copyAllPonRedaman() {
  if (!lastFilteredPonOnus || lastFilteredPonOnus.length === 0) {
    showToast('Belum ada data redaman pada tabel untuk dibuat foto.', 'info');
    return;
  }

  const rows = lastFilteredPonOnus;
  const width = 920;
  const headerH = 86;
  const thH = 34;
  const rowH = 30;
  const padX = 24;
  const footerH = 34;
  const height = headerH + thH + rows.length * rowH + footerH;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // Background
  ctx.fillStyle = '#F5F7FB';
  ctx.fillRect(0, 0, width, height);

  // Header bar
  ctx.fillStyle = '#3978E8';
  ctx.fillRect(0, 0, width, 64);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 18px "Plus Jakarta Sans", Inter, sans-serif';
  ctx.fillText(`Laporan Redaman PON — ${lastPonReportMeta.oltName} (${lastPonReportMeta.portLabel})`, padX, 29);
  ctx.font = '12px Inter, sans-serif';
  ctx.fillStyle = '#DBEAFE';
  ctx.fillText(`Total: ${rows.length} ONU  •  Sync: ${lastPonReportMeta.lastSync}  •  BNM — Barada Network Maps`, padX, 49);

  // Table header
  const cols = [
    { label: 'ONU ID', x: padX, w: 95 },
    { label: 'Nama Pelanggan / ONU', x: padX + 95, w: 275 },
    { label: 'Port PON', x: padX + 370, w: 85 },
    { label: 'MAC / SN', x: padX + 455, w: 165 },
    { label: 'Status', x: padX + 620, w: 90 },
    { label: 'Redaman Rx', x: padX + 710, w: 186 },
  ];

  const tableTop = headerH;
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(padX - 8, tableTop, width - (padX - 8) * 2, thH);
  ctx.fillStyle = '#334155';
  ctx.font = 'bold 11px Inter, sans-serif';
  cols.forEach(c => ctx.fillText(c.label.toUpperCase(), c.x, tableTop + 21));

  // Table rows
  rows.forEach((o, idx) => {
    const y = tableTop + thH + idx * rowH;
    ctx.fillStyle = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
    ctx.fillRect(padX - 8, y, width - (padX - 8) * 2, rowH);
    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(padX - 8, y + rowH);
    ctx.lineTo(width - (padX - 8), y + rowH);
    ctx.stroke();

    const isOff = /offline|down|los/i.test(String(o.status || ''));
    const rx = parseFloat(o.rxPowerDbm);
    const rxStr = isOff ? 'LOS / Offline' : (!isNaN(rx) ? `${rx.toFixed(2)} dBm` : '—');
    const nameStr = String(o.name || '-').slice(0, 32);

    ctx.font = 'bold 11px "JetBrains Mono", monospace';
    ctx.fillStyle = '#3978E8';
    ctx.fillText(String(o.onuId || '-'), cols[0].x, y + 19);

    ctx.font = '600 12px Inter, sans-serif';
    ctx.fillStyle = '#1E293B';
    ctx.fillText(nameStr, cols[1].x, y + 19);

    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.fillStyle = '#475569';
    ctx.fillText(String(o.ponPort || '-'), cols[2].x, y + 19);
    ctx.fillText(String(o.mac || '-'), cols[3].x, y + 19);

    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.fillStyle = isOff ? '#EF4444' : '#059669';
    ctx.fillText(isOff ? 'Offline' : 'Online', cols[4].x, y + 19);

    ctx.fillStyle = isOff ? '#64748B' : (rx >= -24 ? '#059669' : (rx >= -27 ? '#D97706' : '#EF4444'));
    ctx.fillText(rxStr, cols[5].x, y + 19);
  });

  // Footer
  ctx.fillStyle = '#64748B';
  ctx.font = '11px Inter, sans-serif';
  ctx.fillText(`Dicetak: ${new Date().toLocaleString('id-ID')}`, padX, height - 12);

  canvas.toBlob(async (blob) => {
    if (!blob) return;
    if (navigator.clipboard && window.ClipboardItem && navigator.clipboard.write) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        showToast(`📸 Foto redaman (${rows.length} ONU) disalin ke clipboard! Tinggal Paste (Ctrl+V).`, 'success');
        return;
      } catch {}
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Redaman_${lastPonReportMeta.oltName.replace(/[^A-Za-z0-9_-]/g, '_')}_${lastPonReportMeta.portLabel.replace(/\s+/g, '_')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`📸 Foto redaman (${rows.length} ONU) berhasil diunduh (.png)!`, 'success');
  }, 'image/png');
}

function formatRxPowerBadge(rxVal, status, onuName = '', ponPort = '') {
  const cleanName = String(onuName || 'ONU').replace(/'/g, '');
  const cleanPon = String(ponPort || '-').replace(/'/g, '');
  if (/offline|down|los/i.test(String(status || ''))) {
    const copyLine = `${cleanPon} | ${cleanName} | LOS / Offline`;
    const copyBtn = `<button type="button" onclick="copyRedamanText('${copyLine}', 'Info ${escapeHtml(cleanName)}')" title="Salin PON, Nama & Redaman" class="ml-1.5 px-1.5 py-0.5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-700 transition-colors">📋</button>`;
    return `<span class="px-2 py-0.5 text-[10px] font-bold bg-slate-200 text-slate-700 border border-slate-400">⚫ LOS / Offline</span>${copyBtn}`;
  }
  const rx = parseFloat(rxVal);
  if (isNaN(rx)) {
    return '<span class="px-2 py-0.5 text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-300">—</span>';
  }
  const rxStr = `${rx.toFixed(2)} dBm`;
  const copyLine = `${cleanPon} | ${cleanName} | ${rxStr}`;
  const copyBtn = `<button type="button" onclick="copyRedamanText('${copyLine}', 'Redaman ${escapeHtml(cleanName)}')" title="Salin PON, Nama & Redaman" class="ml-1.5 px-1.5 py-0.5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-700 transition-colors">📋</button>`;
  if (rx >= -24) {
    return `<span class="px-2 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-300">🟢 ${rxStr} (Normal)</span>${copyBtn}`;
  }
  if (rx >= -27) {
    return `<span class="px-2 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">🟡 ${rxStr} (Waspada)</span>${copyBtn}`;
  }
  return `<span class="px-2 py-0.5 text-[10px] font-bold bg-red-100 text-coral border border-red-300">🔴 ${rxStr} (Tinggi)</span>${copyBtn}`;
}

function switchOltSubTab(tab, preselectOltId = '') {
  activeOltSubTab = tab;
  ['all', 'pon', 'list'].forEach(t => {
    const panel = document.getElementById(`oltSubTab-${t}`);
    const btn = document.getElementById(`oltTabBtn-${t}`);
    if (panel) panel.classList.toggle('hidden', t !== tab);
    if (btn) {
      btn.classList.toggle('bg-[#3978E8]', t === tab);
      btn.classList.toggle('text-white', t === tab);
      btn.classList.toggle('shadow-sm', t === tab);
      btn.classList.toggle('bg-white', t !== tab);
      btn.classList.toggle('text-ink', t !== tab);
    }
  });

  if (tab === 'pon') {
    renderOltList();
    const sel = document.getElementById('ponCheckOltSelect');
    if (sel) {
      if (preselectOltId) sel.value = preselectOltId;
      onPonCheckOltChange();
      const targetOlt = OLT_LIST.find(o => o.id === sel.value);
      if (targetOlt && getOltOnuList(targetOlt).length === 0 && targetOlt.status !== 'checking') {
        syncOltDevice(targetOlt.id);
      }
    }
  } else {
    renderOltList();
  }
  lucide.createIcons();
  scheduleSupabaseSync();
}

function renderOltAllView(visibleOlts) {
  const tbody = document.getElementById('oltAllTableBody');
  const activeCount = visibleOlts.filter(o => o.status === 'active').length;
  const downCount = visibleOlts.filter(o => o.status !== 'active' && o.status !== 'checking').length;
  const totalOnus = visibleOlts.reduce((sum, o) => sum + getOltOnuList(o).length, 0);

  const kpiTotal = document.getElementById('oltKpiTotal');
  const kpiActive = document.getElementById('oltKpiActive');
  const kpiDown = document.getElementById('oltKpiDown');
  const kpiOnus = document.getElementById('oltKpiOnus');
  if (kpiTotal) kpiTotal.textContent = String(visibleOlts.length);
  if (kpiActive) kpiActive.textContent = String(activeCount);
  if (kpiDown) kpiDown.textContent = String(downCount);
  if (kpiOnus) kpiOnus.textContent = String(totalOnus);

  const tabAll = document.getElementById('oltTabAllCount');
  const tabPon = document.getElementById('oltTabPonCount');
  const tabList = document.getElementById('oltTabListCount');
  if (tabAll) tabAll.textContent = String(visibleOlts.length);
  if (tabPon) tabPon.textContent = String(totalOnus);
  if (tabList) tabList.textContent = String(visibleOlts.length);

  if (!tbody) return;
  if (visibleOlts.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-xs text-slate-500">Belum ada OLT terdaftar. Tambahkan di menu <b>OLT List</b>.</td></tr>`;
    return;
  }

  tbody.innerHTML = visibleOlts.map(olt => {
    const port = olt.port || 80;
    const maskedEndpoint = isAdminRole() ? `${escapeHtml(olt.ip)}:${port}` : '***.***.***.***';
    const webScheme = Number(port) === 443 || Number(port) === 8443 ? 'https' : 'http';
    const remoteUrl = `${webScheme}://${encodeURIComponent(olt.ip)}:${port}`;
    const onuCount = getOltOnuList(olt).length;

    return `
      <tr class="hover:bg-slate-50">
        <td class="p-3">
          <div class="font-display font-bold text-ink">${escapeHtml(olt.name)}</div>
          <div class="text-[11px] text-slate-500">${escapeHtml(olt.brand)} • ${escapeHtml(olt.model)}</div>
        </td>
        <td class="p-3 font-mono text-[11px]">
          <div class="font-bold text-ink">${maskedEndpoint}</div>
          <div class="text-slate-500">${escapeHtml(olt.protocol)}</div>
        </td>
        <td class="p-3 font-semibold">${escapeHtml(olt.area)}</td>
        <td class="p-3 font-mono text-[11px]">
          <div><b>${olt.ponCount || 2} PON</b> • <b>${onuCount}</b> ONU</div>
          <div class="text-[10px] text-slate-400">Sync: ${escapeHtml(olt.lastSync || '—')}</div>
        </td>
        <td class="p-3">${formatOltStatusBadge(olt)}</td>
        <td class="p-3 text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-1">
            <button onclick="switchOltSubTab('pon', '${escapeHtml(olt.id)}')" class="px-2.5 py-1 border border-slate-200 bg-butter hover:bg-yellow-300 text-[11px] font-bold">📊 Cek PON</button>
            <button onclick="syncOltDevice('${escapeHtml(olt.id)}')" class="px-2.5 py-1 border border-slate-200 bg-limepop hover:bg-[#2563EB] text-white text-[11px] font-bold">🔄 Sync</button>
            ${isAdminRole() ? `<a href="${remoteUrl}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 border border-slate-200 bg-sky-50 hover:bg-sky-100 text-cobalt text-[11px] font-bold">🌐 Web</a>` : ''}
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function selectPonFilterPort(portLabel) {
  const portSel = document.getElementById('ponCheckPortSelect');
  if (!portSel) return;
  portSel.value = portSel.value === portLabel ? '' : portLabel;
  renderOltPonCheckView();
}

function onPonCheckOltChange() {
  const portSel = document.getElementById('ponCheckPortSelect');
  if (portSel) portSel.value = '';
  renderOltPonCheckView();
}

function populatePonCheckSelectors(visibleOlts) {
  const oltSel = document.getElementById('ponCheckOltSelect');
  const portSel = document.getElementById('ponCheckPortSelect');
  if (!oltSel) return null;

  const prevOlt = oltSel.value;
  oltSel.innerHTML = visibleOlts.length
    ? visibleOlts.map(o => `<option value="${escapeHtml(o.id)}">${escapeHtml(o.name)} (${escapeHtml(o.brand)} • ${o.ponCount || 2} PON)</option>`).join('')
    : '<option value="">-- Tidak ada OLT --</option>';

  if (prevOlt && visibleOlts.some(o => o.id === prevOlt)) {
    oltSel.value = prevOlt;
  } else if (visibleOlts.length > 0) {
    oltSel.value = visibleOlts[0].id;
  }

  const selectedOlt = visibleOlts.find(o => o.id === oltSel.value) || null;
  if (portSel) {
    const prevPort = portSel.value || '';
    const ponCount = selectedOlt ? parseInt(selectedOlt.ponCount || 2, 10) : 2;
    const ponPorts = new Set();
    for (let i = 1; i <= ponCount; i++) ponPorts.add(`PON ${i}`);
    if (selectedOlt) {
      getOltOnuList(selectedOlt).forEach(o => { if (o.ponPort) ponPorts.add(o.ponPort); });
    }
    const ponDescs = (selectedOlt && selectedOlt.ponDescriptions) || {};
    portSel.innerHTML = '<option value="">-- Pilih Port PON --</option><option value="ALL">Tampilkan Semua PON</option>' +
      Array.from(ponPorts).map(p => {
        const desc = ponDescs[p] ? ` — ${ponDescs[p]}` : '';
        return `<option value="${escapeHtml(p)}">${escapeHtml(p)}${escapeHtml(desc)}</option>`;
      }).join('');
    portSel.value = (prevPort === 'ALL' || ponPorts.has(prevPort)) ? prevPort : '';
  }
  return selectedOlt;
}

function renderOltPonCheckView(visibleOlts = getVisibleOlts()) {
  const summaryGrid = document.getElementById('ponSummaryGrid');
  const tbody = document.getElementById('ponOnuTableBody');
  const titleEl = document.getElementById('ponCheckTableTitle');
  const metaEl = document.getElementById('ponCheckMetaLabel');
  if (!summaryGrid || !tbody) return;

  const selectedOlt = populatePonCheckSelectors(visibleOlts);
  if (!selectedOlt) {
    lastFilteredPonOnus = [];
    summaryGrid.innerHTML = '<div class="col-span-full p-4 bg-white border border-slate-200 text-xs text-slate-500">Belum ada OLT terdaftar.</div>';
    tbody.innerHTML = '<tr><td colspan="6" class="p-6 text-center text-xs text-slate-500">Tidak ada data PON.</td></tr>';
    return;
  }

  const onus = getOltOnuList(selectedOlt);
  const selectedPort = document.getElementById('ponCheckPortSelect')?.value || '';
  const rxFilter = document.getElementById('ponCheckRxFilter')?.value || 'ALL';
  const q = (document.getElementById('ponCheckSearch')?.value || '').trim().toLowerCase();

  if (!selectedPort) {
    lastFilteredPonOnus = [];
    lastPonReportMeta = { oltName: selectedOlt.name, portLabel: 'Pilih Port PON', lastSync: selectedOlt.lastSync || '—' };
    if (titleEl) titleEl.textContent = `Redaman PON — ${selectedOlt.name}`;
    if (metaEl) metaEl.textContent = `Total tersinkron: ${onus.length} ONU • Pilih Port PON di poin 2`;
    summaryGrid.innerHTML = `<div class="col-span-full p-5 rounded-2xl bg-white border border-slate-200 text-center text-xs text-slate-600">Silakan pilih port pada <b>2. Pilih Port PON</b> di atas (bisa pilih <b>Tampilkan Semua PON</b> atau port PON tertentu saja).</div>`;
    tbody.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-xs text-slate-500">Pilih <b>Port PON</b> terlebih dahulu pada poin <b>2. Pilih Port PON</b> untuk menampilkan daftar pelanggan/ONU dan redamannya.</td></tr>`;
    return;
  }

  // Ringkasan per port PON sesuai pilihan
  const ponCount = parseInt(selectedOlt.ponCount || 2, 10);
  const ponBuckets = [];
  const seenPon = new Set();
  if (selectedPort === 'ALL') {
    for (let i = 1; i <= ponCount; i++) seenPon.add(`PON ${i}`);
    onus.forEach(o => { if (o.ponPort) seenPon.add(o.ponPort); });
  } else {
    seenPon.add(selectedPort);
  }

  seenPon.forEach(ponLabel => {
    const items = onus.filter(o => (o.ponPort || 'PON 1') === ponLabel);
    const onlineItems = items.filter(o => !/offline|down|los/i.test(String(o.status || '')));
    const rxValues = onlineItems.map(o => parseFloat(o.rxPowerDbm)).filter(v => !isNaN(v));
    const avgRx = rxValues.length ? (rxValues.reduce((a, b) => a + b, 0) / rxValues.length).toFixed(2) : null;
    const minRx = rxValues.length ? Math.min(...rxValues).toFixed(2) : null;
    const warnCritCount = rxValues.filter(v => v < -24).length;
    ponBuckets.push({ ponLabel, total: items.length, online: onlineItems.length, offline: items.length - onlineItems.length, avgRx, minRx, warnCritCount });
  });

  const ponDescs = selectedOlt.ponDescriptions || {};
  summaryGrid.innerHTML = ponBuckets.map(b => {
    const isActive = selectedPort === b.ponLabel;
    const desc = ponDescs[b.ponLabel] || '';
    return `
      <div onclick="selectPonFilterPort('${escapeHtml(b.ponLabel)}')" class="cursor-pointer text-left p-4 rounded-2xl border border-slate-200 transition-all ${isActive ? 'bg-sky-50/70 border-[#3978E8]' : 'bg-white hover:bg-slate-50'}">
        <div class="flex items-center justify-between mb-1.5 gap-2">
          <span class="font-display font-bold text-sm text-ink">${escapeHtml(b.ponLabel)}</span>
          <span class="font-mono text-[10px] font-bold px-2 py-0.5 rounded-md border border-slate-200 ${b.total > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}">${b.online}/${b.total} Online</span>
        </div>
        <div class="mb-2.5 flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
          <span class="text-[11px] font-medium ${desc ? 'text-[#1E293B]' : 'text-slate-400 italic'} truncate" title="${escapeHtml(desc || 'Belum ada keterangan wilayah')}">📍 ${escapeHtml(desc || 'Belum ada keterangan wilayah')}</span>
          <button type="button" onclick="event.stopPropagation(); openEditPonDescModal('${escapeHtml(selectedOlt.id)}', '${escapeHtml(b.ponLabel)}')" title="Edit deskripsi wilayah PON" class="px-1.5 py-0.5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-700 shrink-0">✏️ Ket</button>
        </div>
        <div class="grid grid-cols-2 gap-2 text-[11px] font-mono">
          <div class="p-2 rounded-lg bg-slate-50 border border-slate-200">
            <div class="text-[10px] text-slate-400">Rata-rata Rx</div>
            <div class="font-bold text-cobalt">${b.avgRx !== null ? `${b.avgRx} dBm` : '—'}</div>
          </div>
          <div class="p-2 rounded-lg bg-slate-50 border border-slate-200">
            <div class="text-[10px] text-slate-400">Terlemah</div>
            <div class="font-bold ${b.minRx !== null && parseFloat(b.minRx) < -27 ? 'text-coral' : 'text-ink'}">${b.minRx !== null ? `${b.minRx} dBm` : '—'}</div>
          </div>
        </div>
        <div class="mt-2 text-[10px] font-mono text-slate-500 flex justify-between">
          <span>Offline: <b>${b.offline}</b></span>
          <span>Rx &lt; -24 dBm: <b class="${b.warnCritCount > 0 ? 'text-amber-700' : ''}">${b.warnCritCount}</b></span>
        </div>
      </div>
    `;
  }).join('');

  // Filter tabel ONU per PON
  const filtered = onus.filter(o => {
    if (selectedPort !== 'ALL' && o.ponPort !== selectedPort) return false;
    const isOff = /offline|down|los/i.test(String(o.status || ''));
    const rx = parseFloat(o.rxPowerDbm);
    if (rxFilter === 'offline' && !isOff) return false;
    if (rxFilter === 'normal' && (isOff || isNaN(rx) || rx < -24)) return false;
    if (rxFilter === 'warning' && (isOff || isNaN(rx) || rx >= -24 || rx < -27)) return false;
    if (rxFilter === 'critical' && (isOff || isNaN(rx) || rx >= -27)) return false;
    if (q) {
      const hay = `${o.onuId || ''} ${o.code || ''} ${o.name || ''} ${o.mac || ''} ${o.ponPort || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  lastFilteredPonOnus = filtered;
  const selectedPonDesc = selectedPort !== 'ALL' && ponDescs[selectedPort] ? ` • ${ponDescs[selectedPort]}` : '';
  const portTitleLabel = selectedPort === 'ALL' ? 'Semua PON' : `${selectedPort}${selectedPonDesc}`;
  lastPonReportMeta = {
    oltName: selectedOlt.name,
    portLabel: portTitleLabel,
    lastSync: selectedOlt.lastSync || '—',
  };
  if (titleEl) titleEl.textContent = `Redaman PON — ${selectedOlt.name} (${portTitleLabel})`;
  if (metaEl) metaEl.textContent = `Menampilkan ${filtered.length} dari ${onus.length} ONU • Sync terakhir: ${selectedOlt.lastSync || '—'}`;

  if (filtered.length === 0) {
    const emptyMsg = onus.length === 0
      ? `Belum ada data ONU/redaman tersinkron di <b>${escapeHtml(selectedOlt.name)}</b>. Klik tombol <b>🔄 Sync PON</b> di atas.`
      : 'Tidak ada ONU yang cocok dengan filter PON / redaman / pencarian.';
    tbody.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-xs text-slate-500">${emptyMsg}</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(o => {
    const isOff = /offline|down|los/i.test(String(o.status || ''));
    const onuKey = String(o.mac || o.onuId || '').trim();
    return `
      <tr class="hover:bg-slate-50">
        <td class="p-3 font-mono font-bold text-cobalt whitespace-nowrap">${escapeHtml(o.onuId || '-')}</td>
        <td class="p-3">
          <div class="flex items-center gap-1.5">
            <span class="font-bold text-ink">${escapeHtml(o.name || '-')}</span>
            <button type="button" onclick="openEditOnuSystemModal('${escapeHtml(selectedOlt.id)}', '${escapeHtml(onuKey)}')" title="Edit Nama di Sistem" class="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 border border-slate-200 text-[10px] font-semibold text-slate-700">✏️</button>
          </div>
          <div class="text-[10px] font-mono text-slate-500">${escapeHtml(o.code || '-')}</div>
        </td>
        <td class="p-3 font-mono font-bold whitespace-nowrap">${escapeHtml(o.ponPort || '-')}</td>
        <td class="p-3 font-mono text-[11px] whitespace-nowrap">${escapeHtml(o.mac || '-')}</td>
        <td class="p-3 whitespace-nowrap">
          <span class="px-2 py-0.5 text-[10px] font-bold border ${isOff ? 'bg-red-100 text-coral border-red-300' : 'bg-emerald-100 text-emerald-700 border-emerald-300'}">${isOff ? 'Offline' : 'Online'}</span>
        </td>
        <td class="p-3 whitespace-nowrap">${formatRxPowerBadge(o.rxPowerDbm, o.status, o.name, o.ponPort)}</td>
      </tr>
    `;
  }).join('');
}

function openEditPonDescModal(oltId, ponLabel) {
  const olt = OLT_LIST.find(o => o.id === oltId);
  if (!olt) return;
  document.getElementById('editPonDescOltId').value = olt.id;
  document.getElementById('editPonDescPort').value = ponLabel;
  document.getElementById('editPonDescMeta').textContent = `${olt.name} • ${ponLabel}`;
  document.getElementById('editPonDescInput').value = (olt.ponDescriptions && olt.ponDescriptions[ponLabel]) || '';
  document.getElementById('editPonDescModal').classList.remove('hidden');
}

function closeEditPonDescModal() {
  document.getElementById('editPonDescModal')?.classList.add('hidden');
}

function saveEditPonDesc(e) {
  e.preventDefault();
  const oltId = document.getElementById('editPonDescOltId').value;
  const ponLabel = document.getElementById('editPonDescPort').value;
  const desc = document.getElementById('editPonDescInput').value.trim();
  const olt = OLT_LIST.find(o => o.id === oltId);
  if (!olt || !ponLabel) return;

  if (!olt.ponDescriptions) olt.ponDescriptions = {};
  if (desc) {
    olt.ponDescriptions[ponLabel] = desc;
  } else {
    delete olt.ponDescriptions[ponLabel];
  }
  saveOltList();
  renderOltList();
  closeEditPonDescModal();
  showToast(desc ? `Deskripsi ${ponLabel} disimpan: "${desc}" 📍` : `Deskripsi ${ponLabel} dikosongkan.`, 'success');
}

function applyOltOnuOverrides(olt, onus) {
  const overrides = (olt && olt.customOnuOverrides) || {};
  return (onus || []).map(o => {
    const key = String(o.mac || o.onuId || '').trim();
    const ov = overrides[key] || overrides[o.onuId] || null;
    if (!ov) return o;
    return {
      ...o,
      name: ov.name || o.name,
    };
  });
}

function openEditOnuSystemModal(oltId, onuKey) {
  const olt = OLT_LIST.find(o => o.id === oltId);
  if (!olt) return;
  const onu = getOltOnuList(olt).find(o => String(o.mac || o.onuId || '').trim() === onuKey);
  if (!onu) return;

  document.getElementById('editOnuSystemOltId').value = olt.id;
  document.getElementById('editOnuSystemKey').value = onuKey;
  document.getElementById('editOnuSystemMeta').textContent = `${olt.name} • ${onu.ponPort || '-'} • ${onu.mac || onu.onuId || '-'}`;
  document.getElementById('editOnuSystemName').value = onu.name || '';
  document.getElementById('editOnuSystemModal').classList.remove('hidden');
}

function closeEditOnuSystemModal() {
  document.getElementById('editOnuSystemModal')?.classList.add('hidden');
}

async function saveEditOnuSystem(e) {
  e.preventDefault();
  const oltId = document.getElementById('editOnuSystemOltId').value;
  const onuKey = document.getElementById('editOnuSystemKey').value;
  const newName = document.getElementById('editOnuSystemName').value.trim();
  if (!newName) return;

  const olt = OLT_LIST.find(o => o.id === oltId);
  if (!olt) return;
  if (!olt.customOnuOverrides) olt.customOnuOverrides = {};
  olt.customOnuOverrides[onuKey] = { name: newName };

  const target = (olt.onus || []).find(o => String(o.mac || o.onuId || '').trim() === onuKey);
  if (target) target.name = newName;

  const hiosoTarget = HIOSO_OLT_ONUS.find(o => String(o.mac || o.onuId || '').trim() === onuKey);
  if (hiosoTarget) hiosoTarget.name = newName;

  saveOltList();
  renderOltList();
  renderHiosoOnuOptions();
  closeEditOnuSystemModal();

  if (location.protocol.startsWith('http') && target) {
    showToast(`Nama di sistem diubah ke "${newName}". Mengirim update ke OLT ${olt.name}... ⏳`, 'info');
    try {
      const res = await fetch('/api/olt/rename-onu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ip: olt.ip,
          port: olt.port || 80,
          username: olt.username || '',
          password: olt.password || '',
          brand: olt.brand || '',
          protocol: olt.protocol || '',
          onuId: target.onuId || '',
          mac: target.mac || '',
          newName,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        showToast(data.reason || (data.appliedToOlt ? 'Nama berhasil diubah di OLT!' : 'Tersimpan di sistem.'), data.appliedToOlt ? 'success' : 'info');
        return;
      }
    } catch {}
  }
  showToast(`Nama di sistem diperbarui: ${newName} ✅`, 'success');
}

async function syncPonCheckOlt() {
  const oltId = document.getElementById('ponCheckOltSelect')?.value;
  if (!oltId) {
    showToast('Pilih perangkat OLT terlebih dahulu!', 'info');
    return;
  }
  await syncOltDevice(oltId);
}

function renderOltList() {
  const visibleOlts = getVisibleOlts();
  const inlineCard = document.getElementById('oltInlineAddCard');
  if (inlineCard) inlineCard.classList.toggle('hidden', currentRole === 'teknisi');

  renderOltAllView(visibleOlts);
  renderOltPonCheckView(visibleOlts);

  const grid = document.getElementById('oltGrid');
  if (!grid) return;

  if (visibleOlts.length === 0) {
    grid.innerHTML = `<div class="p-6 bg-white border border-slate-200 text-xs text-slate-500">Belum ada perangkat OLT terdaftar di area ini.</div>`;
    return;
  }

  grid.innerHTML = visibleOlts.map(olt => {
    const port = olt.port || 80;
    const maskedEndpoint = isAdminRole() ? `${escapeHtml(olt.ip)}:${port}` : '***.***.***.*** (Restricted)';
    const webScheme = Number(port) === 443 || Number(port) === 8443 ? 'https' : 'http';
    const remoteUrl = `${webScheme}://${encodeURIComponent(olt.ip)}:${port}`;
    const onuCount = getOltOnuList(olt).length;

    return `
      <div class="p-5 bg-white border border-slate-200 flex flex-col justify-between gap-4">
        <div class="space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div>
              <span class="inline-block px-2 py-0.5 text-[10px] font-mono font-bold bg-slate-50 text-cobalt border border-slate-200 mb-1">${escapeHtml(olt.brand).toUpperCase()} • ${olt.ponCount} PON • ${onuCount} ONU</span>
              <h3 class="font-display font-bold text-lg">${escapeHtml(olt.name)}</h3>
            </div>
            ${formatOltStatusBadge(olt)}
          </div>

          <div class="grid grid-cols-2 gap-2 text-xs">
            <div class="p-2.5 bg-slate-50 border border-slate-200">
              <div class="text-[10px] text-slate-400 font-semibold">Model</div>
              <div class="font-bold text-ink truncate" title="${escapeHtml(olt.model)}">${escapeHtml(olt.model)}</div>
            </div>
            <div class="p-2.5 bg-slate-50 border border-slate-200">
              <div class="text-[10px] text-slate-400 font-semibold">Web Remote (IP:Port)</div>
              <div class="font-mono font-bold text-ink truncate" title="${maskedEndpoint}">${maskedEndpoint}</div>
            </div>
          </div>

          <div class="text-[11px] font-mono text-slate-500 flex items-center justify-between">
            <span>📍 Area: <b>${escapeHtml(olt.area)}</b></span>
            <span>👤 ${isAdminRole() ? escapeHtml(olt.username || 'admin') : '***'} • ${escapeHtml(olt.protocol)}</span>
          </div>

          ${olt.notes ? `<p class="text-xs text-slate-600 bg-slate-50 p-2.5 border border-slate-200">${escapeHtml(olt.notes)}</p>` : ''}
          ${olt.lastError ? `<div class="text-[10px] font-mono text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 break-all">${escapeHtml(olt.lastError)}</div>` : ''}
          <div class="text-[10px] font-mono text-slate-400">Sinkronisasi terakhir: ${escapeHtml(olt.lastSync || '—')}</div>
        </div>

        <div class="flex flex-wrap gap-1.5">
          <button onclick="syncOltDevice('${escapeHtml(olt.id)}')" class="flex-1 py-2 px-3 bg-limepop hover:bg-[#2563EB] text-white border border-slate-200 font-bold text-xs flex items-center justify-center gap-1.5">
            🔄 Sync ONU
          </button>
          <button onclick="switchOltSubTab('pon', '${escapeHtml(olt.id)}')" title="Cek Redaman Per PON" class="py-2 px-2.5 bg-slate-50 hover:bg-butter text-cobalt border border-slate-200 font-bold text-xs">
            📊 PON
          </button>
          ${isAdminRole() ? `
            <a href="${remoteUrl}" target="_blank" rel="noopener noreferrer" title="Buka Web Remote OLT" class="py-2 px-2.5 bg-sky-50 hover:bg-sky-100 text-cobalt border border-slate-200 font-bold text-xs flex items-center justify-center">
              🌐 Web
            </a>
            <button onclick="openEditOltModal('${escapeHtml(olt.id)}')" title="Edit OLT" class="py-2 px-2.5 bg-butter hover:bg-yellow-300 text-ink border border-slate-200 font-bold text-xs">
              ✏️ Edit
            </button>
            <button onclick="deleteOltDevice('${escapeHtml(olt.id)}')" title="Hapus OLT" class="py-2 px-2.5 bg-red-50 hover:bg-red-100 text-coral border border-slate-200 font-bold text-xs">
              🗑️
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');

  lucide.createIcons();
  scheduleSupabaseSync();
}

const OLT_VENDOR_PRESETS = {
  Hioso: { model: 'HA7302CST v7.79 (EPON 2-PON)', port: '80', ponCount: '2', protocol: 'HTTP Web' },
  HSGQ: { model: 'HSGQ-XE08ID (EPON 8-PON)', port: '23', ponCount: '8', protocol: 'SNMP / Telnet CLI' },
  'C-Data': { model: 'C-Data FD1608S (GPON)', port: '80', ponCount: '8', protocol: 'HTTP Web' },
  ZTE: { model: 'ZTE ZXA10 C320 (GPON)', port: '23', ponCount: '16', protocol: 'SNMP / Telnet CLI' },
  Huawei: { model: 'Huawei MA5608T', port: '443', ponCount: '8', protocol: 'SNMP v2c/v3' },
  FiberHome: { model: 'FiberHome AN5516-06', port: '80', ponCount: '16', protocol: 'SNMP v2c/v3' },
  VSOL: { model: 'V-SOL V1600D4 (EPON 4-PON)', port: '80', ponCount: '4', protocol: 'HTTP Web' },
  Lainnya: { model: 'Generic Web / SNMP OLT', port: '80', ponCount: '4', protocol: 'HTTP Web' },
};

function applyOltBrandPreset(prefix) {
  const brand = document.getElementById(`${prefix}Brand`)?.value;
  const preset = OLT_VENDOR_PRESETS[brand];
  if (!preset) return;
  document.getElementById(`${prefix}Model`).value = preset.model;
  document.getElementById(`${prefix}Port`).value = preset.port;
  document.getElementById(`${prefix}PonCount`).value = preset.ponCount;
  document.getElementById(`${prefix}Protocol`).value = preset.protocol;
}

function onOltBrandChange() {
  if (document.getElementById('editOltId')?.value) return;
  applyOltBrandPreset('newOlt');
}

function onInlineOltBrandChange() {
  applyOltBrandPreset('inlineOlt');
}

function openAddOltModal() {
  if (currentRole === 'teknisi') {
    showToast('Akses ditolak (403): Hanya Supervisor yang dapat menambahkan perangkat OLT 🔒', 'info');
    return;
  }
  document.getElementById('editOltId').value = '';
  document.getElementById('oltModalTitle').textContent = 'Tambah Perangkat OLT';
  document.getElementById('oltModalSubmitBtn').textContent = 'Simpan & Cek Status OLT 🖥️';
  document.getElementById('newOltName').value = '';
  document.getElementById('newOltBrand').value = 'Hioso';
  onOltBrandChange();
  document.getElementById('newOltIp').value = '';
  document.getElementById('newOltUsername').value = 'admin';
  document.getElementById('newOltPassword').value = '';
  document.getElementById('newOltArea').value = 'Kebumen Kota';
  document.getElementById('newOltNotes').value = '';
  const prev = document.getElementById('newOltStatusPreview');
  if (prev) {
    prev.textContent = 'Otomatis dicek saat simpan';
    prev.className = 'flex-1 px-3 py-2 bg-slate-100 border-2 border-slate-200 text-xs font-mono font-bold text-slate-600';
  }
  document.getElementById('addOltModal').classList.remove('hidden');
  lucide.createIcons();
  scheduleSupabaseSync();
}

function openEditOltModal(oltId) {
  if (currentRole === 'teknisi') {
    showToast('Akses ditolak (403): Hanya Supervisor yang dapat mengedit perangkat OLT 🔒', 'info');
    return;
  }
  const olt = OLT_LIST.find(o => o.id === oltId);
  if (!olt) return;

  document.getElementById('editOltId').value = olt.id;
  document.getElementById('oltModalTitle').textContent = `Edit OLT: ${olt.name}`;
  document.getElementById('oltModalSubmitBtn').textContent = 'Simpan & Cek Status OLT ✅';
  document.getElementById('newOltName').value = olt.name || '';
  document.getElementById('newOltBrand').value = olt.brand || 'Hioso';
  document.getElementById('newOltModel').value = olt.model || '';
  document.getElementById('newOltPonCount').value = String(olt.ponCount || 2);
  document.getElementById('newOltIp').value = olt.ip || '';
  document.getElementById('newOltPort').value = olt.port || 80;
  document.getElementById('newOltUsername').value = olt.username || 'admin';
  document.getElementById('newOltPassword').value = olt.password || '';
  document.getElementById('newOltArea').value = olt.area || 'Kebumen Kota';
  document.getElementById('newOltProtocol').value = olt.protocol || 'HTTP Web / Telnet';
  document.getElementById('newOltNotes').value = olt.notes || '';
  const prev = document.getElementById('newOltStatusPreview');
  if (prev) {
    prev.textContent = olt.status === 'active' ? `🟢 AKTIF (${olt.latencyMs || '?'}ms)` : `🔴 OFFLINE (${olt.lastError || 'Unreachable'})`;
    prev.className = olt.status === 'active'
      ? 'flex-1 px-3 py-2 bg-emerald-50 border-2 border-emerald-300 text-xs font-mono font-bold text-emerald-700'
      : 'flex-1 px-3 py-2 bg-red-50 border-2 border-red-300 text-xs font-mono font-bold text-coral';
  }
  document.getElementById('addOltModal').classList.remove('hidden');
  lucide.createIcons();
  scheduleSupabaseSync();
}

function closeAddOltModal() {
  document.getElementById('addOltModal').classList.add('hidden');
}

async function probeOltRealtime(ip, port, username = '', password = '', ponCount = 2, brand = 'Hioso', protocol = 'HTTP Web / Telnet') {
  const cleanIp = String(ip || '').trim();
  const cleanPort = parseInt(port || 80, 10);
  if (!cleanIp || isNaN(cleanPort)) {
    return { online: false, authenticated: false, latencyMs: 0, reason: 'IP/Port invalid', onus: [] };
  }

  // 1. Jika dijalankan melalui server.js / Vercel API, lakukan real TCP/Telnet + HTTP Auth & Multi-vendor ONU parse
  if (location.protocol.startsWith('http')) {
    try {
      const res = await fetch('/api/olt/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip: cleanIp, port: cleanPort, username, password, ponCount, brand, protocol })
      });
      if (res.ok) {
        const data = await res.json();
        return { ...data, viaApi: true };
      }
      if (res.status !== 404 && res.status !== 405) {
        let errReason = `API Error (${res.status})`;
        try {
          const errJson = await res.json();
          if (errJson && errJson.reason) errReason = errJson.reason;
        } catch {}
        return { online: false, authenticated: false, viaApi: true, latencyMs: 0, reason: errReason, onus: [] };
      }
    } catch {}
  }

  // 2. Fallback langsung dari browser: fetch no-cors dengan timeout 2.5 detik
  const scheme = (cleanPort === 443 || cleanPort === 8443) ? 'https' : 'http';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  const start = Date.now();
  try {
    await fetch(`${scheme}://${cleanIp}:${cleanPort}/`, {
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal
    });
    clearTimeout(timer);
    return {
      online: true,
      authenticated: true,
      viaApi: false,
      latencyMs: Date.now() - start,
      reason: 'Mode browser (tanpa server.js: buka via http://localhost:3005 untuk tarik ONU)',
      onus: []
    };
  } catch (err) {
    clearTimeout(timer);
    const reason = err.name === 'AbortError' ? 'Timeout' : 'Unreachable';
    return { online: false, authenticated: false, viaApi: false, latencyMs: Date.now() - start, reason, onus: [] };
  }
}

async function runOltConnectionTest(prefix) {
  const ip = document.getElementById(`${prefix}Ip`).value.trim();
  const port = document.getElementById(`${prefix}Port`).value.trim() || '80';
  const username = document.getElementById(`${prefix}Username`).value.trim();
  const password = document.getElementById(`${prefix}Password`).value;
  const ponCount = parseInt(document.getElementById(`${prefix}PonCount`).value, 10) || 2;
  const brand = document.getElementById(`${prefix}Brand`).value;
  const protocol = document.getElementById(`${prefix}Protocol`).value;
  const prev = document.getElementById(`${prefix}StatusPreview`);
  if (!ip) {
    showToast('Masukkan IP Address / Host OLT terlebih dahulu!', 'info');
    return;
  }
  prev.textContent = `⏳ Mengecek ${brand} (${ip}:${port})...`;
  prev.className = 'flex-1 px-2.5 py-2 bg-slate-100 border border-slate-200 text-[11px] font-mono font-bold text-slate-600 truncate';

  const result = await probeOltRealtime(ip, port, username, password, ponCount, brand, protocol);
  if (result.online && result.authenticated === false) {
    prev.textContent = `🔐 AUTH GAGAL (${result.reason})`;
    prev.className = 'flex-1 px-2.5 py-2 bg-amber-50 border border-amber-300 text-[11px] font-mono font-bold text-amber-800 truncate';
  } else if (result.online) {
    const onuCount = result.onus ? result.onus.length : 0;
    const onuInfo = onuCount > 0 ? ` • ${onuCount} ONU` : (result.viaApi === false ? ' • Tanpa API Server (0 ONU)' : ' • 0 ONU');
    prev.textContent = `🟢 AKTIF (${result.latencyMs}ms${onuInfo})`;
    prev.className = onuCount > 0
      ? 'flex-1 px-2.5 py-2 bg-emerald-50 border border-emerald-300 text-[11px] font-mono font-bold text-emerald-700 truncate'
      : 'flex-1 px-2.5 py-2 bg-amber-50 border border-amber-300 text-[11px] font-mono font-bold text-amber-800 truncate';
  } else {
    prev.textContent = `🔴 OFFLINE (${result.reason})`;
    prev.className = 'flex-1 px-2.5 py-2 bg-red-50 border border-red-300 text-[11px] font-mono font-bold text-coral truncate';
  }
}

function testOltConnectionInModal() {
  return runOltConnectionTest('newOlt');
}

function testInlineOltConnection() {
  return runOltConnectionTest('inlineOlt');
}

async function submitOltFormByPrefix(prefix, editId = '', submitBtnId = 'oltModalSubmitBtn', isModal = true) {
  if (currentRole === 'teknisi') {
    showToast('Akses ditolak (403): Hanya Supervisor yang dapat menambahkan/mengedit OLT 🔒', 'info');
    return;
  }

  const name = document.getElementById(`${prefix}Name`).value.trim().toUpperCase();
  const brand = document.getElementById(`${prefix}Brand`).value;
  const model = document.getElementById(`${prefix}Model`).value.trim();
  const ponCount = parseInt(document.getElementById(`${prefix}PonCount`).value, 10) || 2;
  const ip = document.getElementById(`${prefix}Ip`).value.trim();
  const port = parseInt(document.getElementById(`${prefix}Port`).value, 10) || 80;
  const username = document.getElementById(`${prefix}Username`).value.trim();
  const password = document.getElementById(`${prefix}Password`).value;
  const area = document.getElementById(`${prefix}Area`).value.trim();
  const protocol = document.getElementById(`${prefix}Protocol`).value;
  const notes = document.getElementById(`${prefix}Notes`).value.trim();

  const submitBtn = document.getElementById(submitBtnId);
  const prevBtnText = submitBtn.textContent;
  submitBtn.disabled = true;
  submitBtn.textContent = `⏳ Cek ${ip}:${port}...`;

  const probe = await probeOltRealtime(ip, port, username, password, ponCount, brand, protocol);
  const status = !probe.online ? 'offline' : (probe.authenticated === false ? 'auth_failed' : 'active');
  const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  if (probe.online && probe.onus && probe.onus.length > 0) {
    HIOSO_OLT_ONUS.length = 0;
    probe.onus.forEach(o => HIOSO_OLT_ONUS.push(o));
    renderHiosoOnuOptions();
  }

  submitBtn.disabled = false;
  submitBtn.textContent = prevBtnText;

  if (editId) {
    const existing = OLT_LIST.find(o => o.id === editId);
    if (existing) {
      Object.assign(existing, {
        name, brand, model, ponCount, ip, port, username, password, area, protocol, status, notes,
        latencyMs: probe.latencyMs,
        lastError: status === 'active' ? '' : probe.reason,
        lastSync: nowStr,
        ...(probe.online && probe.onus && probe.onus.length > 0 ? { onus: applyOltOnuOverrides(existing, probe.onus) } : {})
      });
      saveOltList();
      AUDIT_LOGS.unshift({
        ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
        actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
        action: 'olt.update',
        obj: name,
        summary: `Edit OLT ${name} (${ip}:${port} • Status: ${status.toUpperCase()})`
      });
      saveApprovalsAndAudit();
      renderOltList();
      renderAuditLogs();
      if (isModal) closeAddOltModal();
      showToast(`OLT ${name} diperbarui — ${status === 'active' ? `AKTIF (${probe.latencyMs}ms) 🟢` : probe.reason}`, status === 'active' ? 'success' : 'info');
      return;
    }
  }

  const newOlt = {
    id: `olt-${Date.now()}`,
    name,
    brand,
    model,
    ponCount,
    ip,
    port,
    username,
    password,
    area,
    protocol,
    status,
    latencyMs: probe.latencyMs,
    lastError: status === 'active' ? '' : probe.reason,
    notes,
    lastSync: nowStr,
    onus: (probe.online && probe.onus && probe.onus.length > 0) ? probe.onus : []
  };

  OLT_LIST.unshift(newOlt);
  saveOltList();

  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
    action: 'olt.create',
    obj: name,
    summary: `Tambah OLT ${brand} ${model} (${ip}:${port} • Status: ${status.toUpperCase()})`
  });
  saveApprovalsAndAudit();

  renderOltList();
  renderAuditLogs();
  if (isModal) {
    closeAddOltModal();
  } else {
    document.getElementById('inlineOltName').value = '';
    document.getElementById('inlineOltIp').value = '';
    document.getElementById('inlineOltPassword').value = '';
    document.getElementById('inlineOltNotes').value = '';
  }
  showToast(`OLT ${name} ditambahkan — ${status === 'active' ? `AKTIF (${probe.latencyMs}ms) 🟢` : probe.reason}`, status === 'active' ? 'success' : 'info');
}

function handleAddOltSubmit(e) {
  e.preventDefault();
  const editId = document.getElementById('editOltId').value;
  return submitOltFormByPrefix('newOlt', editId, 'oltModalSubmitBtn', true);
}

function handleInlineOltSubmit(e) {
  e.preventDefault();
  return submitOltFormByPrefix('inlineOlt', '', 'inlineOltSubmitBtn', false);
}

async function syncOltDevice(oltId) {
  const olt = OLT_LIST.find(o => o.id === oltId);
  if (!olt) return;

  olt.status = 'checking';
  renderOltList();

  const probe = await probeOltRealtime(olt.ip, olt.port || 80, olt.username || '', olt.password || '', olt.ponCount || 2, olt.brand || 'Hioso', olt.protocol || '');
  olt.status = !probe.online ? 'offline' : (probe.authenticated === false ? 'auth_failed' : 'active');
  olt.latencyMs = probe.latencyMs;
  olt.lastError = olt.status === 'active'
    ? (probe.viaApi === false ? probe.reason : (probe.onus?.length ? '' : `0 ONU (${probe.debug?.mode || 'api'}${probe.debug?.snippet ? `: ${probe.debug.snippet.slice(0, 80)}` : ''})`))
    : probe.reason;
  olt.lastSync = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  if (olt.status === 'active' && probe.onus && probe.onus.length > 0) {
    const mergedOnus = applyOltOnuOverrides(olt, probe.onus);
    olt.onus = mergedOnus;
    HIOSO_OLT_ONUS.length = 0;
    mergedOnus.forEach(o => HIOSO_OLT_ONUS.push(o));
    renderHiosoOnuOptions();
  }
  saveOltList();
  renderOltList();
  if (olt.status === 'active' && probe.viaApi === false) {
    showToast(`${olt.name}: ${probe.reason}`, 'info');
  } else {
    const extraInfo = (olt.status === 'active' && !probe.onus?.length && olt.lastError) ? ` — ${olt.lastError}` : '';
    showToast(`${olt.name}: ${olt.status === 'active' ? `🟢 AKTIF (${probe.latencyMs}ms • ${probe.onus?.length || 0} ONU disinkronkan${extraInfo})` : probe.reason}`, olt.status === 'active' && probe.onus?.length ? 'success' : 'info');
  }
}

async function checkAllOltsRealtime(notify = true) {
  for (const olt of OLT_LIST) {
    olt.status = 'checking';
  }
  renderOltList();

  let fallbackUsed = false;
  let totalSyncedOnus = 0;
  await Promise.all(OLT_LIST.map(async (olt) => {
    const probe = await probeOltRealtime(olt.ip, olt.port || 80, olt.username || '', olt.password || '', olt.ponCount || 2, olt.brand || 'Hioso', olt.protocol || '');
    if (probe.viaApi === false && probe.online) fallbackUsed = true;
    olt.status = !probe.online ? 'offline' : (probe.authenticated === false ? 'auth_failed' : 'active');
    olt.latencyMs = probe.latencyMs;
    olt.lastError = olt.status === 'active'
      ? (probe.viaApi === false ? probe.reason : (probe.onus?.length ? '' : `0 ONU (${probe.debug?.mode || 'api'}${probe.debug?.snippet ? `: ${probe.debug.snippet.slice(0, 80)}` : ''})`))
      : probe.reason;
    olt.lastSync = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (olt.status === 'active' && probe.onus && probe.onus.length > 0) {
      const mergedOnus = applyOltOnuOverrides(olt, probe.onus);
      olt.onus = mergedOnus;
      totalSyncedOnus += mergedOnus.length;
      HIOSO_OLT_ONUS.length = 0;
      mergedOnus.forEach(o => HIOSO_OLT_ONUS.push(o));
    }
  }));

  saveOltList();
  renderOltList();
  if (notify) {
    const activeCount = OLT_LIST.filter(o => o.status === 'active').length;
    if (fallbackUsed) {
      showToast(`⚠️ ${activeCount} Aktif tapi mode browser tanpa server.js — buka via http://localhost:3005 (START_ISP_MAPS.bat) untuk sinkron ONU!`, 'info');
    } else {
      showToast(`Cek selesai: ${activeCount} Aktif, ${OLT_LIST.length - activeCount} Offline/Auth Gagal • ${totalSyncedOnus} ONU tersinkron 📡`, totalSyncedOnus > 0 ? 'success' : 'info');
    }
  }
}

function deleteOltDevice(oltId) {
  if (currentRole === 'teknisi') return;
  const olt = OLT_LIST.find(o => o.id === oltId);
  if (!olt) return;
  if (!confirm(`Hapus perangkat OLT "${olt.name}"?`)) return;

  OLT_LIST = OLT_LIST.filter(o => o.id !== oltId);
  saveOltList();
  AUDIT_LOGS.unshift({
    ts: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    actor: document.getElementById('userNameLabel')?.textContent?.toLowerCase() || 'barada',
    action: 'olt.delete',
    obj: olt.name,
    summary: `Hapus perangkat OLT ${olt.name}`
  });
  saveApprovalsAndAudit();
  renderOltList();
  renderAuditLogs();
  showToast(`OLT ${olt.name} dihapus.`, 'info');
}
