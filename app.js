import {
  PROVINCE_PREFIXES,
  getLocalDateStr,
  shiftDateStr,
  formatDateMeta,
  formatTimeStr,
  normalizePlate,
  extractPlateFromText,
  isValidPlate,
  isNewEnergyPlate,
  splitPlateDisplay,
  sanitizeFee,
  loadState,
  saveState,
  requestPersistentStorage,
  updateSettings,
  addVehicle,
  updateVehicle,
  togglePinVehicle,
  toggleArchiveVehicle,
  deleteVehicle,
  parseBatchVehiclesText,
  batchImportVehicles,
  recordEntry,
  markRecordPaid,
  revertRecordToEntered,
  toggleRecordOperated,
  updateRecord,
  deleteRecord,
  restoreRecord,
  getDaySummary,
  getVehicleDayStatus,
  getVehicleStatsMap,
  getStats,
  buildDailyTextReport,
  exportDataJson,
  importDataJson,
  createEmptyState,
} from './store.js';

let state = loadState();
let activeTab = 'today';
let selectedDate = getLocalDateStr();
let vehicleSearch = '';
let vehicleFilter = 'active'; // 'active' | 'archived'
let statsRange = '7d'; // 'today' | '7d' | 'month' | '30d' | 'all'
let selectedChartKey = null;
let currentSheetType = null;
let todayPendingFilter = 'all'; // 'all' | 'unoperated' | 'unpaid'

const plateUi = {
  entry: { value: '', mode: 'province', open: true, pasteBoxOpen: false },
  vehicle: { value: '', mode: 'province', open: true, pasteBoxOpen: false },
};

const KB_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
const KB_ROW_1 = ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'];
const KB_ROW_2 = ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'];
const KB_ROW_3 = ['Z', 'X', 'C', 'V', 'B', 'N', 'M'];

const dom = {
  views: {
    today: document.getElementById('view-today'),
    vehicles: document.getElementById('view-vehicles'),
    stats: document.getElementById('view-stats'),
    settings: document.getElementById('view-settings'),
  },
  navItems: [...document.querySelectorAll('.nav-item')],
  navPendingBadge: document.getElementById('navPendingBadge'),
  fabEntryBtn: document.getElementById('fabEntryBtn'),
  copyTodayQuickBtn: document.getElementById('copyTodayQuickBtn'),
  sheetBackdrop: document.getElementById('sheetBackdrop'),
  sheetTitle: document.getElementById('sheetTitle'),
  sheetBody: document.getElementById('sheetBody'),
  sheetCloseBtn: document.getElementById('sheetCloseBtn'),
  toastWrap: document.getElementById('toastWrap'),
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderPlateBadge(plate, small = false) {
  const { head, tail } = splitPlateDisplay(plate);
  const nev = isNewEnergyPlate(plate);
  const cls = `plate-badge${nev ? ' is-nev' : ''}${small ? ' is-sm' : ''}`;
  if (!tail) {
    return `<span class="${cls}">${escapeHtml(head)}</span>`;
  }
  return `<span class="${cls}">${escapeHtml(head)}<span class="plate-dot"></span>${escapeHtml(tail)}</span>`;
}

function commitState(nextState) {
  state = nextState;
  saveState(state);
  renderAll();
}

function showToast(message, options = {}) {
  const { undoLabel, onUndo, duration = 3800 } = options;
  dom.toastWrap.innerHTML = '';
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${escapeHtml(message)}</span>`;

  if (onUndo) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-undo-btn';
    btn.textContent = undoLabel || '撤销';
    btn.addEventListener('click', () => {
      el.remove();
      onUndo();
    });
    el.appendChild(btn);
  }

  dom.toastWrap.appendChild(el);
  setTimeout(() => {
    if (el.isConnected) el.remove();
  }, duration);
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/* ---------------- Tab & Badge Rendering ---------------- */

function switchTab(tab) {
  if (!dom.views[tab]) return;
  activeTab = tab;
  for (const [k, el] of Object.entries(dom.views)) {
    el.classList.toggle('active', k === tab);
  }
  for (const btn of dom.navItems) {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  }
  dom.fabEntryBtn.classList.toggle('hidden', tab !== 'today' && tab !== 'vehicles');
  renderActiveView();
}

function updatePendingBadge() {
  const todaySummary = getDaySummary(state, getLocalDateStr());
  if (todaySummary.pendingCount > 0) {
    dom.navPendingBadge.textContent = String(todaySummary.pendingCount);
    dom.navPendingBadge.classList.remove('hidden');
  } else {
    dom.navPendingBadge.classList.add('hidden');
  }
}

function renderAll() {
  updatePendingBadge();
  renderActiveView();
}

function renderActiveView() {
  if (activeTab === 'today') renderTodayView();
  else if (activeTab === 'vehicles') renderVehiclesView();
  else if (activeTab === 'stats') renderStatsView();
  else if (activeTab === 'settings') renderSettingsView();
}

/* ---------------- View 1: Today ---------------- */

function renderTodayView() {
  const todayStr = getLocalDateStr();
  const dateMeta = formatDateMeta(selectedDate, todayStr);
  const summary = getDaySummary(state, selectedDate);
  const isToday = selectedDate === todayStr;

  const filteredPending = summary.pendingRecords.filter((r) => {
    if (todayPendingFilter === 'unoperated') return !r.operated;
    if (todayPendingFilter === 'unpaid') return r.status !== 'paid';
    return true;
  });

  const pendingHtml = filteredPending.length
    ? filteredPending
        .map((r) => {
          const isPaid = r.status === 'paid';
          const isOperated = Boolean(r.operated);
          return `
      <div class="record-card is-pending is-stack">
        <div class="record-main" data-action="edit-record" data-id="${escapeHtml(r.id)}">
          <div class="record-top-row is-compact">
            <div class="record-plate-group">
              ${renderPlateBadge(r.plateSnapshot, true)}
              ${r.ownerSnapshot ? `<span class="owner-tag" style="font-size:13px">${escapeHtml(r.ownerSnapshot)}</span>` : ''}
            </div>
            <div class="record-status-group">
              <span class="state-chip ${isPaid ? 'is-paid' : 'is-unpaid'}">${isPaid ? '✓已收款' : '待收款'}</span>
              <span class="state-chip ${isOperated ? 'is-operated' : 'is-unoperated'}">${isOperated ? '✓已代缴' : '待代缴'}</span>
            </div>
          </div>
          <div class="record-meta-row">
            <span class="fee-chip tabular-nums">¥${escapeHtml(r.fee)}</span>
            <span>进场 ${escapeHtml(formatTimeStr(r.enteredAt))}</span>
            ${isPaid && r.paidAt ? `<span>· 收款 ${escapeHtml(formatTimeStr(r.paidAt))}</span>` : ''}
            ${isOperated && r.operatedAt ? `<span>· 代缴 ${escapeHtml(formatTimeStr(r.operatedAt))}</span>` : ''}
            ${r.note ? `<span>· ${escapeHtml(r.note)}</span>` : ''}
          </div>
        </div>
        <div class="dual-action-row">
          <button class="dual-btn tabular-nums ${isPaid ? 'is-done-pay' : 'is-pay'}" type="button" data-action="${isPaid ? 'revert-paid' : 'mark-paid'}" data-id="${escapeHtml(r.id)}">
            ${isPaid ? `✓ 已收款 ¥${escapeHtml(r.fee)}` : `已收款 +¥${escapeHtml(r.fee)}`}
          </button>
          <button class="dual-btn ${isOperated ? 'is-done-op' : 'is-op'}" type="button" data-action="toggle-operated" data-id="${escapeHtml(r.id)}">
            ${isOperated ? '✓ 已代缴' : '标记已代缴'}
          </button>
        </div>
      </div>`;
        })
        .join('')
    : '';

  const settledHtml = summary.settledRecords.length
    ? summary.settledRecords
        .map(
          (r) => `
      <div class="record-card is-paid is-stack">
        <div class="record-main" data-action="edit-record" data-id="${escapeHtml(r.id)}">
          <div class="record-top-row is-compact">
            <div class="record-plate-group">
              ${renderPlateBadge(r.plateSnapshot, true)}
              ${r.ownerSnapshot ? `<span class="owner-tag" style="font-size:13px">${escapeHtml(r.ownerSnapshot)}</span>` : ''}
            </div>
            <div class="record-status-group">
              <span class="state-chip is-paid">✓已收款</span>
              <span class="state-chip is-operated">✓已代缴</span>
            </div>
          </div>
          <div class="record-meta-row">
            <span class="fee-chip tabular-nums" style="color: var(--success); border-color: var(--success-border); background: var(--success-bg);">+¥${escapeHtml(r.fee)}</span>
            <span>收款 ${escapeHtml(formatTimeStr(r.paidAt))}</span>
            <span>· 代缴 ${escapeHtml(formatTimeStr(r.operatedAt || r.paidAt))}</span>
            ${r.note ? `<span>· ${escapeHtml(r.note)}</span>` : ''}
          </div>
        </div>
        <div class="settled-actions-row">
          <button class="sub-action-btn" type="button" data-action="toggle-operated" data-id="${escapeHtml(r.id)}">取消代缴</button>
          <button class="sub-action-btn" type="button" data-action="revert-paid" data-id="${escapeHtml(r.id)}">撤回收款</button>
          <button class="sub-action-btn primary-soft" type="button" data-action="second-entry" data-vehicle-id="${escapeHtml(r.vehicleId)}">再记1次</button>
        </div>
      </div>`
        )
        .join('')
    : '';

  const filterRowHtml =
    summary.pendingCount > 0
      ? `
      <div class="filter-chip-row">
        <button class="filter-chip ${todayPendingFilter === 'all' ? 'active' : ''}" type="button" data-action="set-today-filter" data-filter="all">全部待办 (${summary.pendingCount})</button>
        <button class="filter-chip ${todayPendingFilter === 'unoperated' ? 'active' : ''}" type="button" data-action="set-today-filter" data-filter="unoperated">待我代缴 (${summary.unoperatedCount})</button>
        <button class="filter-chip ${todayPendingFilter === 'unpaid' ? 'active' : ''}" type="button" data-action="set-today-filter" data-filter="unpaid">待收款 (${summary.unpaidCount})</button>
      </div>`
      : '';

  let listContent = '';
  if (summary.enteredCount === 0) {
    const hasVehicles = state.vehicles.some((v) => !v.archived);
    listContent = `
      <div class="empty-box">
        <div class="empty-icon">🅿️</div>
        <h3 class="empty-title">${isToday ? '今天还没有车辆进场记录' : `${escapeHtml(dateMeta.monthDay)} 暂无进场记录`}</h3>
        <p class="empty-desc">
          ${
            hasVehicles
              ? '点击下方按钮从车牌库快速勾今天进场的车，或直接输入新车牌登记。'
              : '先录入你常代缴的车牌号（支持直接粘贴剪贴板车牌或批量导入），以后每天点一下就能记账。'
          }
        </p>
        <div class="btn-row">
          <button class="btn btn-primary" type="button" data-action="open-entry-sheet">+ 登记进场</button>
          ${
            !hasVehicles
              ? `<button class="btn btn-secondary" type="button" data-action="open-batch-import">从记事簿批量导入</button>`
              : ''
          }
        </div>
      </div>`;
  } else {
    listContent = `
      <div class="section-head">
        <h2 class="section-title">待处理 <span class="count-pill warning tabular-nums">${summary.pendingCount}</span></h2>
        ${summary.pendingCount > 0 ? '<span style="font-size:12px;color:var(--text-muted)">两步都完成才算已结清</span>' : ''}
      </div>
      ${filterRowHtml}
      ${
        pendingHtml ||
        `<div class="card" style="text-align:center;color:var(--text-muted);font-size:13px;">${
          summary.pendingCount === 0
            ? '当前进场车辆已全部收款并代缴结清 🎉'
            : '当前筛选下没有待处理车辆'
        }</div>`
      }

      <div class="section-head">
        <h2 class="section-title">已结清 <span class="count-pill success tabular-nums">${summary.settledCount}</span></h2>
      </div>
      ${
        settledHtml ||
        `<div class="card" style="text-align:center;color:var(--text-muted);font-size:13px;">完成「已收款」和「我已代缴」两步后会归档到这里</div>`
      }
    `;
  }

  dom.views.today.innerHTML = `
    <div class="date-bar">
      <button class="date-nav-btn" type="button" data-action="prev-day" aria-label="前一天">◀</button>
      <div class="date-center">
        <span class="date-center-label">${escapeHtml(dateMeta.monthDay)} ${escapeHtml(dateMeta.weekday)}</span>
        ${dateMeta.badge ? `<span class="date-badge">${escapeHtml(dateMeta.badge)}</span>` : ''}
        <input id="datePickerInput" class="date-native-input" type="date" value="${escapeHtml(selectedDate)}" aria-label="选择日期" />
      </div>
      ${!isToday ? `<button class="back-today-btn" type="button" data-action="go-today">回今天</button>` : ''}
      <button class="date-nav-btn" type="button" data-action="next-day" aria-label="后一天">▶</button>
    </div>

    <div class="summary-grid">
      <div class="stat-tile is-pending">
        <div class="stat-tile-val">${summary.pendingCount}</div>
        <div class="stat-tile-label">待处理</div>
      </div>
      <div class="stat-tile is-paid">
        <div class="stat-tile-val">${summary.settledCount}</div>
        <div class="stat-tile-label">已结清</div>
      </div>
      <div class="stat-tile">
        <div class="stat-tile-val">${summary.enteredCount}</div>
        <div class="stat-tile-label">总进场</div>
      </div>
      <div class="stat-tile is-revenue">
        <div class="stat-tile-val">¥${summary.revenue}</div>
        <div class="stat-tile-label">已收收益</div>
      </div>
    </div>

    ${listContent}
  `;
}

/* ---------------- View 2: Vehicles ---------------- */

function renderVehiclesView() {
  const todayStr = getLocalDateStr();
  const activeCount = state.vehicles.filter((v) => !v.archived).length;
  const archivedCount = state.vehicles.filter((v) => v.archived).length;
  const vehStatsMap = getVehicleStatsMap(state);

  const kw = normalizePlate(vehicleSearch);
  const rawKw = vehicleSearch.trim().toLowerCase();

  const list = state.vehicles
    .filter((v) => (vehicleFilter === 'archived' ? v.archived : !v.archived))
    .filter((v) => {
      if (!rawKw) return true;
      return (
        v.plate.includes(kw) ||
        v.owner.toLowerCase().includes(rawKw) ||
        v.note.toLowerCase().includes(rawKw)
      );
    })
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const sa = vehStatsMap.get(a.id)?.totalEntries || 0;
      const sb = vehStatsMap.get(b.id)?.totalEntries || 0;
      return sb - sa;
    });

  const cardsHtml = list.length
    ? list
        .map((v) => {
          const dayStatus = getVehicleDayStatus(state, v.id, todayStr);
          const life = vehStatsMap.get(v.id) || { paidCount: 0, totalRevenue: 0 };
          let statusLabel = '今日未进场';
          if (dayStatus.status === 'pending') statusLabel = `今日待处理 (${dayStatus.pendingCount})`;
          else if (dayStatus.status === 'paid') statusLabel = `今日已结清 (${dayStatus.settledCount})`;

          return `
        <div class="vehicle-card">
          <div class="vehicle-card-top">
            <div class="vehicle-card-left">
              ${renderPlateBadge(v.plate)}
              ${v.pinned ? '<span class="pin-tag">常客置顶</span>' : ''}
              ${v.owner ? `<span class="owner-tag">${escapeHtml(v.owner)}</span>` : ''}
            </div>
            <span class="status-tag ${dayStatus.status}">${statusLabel}</span>
          </div>
          <div class="vehicle-card-meta">
            <span>单次 ¥${escapeHtml(v.defaultFee)}</span>
            <span>累计代缴 ${life.paidCount} 次</span>
            <span>累计收益 ¥${life.totalRevenue}</span>
            ${v.note ? `<span>备注：${escapeHtml(v.note)}</span>` : ''}
          </div>
          <div class="vehicle-card-actions">
            ${
              !v.archived
                ? `<button class="btn btn-sm ${dayStatus.enteredCount > 0 ? 'btn-secondary' : 'btn-primary'}" type="button" data-action="quick-enter-today" data-id="${escapeHtml(v.id)}">
                    ${dayStatus.enteredCount > 0 ? '+ 再记今日进场' : '+ 记今日进场'}
                  </button>`
                : ''
            }
            <button class="btn btn-sm btn-secondary" type="button" data-action="edit-vehicle" data-id="${escapeHtml(v.id)}">管理</button>
          </div>
        </div>`;
        })
        .join('')
    : `
      <div class="empty-box">
        <div class="empty-icon">🚗</div>
        <h3 class="empty-title">${vehicleFilter === 'archived' ? '暂无已归档车辆' : '还没有登记车牌'}</h3>
        <p class="empty-desc">可以把老客户的车牌先存进来，支持从手机记事簿一键批量粘贴导入。</p>
        <div class="btn-row">
          <button class="btn btn-primary" type="button" data-action="open-add-vehicle">+ 新增车牌</button>
          <button class="btn btn-secondary" type="button" data-action="open-batch-import">批量导入</button>
        </div>
      </div>`;

  dom.views.vehicles.innerHTML = `
    <div class="toolbar-row">
      <div class="search-input-wrap">
        <span class="search-icon">🔍</span>
        <input id="vehicleSearchInput" class="search-input" type="search" placeholder="搜索车牌号或车主姓名" value="${escapeHtml(vehicleSearch)}" />
      </div>
      <button class="btn btn-sm btn-secondary" type="button" data-action="open-batch-import">批量导入</button>
      <button class="btn btn-sm btn-primary" type="button" data-action="open-add-vehicle">+ 新增</button>
    </div>

    <div class="segment-row">
      <button class="segment-btn ${vehicleFilter === 'active' ? 'active' : ''}" type="button" data-action="set-veh-filter" data-filter="active">
        活跃车辆 (${activeCount})
      </button>
      <button class="segment-btn ${vehicleFilter === 'archived' ? 'active' : ''}" type="button" data-action="set-veh-filter" data-filter="archived">
        已归档 (${archivedCount})
      </button>
    </div>

    ${cardsHtml}
  `;
}

/* ---------------- View 3: Stats ---------------- */

function renderStatsChart(stats) {
  const series = stats.series || [];
  if (series.length === 0) {
    return `<div style="text-align:center;padding:28px 0;color:var(--text-muted);font-size:13px;">暂无走势数据</div>`;
  }

  let activeIdx = series.findIndex((item) => item.key === selectedChartKey);
  if (activeIdx === -1) {
    // Pick last bar with revenue, or last bar
    for (let i = series.length - 1; i >= 0; i -= 1) {
      if (series[i].revenue > 0 || series[i].enteredCount > 0) {
        activeIdx = i;
        break;
      }
    }
    if (activeIdx === -1) activeIdx = series.length - 1;
  }

  const activeItem = series[activeIdx];
  const maxVal = Math.max(20, ...series.map((s) => s.revenue));
  const vbWidth = 340;
  const vbHeight = 152;
  const chartTop = 18;
  const chartBottom = 124;
  const plotH = chartBottom - chartTop;
  const step = vbWidth / series.length;
  const barW = Math.max(6, Math.min(28, step * 0.62));
  const showEvery = series.length > 16 ? 5 : series.length > 10 ? 2 : 1;

  const barsSvg = series
    .map((item, idx) => {
      const h = item.revenue > 0 ? Math.max(6, Math.round((item.revenue / maxVal) * plotH)) : 3;
      const x = idx * step + (step - barW) / 2;
      const y = chartBottom - h;
      const isSelected = idx === activeIdx;
      const fill = item.revenue === 0 ? '#E2E8F0' : isSelected ? '#1D4ED8' : '#93C5FD';
      const showLabel = idx % showEvery === 0 || idx === series.length - 1;

      return `
        <g class="chart-bar-group" data-action="select-chart-bar" data-key="${escapeHtml(item.key)}">
          <rect x="${idx * step}" y="0" width="${step}" height="${vbHeight}" fill="transparent"></rect>
          <rect class="chart-bar-rect" x="${x.toFixed(1)}" y="${y}" width="${barW.toFixed(1)}" height="${h}" rx="4" fill="${fill}"></rect>
          ${
            showLabel
              ? `<text x="${(x + barW / 2).toFixed(1)}" y="142" text-anchor="middle" font-size="10" fill="${isSelected ? '#1D4ED8' : '#64748B'}" font-weight="${isSelected ? '700' : '500'}">${escapeHtml(item.label)}</text>`
              : ''
          }
        </g>`;
    })
    .join('');

  return `
    <div class="chart-header">
      <span class="section-title" style="margin:0">收益趋势</span>
      <span class="chart-selected-tip tabular-nums">
        ${escapeHtml(activeItem.fullLabel)}：¥${activeItem.revenue}（${activeItem.paidCount}次）
      </span>
    </div>
    <svg class="chart-svg" viewBox="0 0 ${vbWidth} ${vbHeight}" preserveAspectRatio="none">
      <line x1="0" y1="${chartBottom}" x2="${vbWidth}" y2="${chartBottom}" stroke="#E2E8F0" stroke-width="1"></line>
      ${barsSvg}
    </svg>
  `;
}

function renderStatsView() {
  const todayStr = getLocalDateStr();
  const stats = getStats(state, statsRange, todayStr);
  const ranges = [
    { key: 'today', label: '今日' },
    { key: '7d', label: '近7天' },
    { key: 'month', label: '本月' },
    { key: '30d', label: '近30天' },
    { key: 'all', label: '全部' },
  ];

  const maxVehRev = Math.max(1, ...stats.vehicleRanking.map((v) => v.revenue));
  const rankingHtml = stats.vehicleRanking.length
    ? stats.vehicleRanking
        .slice(0, 15)
        .map(
          (v, idx) => `
      <div class="rank-item">
        <span class="rank-num ${idx < 3 ? 'top' : ''}">${idx + 1}</span>
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="display:flex;align-items:center;gap:6px;min-width:0;">
              ${renderPlateBadge(v.plate, true)}
              ${v.owner ? `<span class="owner-tag" style="font-size:13px">${escapeHtml(v.owner)}</span>` : ''}
            </div>
            <div class="tabular-nums" style="text-align:right;flex-shrink:0;">
              <strong style="color:var(--primary)">¥${v.revenue}</strong>
              <span style="font-size:12px;color:var(--text-muted)"> · ${v.paidCount}次</span>
            </div>
          </div>
          <div class="rank-bar-track">
            <div class="rank-bar-fill" style="width:${Math.max(4, Math.round((v.revenue / maxVehRev) * 100))}%"></div>
          </div>
        </div>
      </div>`
        )
        .join('')
    : `<p style="font-size:13px;color:var(--text-muted);margin:8px 0 0">该时间段暂无代缴记录</p>`;

  const monthlyHtml = stats.monthlySummary.length
    ? stats.monthlySummary
        .map(
          (m) => `
      <div class="feed-row">
        <div>
          <strong>${escapeHtml(m.month)}</strong>
          <span style="font-size:12px;color:var(--text-muted);margin-left:8px;">已缴 ${m.paidCount} 次${m.pendingCount ? ` · 待缴 ${m.pendingCount}` : ''}</span>
        </div>
        <strong class="tabular-nums" style="color:var(--success)">¥${m.revenue}</strong>
      </div>`
        )
        .join('')
    : `<p style="font-size:13px;color:var(--text-muted);margin:8px 0 0">暂无按月记录</p>`;

  const dailyFeedHtml = stats.dailyFeed.length
    ? stats.dailyFeed
        .slice(0, 20)
        .map((d) => {
          const meta = formatDateMeta(d.date, todayStr);
          return `
        <button class="feed-row" type="button" data-action="jump-to-day" data-date="${escapeHtml(d.date)}">
          <div>
            <strong>${escapeHtml(meta.monthDay)}</strong>
            <span style="font-size:12px;color:var(--text-muted);margin-left:4px;">${escapeHtml(meta.weekday)}</span>
            <span style="font-size:12px;color:var(--text-secondary);margin-left:8px;">进场${d.enteredCount} · 已缴${d.paidCount}${d.pendingCount ? ` · 待缴${d.pendingCount}` : ''}</span>
          </div>
          <span class="tabular-nums" style="font-weight:700;color:var(--primary)">¥${d.revenue} ›</span>
        </button>`;
        })
        .join('')
    : `<p style="font-size:13px;color:var(--text-muted);margin:8px 0 0">暂无每日流水</p>`;

  dom.views.stats.innerHTML = `
    <div class="segment-row">
      ${ranges
        .map(
          (r) => `
        <button class="segment-btn ${statsRange === r.key ? 'active' : ''}" type="button" data-action="set-stats-range" data-range="${r.key}">
          ${r.label}
        </button>`
        )
        .join('')}
    </div>

    <div class="hero-stats-card">
      <div class="hero-label">区间代缴总收益</div>
      <div class="hero-amount tabular-nums">¥${stats.totalRevenue}</div>
      <div class="hero-subgrid">
        <div>
          <div class="hero-subitem-val tabular-nums">${stats.paidCount} 次</div>
          <div class="hero-subitem-label">已代缴车次</div>
        </div>
        <div>
          <div class="hero-subitem-val tabular-nums">${stats.pendingCount} 次</div>
          <div class="hero-subitem-label">待缴提醒</div>
        </div>
        <div>
          <div class="hero-subitem-val tabular-nums">¥${stats.avgDailyRevenue}</div>
          <div class="hero-subitem-label">活跃日均收益</div>
        </div>
      </div>
    </div>

    <div class="card">
      ${renderStatsChart(stats)}
    </div>

    <div class="card">
      <h3 class="setting-card-title">车辆收益排行（共 ${stats.uniqueVehicleCount} 辆）</h3>
      ${rankingHtml}
    </div>

    <div class="card">
      <h3 class="setting-card-title">按月收益汇总</h3>
      ${monthlyHtml}
    </div>

    <div class="card">
      <h3 class="setting-card-title">每日流水（点击可查看当天明细）</h3>
      ${dailyFeedHtml}
    </div>
  `;
}

/* ---------------- View 4: Settings ---------------- */

function renderSettingsView() {
  dom.views.settings.innerHTML = `
    <div class="card">
      <h3 class="setting-card-title">💰 默认单次代缴收益</h3>
      <p class="setting-desc">点「保存默认价」仅对后续新增车辆生效；点下方按钮可将存量车辆单价一并同步修改（不影响历史已入账记录）。</p>
      <div class="inline-form-row">
        <input id="defaultFeeInput" class="form-input tabular-nums" type="number" min="0" step="1" value="${escapeHtml(state.settings.defaultFee)}" style="max-width:140px;" />
        <span style="color:var(--text-secondary);font-size:14px;">元 / 次</span>
        <button class="btn btn-primary btn-sm" type="button" data-action="save-default-fee">保存默认价</button>
      </div>
      <button class="btn btn-secondary btn-block" style="margin-top:10px;" type="button" data-action="open-sync-fee-confirm">
        同步修改全部存量车辆（共 ${state.vehicles.length} 辆）
      </button>
    </div>

    <div class="card">
      <h3 class="setting-card-title">📦 快捷导入与数据备份</h3>
      <p class="setting-desc">数据完全保存在当前浏览器本地。更换手机或清理浏览器缓存前，建议导出备份文件存到微信收藏或手机文件里。</p>
      <div class="settings-action-list">
        <button class="btn btn-primary btn-block" type="button" data-action="copy-daily-report">📋 复制今日对账文本</button>
        <button class="btn btn-secondary btn-block" type="button" data-action="open-batch-import">📝 从记事簿批量导入车牌</button>
        <button class="btn btn-secondary btn-block" type="button" data-action="export-json">⬇️ 导出全部数据备份 (.json)</button>
        <button class="btn btn-secondary btn-block" type="button" data-action="trigger-import-json">⬆️ 从备份文件恢复数据</button>
        <input id="importJsonFileInput" class="hidden" type="file" accept=".json,application/json" />
      </div>
    </div>

    <div class="card">
      <h3 class="setting-card-title">⚠️ 数据重置</h3>
      <div class="settings-action-list">
        <button class="btn btn-danger btn-block" type="button" data-action="open-clear-confirm">清空全部本地数据</button>
      </div>
    </div>
  `;
}

/* ---------------- Bottom Sheets & Dedicated Plate Keyboard ---------------- */

function openSheet(title, html, type) {
  currentSheetType = type;
  dom.sheetTitle.textContent = title;
  dom.sheetBody.classList.toggle('is-entry-layout', type === 'entry');
  dom.sheetBody.innerHTML = html;
  dom.sheetBackdrop.classList.remove('hidden');
}

function closeSheet() {
  currentSheetType = null;
  dom.sheetBackdrop.classList.add('hidden');
  dom.sheetBody.classList.remove('is-entry-layout');
  dom.sheetBody.innerHTML = '';
}

function renderPlateSlotsBarHtml(ctx) {
  const ui = plateUi[ctx];
  const chars = normalizePlate(ui.value).slice(0, 8).split('');
  const isNev = chars.length === 8;
  const activeIdx = Math.min(chars.length, 7);

  const slotsHtml = Array.from({ length: 8 }, (_, idx) => {
    const ch = chars[idx] || '';
    const isActive = ui.open && idx === activeIdx;
    const isNevSlot = idx === 7;
    const cls = [
      'plate-slot',
      ch ? 'is-filled' : '',
      isActive ? 'is-active' : '',
      isNevSlot ? 'is-nev-slot' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const content = ch
      ? escapeHtml(ch)
      : isNevSlot
        ? '<span class="plate-slot-placeholder">新</span>'
        : '';
    const dot = idx === 1 ? '<span class="plate-slots-dot" aria-hidden="true"></span>' : '';
    return `<span class="${cls}" role="button" tabindex="0" data-action="focus-plate-slot" data-ctx="${ctx}" data-idx="${idx}">${content}</span>${dot}`;
  }).join('');

  const fallbackHtml = ui.pasteBoxOpen
    ? `
      <div class="paste-fallback-box">
        <div class="paste-fallback-tip">
          <span>请长按下方框粘贴（将自动提取车牌）</span>
          <button type="button" style="color:var(--text-muted);font-size:12px;" data-action="close-paste-fallback" data-ctx="${ctx}">取消</button>
        </div>
        <input id="platePasteFallbackInput_${ctx}" class="paste-fallback-input" data-paste-ctx="${ctx}" type="text" placeholder="长按粘贴剪贴板内容，如 粤B·88888" />
      </div>`
    : '';

  return `
    <div class="plate-slots-bar">
      <div class="plate-slots-wrap ${isNev ? 'is-nev' : ''}" aria-label="专用车牌输入框">
        ${slotsHtml}
      </div>
      <button class="plate-clear-btn" type="button" data-action="clear-plate-input" data-ctx="${ctx}" ${chars.length === 0 ? 'disabled' : ''}>
        清空
      </button>
    </div>
    <div class="plate-input-hint-row">
      <div class="plate-tool-left">
        <button class="paste-pill-btn" type="button" data-action="paste-plate-input" data-ctx="${ctx}">📋 粘贴车牌</button>
      </div>
      <button class="kb-open-pill" type="button" data-action="kb-toggle" data-ctx="${ctx}" data-open="${ui.open ? '0' : '1'}">
        ${ui.open ? '收起键盘 ▾' : '展开车牌键盘 ▴'}
      </button>
    </div>
    ${fallbackHtml}
  `;
}

function renderPlateKeyboardHtml(ctx) {
  const ui = plateUi[ctx];
  if (!ui.open) return '';

  if (ui.mode === 'province') {
    const provBtns = PROVINCE_PREFIXES.map(
      (p) => `<button type="button" class="kb-key is-prov" data-kb-instant="1" data-action="kb-key" data-ctx="${ctx}" data-kind="prov" data-val="${p}">${p}</button>`
    ).join('');
    return `
      <div class="plate-keyboard">
        <div class="kb-prov-grid">
          ${provBtns}
          <button type="button" class="kb-key is-func is-prov" data-kb-instant="1" data-action="kb-backspace" data-ctx="${ctx}" aria-label="退格">⌫</button>
        </div>
        <div class="kb-row" style="margin-top:6px;">
          <button type="button" class="kb-key is-primary-func is-wide" data-kb-instant="1" data-action="kb-switch-mode" data-ctx="${ctx}" data-mode="alnum">数字/字母 (搜尾号)</button>
          <button type="button" class="kb-key is-func" data-kb-instant="1" data-action="clear-plate-input" data-ctx="${ctx}">清空</button>
          <button type="button" class="kb-key is-func" data-kb-instant="1" data-action="kb-toggle" data-ctx="${ctx}" data-open="0">收起</button>
        </div>
      </div>
    `;
  }

  const makeKeys = (arr) =>
    arr
      .map(
        (k) => `<button type="button" class="kb-key" data-kb-instant="1" data-action="kb-key" data-ctx="${ctx}" data-kind="alnum" data-val="${k}">${k}</button>`
      )
      .join('');

  return `
    <div class="plate-keyboard">
      <div class="kb-row">${makeKeys(KB_DIGITS)}</div>
      <div class="kb-row">${makeKeys(KB_ROW_1)}</div>
      <div class="kb-row">
        <span class="kb-spacer"></span>
        ${makeKeys(KB_ROW_2)}
        <span class="kb-spacer"></span>
      </div>
      <div class="kb-row">
        <button type="button" class="kb-key is-func is-wide" data-kb-instant="1" data-action="kb-switch-mode" data-ctx="${ctx}" data-mode="province">省</button>
        ${makeKeys(KB_ROW_3)}
        <button type="button" class="kb-key is-func is-wide" data-kb-instant="1" data-action="kb-backspace" data-ctx="${ctx}" aria-label="退格">⌫</button>
      </div>
      <div class="kb-row">
        <button type="button" class="kb-key is-func" data-kb-instant="1" data-action="clear-plate-input" data-ctx="${ctx}">快速清空</button>
        <button type="button" class="kb-key is-func" data-kb-instant="1" data-action="kb-toggle" data-ctx="${ctx}" data-open="0">收起键盘 ▾</button>
      </div>
    </div>
  `;
}

function buildEntryListHtml() {
  const activeVehicles = state.vehicles.filter((v) => !v.archived);
  const statsMap = getVehicleStatsMap(state);
  const kwPlate = normalizePlate(plateUi.entry.value);

  const sorted = activeVehicles
    .filter((v) => {
      if (!kwPlate) return true;
      return v.plate.includes(kwPlate);
    })
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (statsMap.get(b.id)?.totalEntries || 0) - (statsMap.get(a.id)?.totalEntries || 0);
    });

  const notEnteredToday = [];
  const enteredToday = [];

  for (const v of sorted) {
    const st = getVehicleDayStatus(state, v.id, selectedDate);
    if (st.enteredCount === 0) notEnteredToday.push(v);
    else enteredToday.push({ v, st });
  }

  const exactInLib = activeVehicles.some((v) => v.plate === kwPlate);
  const canQuickCreate = isValidPlate(kwPlate) && !exactInLib;

  const quickCreateHtml = canQuickCreate
    ? `
      <div class="card" style="background:var(--primary-soft);border-color:#BFDBFE;margin-bottom:12px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-size:12px;color:var(--primary);font-weight:700;margin-bottom:4px;">新车牌快速入库并进场</div>
            ${renderPlateBadge(kwPlate)}
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-sm btn-primary" type="button" data-action="quick-create-enter" data-paid="0">入库并进场</button>
            <button class="btn btn-sm btn-success" type="button" data-action="quick-create-enter" data-paid="1">入库已收款</button>
          </div>
        </div>
        <input id="quickCreateOwnerInput" class="form-input" style="margin-top:8px;padding:8px 10px;" type="text" placeholder="可选：车主称呼（如 王总）" />
      </div>`
    : '';

  const notEnteredHtml = notEnteredToday.length
    ? notEnteredToday
        .map(
          (v) => `
      <div class="quick-pick-item">
        <div class="quick-pick-info">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            ${renderPlateBadge(v.plate, true)}
            ${v.owner ? `<span class="owner-tag" style="font-size:13px">${escapeHtml(v.owner)}</span>` : ''}
          </div>
          <div class="quick-pick-sub">单次 ¥${escapeHtml(v.defaultFee)}${v.note ? ` · ${escapeHtml(v.note)}` : ''}</div>
        </div>
        <div class="quick-pick-btns">
          <button class="btn btn-sm btn-primary" type="button" data-action="sheet-enter-veh" data-id="${escapeHtml(v.id)}" data-paid="0">进场</button>
          <button class="btn btn-sm btn-success" type="button" data-action="sheet-enter-veh" data-id="${escapeHtml(v.id)}" data-paid="1">已收款</button>
        </div>
      </div>`
        )
        .join('')
    : `<p style="font-size:13px;color:var(--text-muted);text-align:center;padding:12px 0;">
        ${
          activeVehicles.length === 0
            ? '车牌库暂无车辆，用下方车牌键盘输完或粘贴车牌可直接入库进场。'
            : kwPlate
              ? '没有匹配的未进场车牌，输满车牌可在上方直接入库进场'
              : '常客车牌今天已全部登记过啦'
        }
      </p>`;

  const enteredHtml = enteredToday.length
    ? `
      <div style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--border);">
        <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">
          当天已登记（二次进场可点“再记1次”）
        </div>
        ${enteredToday
          .map(
            ({ v, st }) => `
          <div class="quick-pick-item">
            <div class="quick-pick-info">
              <div style="display:flex;align-items:center;gap:6px;">
                ${renderPlateBadge(v.plate, true)}
                <span class="status-tag ${st.status}">${st.status === 'pending' ? '待处理' : '已结清'} (${st.enteredCount}次)</span>
              </div>
            </div>
            <button class="sub-action-btn primary-soft" type="button" data-action="sheet-enter-dup" data-id="${escapeHtml(v.id)}">+ 再记1次</button>
          </div>`
          )
          .join('')}
      </div>`
    : '';

  return `${quickCreateHtml}<div>${notEnteredHtml}</div>${enteredHtml}`;
}

function openEntrySheet() {
  plateUi.entry = { value: '', mode: 'province', open: true, pasteBoxOpen: false };
  const dateMeta = formatDateMeta(selectedDate);
  const initSig = `${plateUi.entry.open}_${plateUi.entry.mode}`;
  const html = `
    <div id="entryFixedTop" class="entry-fixed-top">
      ${renderPlateSlotsBarHtml('entry')}
    </div>
    <div id="entryScrollMid" class="entry-scroll-mid">
      ${buildEntryListHtml()}
    </div>
    <div id="entryFixedKb" class="entry-fixed-kb" data-kb-sig="${initSig}">
      ${renderPlateKeyboardHtml('entry')}
    </div>
  `;
  openSheet(`登记进场（${dateMeta.monthDay}）`, html, 'entry');
}

function refreshPlateContextUI(ctx) {
  const ui = plateUi[ctx];
  const nextSig = `${ui.open}_${ui.mode}`;
  if (ctx === 'entry' && currentSheetType === 'entry') {
    const top = document.getElementById('entryFixedTop');
    const mid = document.getElementById('entryScrollMid');
    const kb = document.getElementById('entryFixedKb');
    if (top) top.innerHTML = renderPlateSlotsBarHtml('entry');
    if (mid) mid.innerHTML = buildEntryListHtml();
    // Only rebuild keyboard DOM when open state or mode actually changes
    if (kb && kb.dataset.kbSig !== nextSig) {
      kb.innerHTML = renderPlateKeyboardHtml('entry');
      kb.dataset.kbSig = nextSig;
    }
  } else if (ctx === 'vehicle' && currentSheetType === 'vehicle-form') {
    const slotsWrap = document.getElementById('vehPlateSlotsWrap');
    const kbWrap = document.getElementById('vehPlateKbWrap');
    if (slotsWrap) slotsWrap.innerHTML = renderPlateSlotsBarHtml('vehicle');
    if (kbWrap) {
      kbWrap.classList.toggle('hidden', !ui.open);
      if (kbWrap.dataset.kbSig !== nextSig) {
        kbWrap.innerHTML = renderPlateKeyboardHtml('vehicle');
        kbWrap.dataset.kbSig = nextSig;
      }
    }
  }
}

function openVehicleFormSheet(vehicleId = null) {
  const editing = vehicleId ? state.vehicles.find((v) => v.id === vehicleId) : null;
  plateUi.vehicle = {
    value: editing ? editing.plate : '',
    mode: editing ? 'alnum' : 'province',
    open: !editing,
    pasteBoxOpen: false,
  };
  const initSig = `${plateUi.vehicle.open}_${plateUi.vehicle.mode}`;
  const title = editing ? '管理车辆信息' : '新增车牌';
  const html = `
    <form id="vehicleForm" data-vehicle-id="${editing ? escapeHtml(editing.id) : ''}">
      <div class="form-group">
        <label class="form-label">车牌号码 *</label>
        <div id="vehPlateSlotsWrap">
          ${renderPlateSlotsBarHtml('vehicle')}
        </div>
        <div id="vehPlateKbWrap" class="plate-kb-box ${plateUi.vehicle.open ? '' : 'hidden'}" data-kb-sig="${initSig}">
          ${renderPlateKeyboardHtml('vehicle')}
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">车主称呼（选填）</label>
        <input id="vehOwnerInput" class="form-input" type="text" placeholder="例如 王总、李姐" value="${escapeHtml(editing?.owner || '')}" />
      </div>
      <div class="form-group">
        <label class="form-label">单次代缴收益（元）</label>
        <input id="vehFeeInput" class="form-input tabular-nums" type="number" min="0" step="1" value="${escapeHtml(editing ? editing.defaultFee : state.settings.defaultFee)}" />
      </div>
      <div class="form-group">
        <label class="form-label">备注（选填）</label>
        <input id="vehNoteInput" class="form-input" type="text" placeholder="例如 B2区固定客户、新能源绿牌" value="${escapeHtml(editing?.note || '')}" />
      </div>
      <div class="form-group">
        <label class="checkbox-row">
          <input id="vehPinnedInput" type="checkbox" ${editing?.pinned ? 'checked' : ''} />
          <span>常客置顶（登记进场时排在最前面）</span>
        </label>
      </div>
      <button class="btn btn-primary btn-block" type="submit">${editing ? '保存修改' : '保存到车牌库'}</button>
      ${
        editing
          ? `<div style="display:flex;gap:8px;margin-top:10px;">
              <button class="btn btn-secondary" style="flex:1" type="button" data-action="toggle-archive-veh" data-id="${escapeHtml(editing.id)}">
                ${editing.archived ? '取消归档' : '归档此车'}
              </button>
              <button class="btn btn-danger" style="flex:1" type="button" data-action="delete-veh" data-id="${escapeHtml(editing.id)}">删除车牌</button>
            </div>`
          : ''
      }
    </form>
  `;
  openSheet(title, html, 'vehicle-form');
}

function openBatchImportSheet() {
  const html = `
    <div class="form-group">
      <label class="form-label">直接粘贴手机记事簿里的车牌列表（每行一辆车）</label>
      <textarea id="batchImportTextarea" class="form-textarea" placeholder="示例格式（支持只写车牌，或车牌+车主+单价）：&#10;粤B88888 王总&#10;粤BD12345 李姐&#10;沪A66666 张老板 25&#10;粤B3391K"></textarea>
    </div>
    <p id="batchPreviewHint" style="font-size:13px;color:var(--text-secondary);margin:0 0 12px;">
      支持用空格、逗号分隔“车牌”与“车主”，已存在的车牌会自动跳过。
    </p>
    <button id="batchImportSubmitBtn" class="btn btn-primary btn-block" type="button" data-action="submit-batch-import">识别并导入车牌</button>
  `;
  openSheet('批量导入车牌', html, 'batch-import');
}

function openRecordEditSheet(recordId) {
  const rec = state.records.find((r) => r.id === recordId);
  if (!rec) return;
  const isPaid = rec.status === 'paid';
  const isOperated = Boolean(rec.operated);
  const html = `
    <div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:14px;">
      ${renderPlateBadge(rec.plateSnapshot)}
      ${rec.ownerSnapshot ? `<span class="owner-tag">${escapeHtml(rec.ownerSnapshot)}</span>` : ''}
      <span class="state-chip ${isPaid ? 'is-paid' : 'is-unpaid'}">${isPaid ? '已收款' : '待收款'}</span>
      <span class="state-chip ${isOperated ? 'is-operated' : 'is-unoperated'}">${isOperated ? '我已代缴' : '待我代缴'}</span>
    </div>
    <form id="recordEditForm" data-record-id="${escapeHtml(rec.id)}">
      <div class="form-group">
        <label class="checkbox-row" style="margin-bottom:10px;">
          <input id="recPaidInput" type="checkbox" ${isPaid ? 'checked' : ''} />
          <span>车主已付款（计入收益）</span>
        </label>
        <label class="checkbox-row">
          <input id="recOperatedInput" type="checkbox" ${isOperated ? 'checked' : ''} />
          <span>我已操作代缴（已完成停车缴费）</span>
        </label>
      </div>
      <div class="form-group">
        <label class="form-label">本次代缴收益（元）</label>
        <input id="recFeeInput" class="form-input tabular-nums" type="number" min="0" step="1" value="${escapeHtml(rec.fee)}" />
      </div>
      <div class="form-group">
        <label class="form-label">当天备注</label>
        <input id="recNoteInput" class="form-input" type="text" placeholder="可选，如：帮垫付后微信已转" value="${escapeHtml(rec.note || '')}" />
      </div>
      <button class="btn btn-primary btn-block" type="submit">保存修改</button>
      <button class="btn btn-danger btn-block" style="margin-top:10px;" type="button" data-action="delete-record" data-id="${escapeHtml(rec.id)}">删除这条进场记录</button>
    </form>
  `;
  openSheet('编辑当日记录', html, 'record-edit');
}

function openSyncFeeConfirmSheet(targetFee) {
  const html = `
    <p style="font-size:14px;color:var(--text-secondary);margin-top:0;">
      确定将默认单价及车牌库中全部 <strong>${state.vehicles.length}</strong> 辆存量车的单次收益统一修改为 <strong style="color:var(--primary)">¥${escapeHtml(targetFee)}</strong> 吗？
    </p>
    <p style="font-size:12px;color:var(--text-muted);margin-top:0;">
      放心：历史上已经记过账的记录金额不会被改动。
    </p>
    <div style="display:flex;gap:10px;margin-top:14px;">
      <button class="btn btn-secondary" style="flex:1" type="button" data-action="close-sheet">取消</button>
      <button class="btn btn-primary" style="flex:1" type="button" data-action="confirm-sync-all-vehicles" data-fee="${escapeHtml(targetFee)}">确认同步修改</button>
    </div>
  `;
  openSheet('同步存量车辆单价', html, 'sync-fee-confirm');
}

function openClearConfirmSheet() {
  const html = `
    <p style="font-size:14px;color:var(--text-secondary);margin-top:0;">
      确定要清空所有车牌库和历史代缴记录吗？建议先点“导出全部数据备份”，清空后无法自动恢复。
    </p>
    <div style="display:flex;gap:10px;">
      <button class="btn btn-secondary" style="flex:1" type="button" data-action="close-sheet">取消</button>
      <button class="btn btn-danger" style="flex:1" type="button" data-action="confirm-clear-all">确认清空</button>
    </div>
  `;
  openSheet('确认清空数据', html, 'clear-confirm');
}

/* ---------------- Event Wiring ---------------- */

function handlePlateInstantAction(target) {
  const action = target.dataset.action;
  const ctx = target.dataset.ctx;
  const ui = plateUi[ctx];
  if (!ui) return false;

  if (action === 'kb-key') {
    const kind = target.dataset.kind;
    const val = target.dataset.val || '';
    if (kind === 'prov') {
      const cur = normalizePlate(ui.value);
      const hasProvPrefix = PROVINCE_PREFIXES.includes(cur.slice(0, 1));
      ui.value = (hasProvPrefix ? val + cur.slice(1) : val + cur).slice(0, 8);
      ui.mode = 'alnum';
    } else {
      const cur = normalizePlate(ui.value);
      if (cur.length < 8) {
        ui.value = cur + val;
      }
    }
    refreshPlateContextUI(ctx);
    return true;
  }
  if (action === 'kb-backspace') {
    const cur = normalizePlate(ui.value);
    ui.value = cur.slice(0, -1);
    if (ui.value.length === 0) {
      ui.mode = 'province';
    }
    refreshPlateContextUI(ctx);
    return true;
  }
  if (action === 'kb-switch-mode') {
    ui.mode = target.dataset.mode === 'alnum' ? 'alnum' : 'province';
    ui.open = true;
    refreshPlateContextUI(ctx);
    return true;
  }
  if (action === 'kb-toggle') {
    ui.open = target.dataset.open === '1';
    refreshPlateContextUI(ctx);
    return true;
  }
  if (action === 'clear-plate-input') {
    ui.value = '';
    ui.mode = 'province';
    ui.open = true;
    refreshPlateContextUI(ctx);
    return true;
  }
  return false;
}

function setupEvents() {
  // Bottom Nav
  for (const btn of dom.navItems) {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  }

  // FAB & Top Bar
  dom.fabEntryBtn.addEventListener('click', openEntrySheet);

  dom.copyTodayQuickBtn.addEventListener('click', async () => {
    const report = buildDailyTextReport(state, selectedDate);
    const ok = await copyTextToClipboard(report);
    showToast(ok ? '已复制当天对账文本，可粘贴到微信' : '复制失败，请手动在设置中导出');
  });

  // Sheet close
  dom.sheetCloseBtn.addEventListener('click', closeSheet);
  dom.sheetBackdrop.addEventListener('click', (e) => {
    if (e.target === dom.sheetBackdrop) closeSheet();
  });

  // Zero-delay instant pointerdown handler for built-in plate keyboard keys
  // Prevents ghost clicks and duplicate digits during rapid typing
  document.addEventListener('pointerdown', (e) => {
    const instantBtn = e.target.closest?.('[data-kb-instant="1"]');
    if (!instantBtn) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    handlePlateInstantAction(instantBtn);
  });

  // Delegated clicks inside main content & sheet
  document.addEventListener('click', async (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    // Skip pointer/touch-originated click on instant keyboard keys (already handled on pointerdown)
    if (target.dataset.kbInstant === '1' && e.detail !== 0) return;
    const action = target.dataset.action;

    if (action === 'prev-day') {
      selectedDate = shiftDateStr(selectedDate, -1);
      renderTodayView();
    } else if (action === 'next-day') {
      selectedDate = shiftDateStr(selectedDate, 1);
      renderTodayView();
    } else if (action === 'go-today') {
      selectedDate = getLocalDateStr();
      renderTodayView();
    } else if (action === 'open-entry-sheet') {
      openEntrySheet();
    } else if (action === 'set-today-filter') {
      todayPendingFilter = target.dataset.filter || 'all';
      renderTodayView();
    } else if (action === 'mark-paid') {
      const id = target.dataset.id;
      const before = state.records.find((r) => r.id === id);
      if (!before) return;
      const res = markRecordPaid(state, id);
      commitState(res.state);
      showToast(`${before.plateSnapshot} 已收款 +¥${res.record.fee}`, {
        onUndo: () => commitState(restoreRecord(state, before)),
      });
    } else if (action === 'revert-paid') {
      const id = target.dataset.id;
      const before = state.records.find((r) => r.id === id);
      if (!before) return;
      const res = revertRecordToEntered(state, id);
      commitState(res.state);
      showToast(`已将 ${before.plateSnapshot} 撤回待收款`, {
        onUndo: () => commitState(restoreRecord(state, before)),
      });
    } else if (action === 'toggle-operated') {
      const id = target.dataset.id;
      const before = state.records.find((r) => r.id === id);
      if (!before) return;
      const res = toggleRecordOperated(state, id);
      commitState(res.state);
      showToast(
        res.record.operated
          ? `已标记 ${before.plateSnapshot} 我已代缴`
          : `已取消 ${before.plateSnapshot} 我已代缴标记`,
        {
          onUndo: () => commitState(restoreRecord(state, before)),
        }
      );
    } else if (action === 'second-entry') {
      const vehId = target.dataset.vehicleId;
      const res = recordEntry(state, selectedDate, vehId, { allowDuplicate: true });
      if (res.record) {
        commitState(res.state);
        showToast(`${res.record.plateSnapshot} 已再次登记进场`, {
          onUndo: () => commitState(deleteRecord(state, res.record.id).state),
        });
      }
    } else if (action === 'edit-record') {
      openRecordEditSheet(target.dataset.id);
    } else if (action === 'delete-record') {
      const id = target.dataset.id;
      const res = deleteRecord(state, id);
      closeSheet();
      if (res.removedRecord) {
        commitState(res.state);
        showToast(`已删除 ${res.removedRecord.plateSnapshot} 的记录`, {
          onUndo: () => commitState(restoreRecord(state, res.removedRecord)),
        });
      }
    } else if (action === 'set-veh-filter') {
      vehicleFilter = target.dataset.filter;
      renderVehiclesView();
    } else if (action === 'open-add-vehicle') {
      openVehicleFormSheet(null);
    } else if (action === 'edit-vehicle') {
      openVehicleFormSheet(target.dataset.id);
    } else if (action === 'open-batch-import') {
      openBatchImportSheet();
    } else if (action === 'quick-enter-today') {
      const vid = target.dataset.id;
      const todayStr = getLocalDateStr();
      const existed = getVehicleDayStatus(state, vid, todayStr).enteredCount > 0;
      const res = recordEntry(state, todayStr, vid, { allowDuplicate: existed });
      if (res.record) {
        commitState(res.state);
        showToast(`${res.record.plateSnapshot} 已登记今日进场`);
      }
    } else if (action === 'toggle-archive-veh') {
      const vid = target.dataset.id;
      commitState(toggleArchiveVehicle(state, vid));
      closeSheet();
      showToast('车辆归档状态已更新');
    } else if (action === 'delete-veh') {
      const vid = target.dataset.id;
      const v = state.vehicles.find((item) => item.id === vid);
      commitState(deleteVehicle(state, vid));
      closeSheet();
      showToast(`已从车牌库移除 ${v?.plate || ''}（历史收益记录保留）`);
    } else if (action === 'focus-plate-slot') {
      const ctx = target.dataset.ctx;
      const idx = Number(target.dataset.idx);
      const ui = plateUi[ctx];
      if (!ui) return;
      ui.open = true;
      ui.mode = idx === 0 ? 'province' : 'alnum';
      if (ctx === 'vehicle') document.getElementById('vehPlateKbWrap')?.classList.remove('hidden');
      refreshPlateContextUI(ctx);
    } else if (
      action === 'kb-key' ||
      action === 'kb-backspace' ||
      action === 'kb-switch-mode' ||
      action === 'kb-toggle' ||
      action === 'clear-plate-input'
    ) {
      handlePlateInstantAction(target);
    } else if (action === 'sheet-enter-veh') {
      const vid = target.dataset.id;
      const paid = target.dataset.paid === '1';
      const res = recordEntry(state, selectedDate, vid, { paid });
      if (res.record) {
        commitState(res.state);
        refreshPlateContextUI('entry');
        showToast(
          `${res.record.plateSnapshot} ${paid ? `已直接记已缴 +¥${res.record.fee}` : '已登记进场'}`
        );
      }
    } else if (action === 'sheet-enter-dup') {
      const vid = target.dataset.id;
      const res = recordEntry(state, selectedDate, vid, { allowDuplicate: true });
      if (res.record) {
        commitState(res.state);
        refreshPlateContextUI('entry');
        showToast(`${res.record.plateSnapshot} 已再次登记进场`);
      }
    } else if (action === 'paste-plate-input') {
      const ctx = target.dataset.ctx;
      const ui = plateUi[ctx];
      if (!ui) return;
      try {
        if (!navigator.clipboard?.readText) {
          throw new Error('no-clipboard-api');
        }
        const rawText = await navigator.clipboard.readText();
        const extracted = extractPlateFromText(rawText);
        if (!extracted) {
          showToast('剪贴板中没有识别到车牌号');
          return;
        }
        ui.value = extracted;
        ui.mode = 'alnum';
        ui.pasteBoxOpen = false;
        refreshPlateContextUI(ctx);
        showToast(`已粘贴车牌：${extracted}`);
      } catch {
        ui.pasteBoxOpen = true;
        refreshPlateContextUI(ctx);
        const fb = document.getElementById(`platePasteFallbackInput_${ctx}`);
        if (fb) fb.focus();
      }
    } else if (action === 'close-paste-fallback') {
      const ctx = target.dataset.ctx;
      const ui = plateUi[ctx];
      if (!ui) return;
      ui.pasteBoxOpen = false;
      refreshPlateContextUI(ctx);
    } else if (action === 'quick-create-enter') {
      const paid = target.dataset.paid === '1';
      const ownerVal = document.getElementById('quickCreateOwnerInput')?.value || '';
      const addRes = addVehicle(state, { plate: plateUi.entry.value, owner: ownerVal });
      if (addRes.error && !addRes.vehicle) {
        showToast(addRes.error);
        return;
      }
      const entRes = recordEntry(addRes.state, selectedDate, addRes.vehicle.id, { paid });
      commitState(entRes.state);
      plateUi.entry.value = '';
      plateUi.entry.mode = 'province';
      refreshPlateContextUI('entry');
      showToast(
        `新车牌 ${addRes.vehicle.plate} 已入库并${paid ? `已收款 +¥${entRes.record.fee}` : '登记进场'}`
      );
    } else if (action === 'submit-batch-import') {
      const text = document.getElementById('batchImportTextarea')?.value || '';
      const res = batchImportVehicles(state, text);
      if (res.addedCount === 0 && res.skippedCount === 0) {
        showToast('未识别到有效车牌，请检查每行格式');
        return;
      }
      commitState(res.state);
      closeSheet();
      showToast(`成功导入 ${res.addedCount} 辆车${res.skippedCount ? `，跳过重复 ${res.skippedCount} 辆` : ''}`);
    } else if (action === 'set-stats-range') {
      statsRange = target.dataset.range;
      selectedChartKey = null;
      renderStatsView();
    } else if (action === 'select-chart-bar') {
      selectedChartKey = target.dataset.key;
      renderStatsView();
    } else if (action === 'jump-to-day') {
      selectedDate = target.dataset.date;
      switchTab('today');
    } else if (action === 'save-default-fee') {
      const val = document.getElementById('defaultFeeInput')?.value;
      const fee = sanitizeFee(val, state.settings.defaultFee);
      const nextState = updateSettings(state, { defaultFee: fee, syncAllVehicles: false });
      commitState(nextState);
      showToast(`默认单价已保存为 ¥${fee}（后续新增车辆将按此价格）`);
    } else if (action === 'open-sync-fee-confirm') {
      if (state.vehicles.length === 0) {
        showToast('当前车牌库暂无存量车辆');
        return;
      }
      const val = document.getElementById('defaultFeeInput')?.value;
      const fee = sanitizeFee(val, state.settings.defaultFee);
      openSyncFeeConfirmSheet(fee);
    } else if (action === 'confirm-sync-all-vehicles') {
      const fee = sanitizeFee(target.dataset.fee, state.settings.defaultFee);
      const nextState = updateSettings(state, { defaultFee: fee, syncAllVehicles: true });
      commitState(nextState);
      closeSheet();
      showToast(`已将默认单价及全部 ${nextState.vehicles.length} 辆存量车同步改为 ¥${fee}`);
    } else if (action === 'copy-daily-report') {
      const report = buildDailyTextReport(state, selectedDate);
      const ok = await copyTextToClipboard(report);
      showToast(ok ? '已复制今日对账文本，可粘贴到微信' : '复制失败，请检查剪贴板权限');
    } else if (action === 'export-json') {
      const json = exportDataJson(state);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `代缴停车备份_${getLocalDateStr()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('备份文件已开始下载');
    } else if (action === 'trigger-import-json') {
      document.getElementById('importJsonFileInput')?.click();
    } else if (action === 'open-clear-confirm') {
      openClearConfirmSheet();
    } else if (action === 'close-sheet') {
      closeSheet();
    } else if (action === 'confirm-clear-all') {
      commitState(createEmptyState(state.settings.defaultFee));
      closeSheet();
      showToast('已清空全部本地数据');
    }
  });

  // Input events (Search, Date Picker, Batch Preview, File Import)
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.id === 'vehicleSearchInput') {
      vehicleSearch = el.value;
      const pos = el.selectionStart ?? vehicleSearch.length;
      renderVehiclesView();
      const nextEl = document.getElementById('vehicleSearchInput');
      if (nextEl) {
        nextEl.focus();
        try {
          nextEl.setSelectionRange(pos, pos);
        } catch {
          // Ignore
        }
      }
    } else if (el.dataset?.pasteCtx) {
      const ctx = el.dataset.pasteCtx;
      const ui = plateUi[ctx];
      const extracted = extractPlateFromText(el.value);
      if (ui && extracted) {
        ui.value = extracted;
        ui.mode = 'alnum';
        ui.pasteBoxOpen = false;
        refreshPlateContextUI(ctx);
        showToast(`已提取车牌：${extracted}`);
      }
    } else if (el.id === 'batchImportTextarea') {
      const parsed = parseBatchVehiclesText(el.value, state.settings.defaultFee);
      const hint = document.getElementById('batchPreviewHint');
      if (hint) {
        const existingSet = new Set(state.vehicles.map((v) => v.plate));
        const newCount = parsed.items.filter((i) => !existingSet.has(i.plate)).length;
        hint.textContent = `已识别 ${parsed.items.length} 辆有效车牌（其中 ${newCount} 辆为新增${parsed.invalidCount ? `，${parsed.invalidCount} 行格式未识别` : ''}）`;
      }
    }
  });

  document.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.id === 'datePickerInput' && el.value) {
      selectedDate = el.value;
      renderTodayView();
    } else if (el.id === 'importJsonFileInput' && el.files?.[0]) {
      try {
        const text = await el.files[0].text();
        const res = importDataJson(text);
        if (!res.ok) {
          showToast(res.error);
          return;
        }
        commitState(res.state);
        showToast(`已成功恢复 ${res.state.vehicles.length} 辆车与 ${res.state.records.length} 条记录`);
      } catch {
        showToast('读取备份文件失败');
      } finally {
        el.value = '';
      }
    }
  });

  // Collapse built-in plate keyboard when focusing other native inputs inside vehicle form
  document.addEventListener('focusin', (e) => {
    if (
      currentSheetType === 'vehicle-form' &&
      plateUi.vehicle.open &&
      e.target?.matches?.('#vehOwnerInput, #vehFeeInput, #vehNoteInput')
    ) {
      plateUi.vehicle.open = false;
      document.getElementById('vehPlateKbWrap')?.classList.add('hidden');
      refreshPlateContextUI('vehicle');
    }
  });

  // Form submissions inside Bottom Sheet
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (form.id === 'vehicleForm') {
      e.preventDefault();
      const vehicleId = form.dataset.vehicleId;
      const payload = {
        plate: plateUi.vehicle.value,
        owner: document.getElementById('vehOwnerInput')?.value,
        defaultFee: document.getElementById('vehFeeInput')?.value,
        note: document.getElementById('vehNoteInput')?.value,
        pinned: document.getElementById('vehPinnedInput')?.checked,
      };
      const res = vehicleId
        ? updateVehicle(state, vehicleId, payload)
        : addVehicle(state, payload);
      if (res.error) {
        showToast(res.error);
        return;
      }
      commitState(res.state);
      closeSheet();
      showToast(vehicleId ? '车辆信息已更新' : `车牌 ${res.vehicle.plate} 已加入车牌库`);
    } else if (form.id === 'recordEditForm') {
      e.preventDefault();
      const recordId = form.dataset.recordId;
      const fee = document.getElementById('recFeeInput')?.value;
      const note = document.getElementById('recNoteInput')?.value;
      const status = document.getElementById('recPaidInput')?.checked ? 'paid' : 'entered';
      const operated = Boolean(document.getElementById('recOperatedInput')?.checked);
      const res = updateRecord(state, recordId, { fee, note, status, operated });
      commitState(res.state);
      closeSheet();
      showToast('记录已更新');
    }
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js')
        .then((reg) => {
          reg.update().catch(() => {});
        })
        .catch(() => {
          // Ignore registration errors in unsupported contexts
        });
    });
  }
}

function preventMobileZoom() {
  const stopPinchMove = (e) => {
    if (e.touches && e.touches.length > 1) {
      e.preventDefault();
    } else if (typeof e.scale === 'number' && e.scale !== 1) {
      e.preventDefault();
    }
  };
  const stopPinchStart = (e) => {
    // Allow rapid overlapping two-thumb taps inside the built-in plate keyboard
    if (e.target?.closest?.('.plate-keyboard')) return;
    stopPinchMove(e);
  };
  document.addEventListener('touchstart', stopPinchStart, { passive: false });
  document.addEventListener('touchmove', stopPinchMove, { passive: false });

  const stopGesture = (e) => e.preventDefault();
  document.addEventListener('gesturestart', stopGesture, { passive: false });
  document.addEventListener('gesturechange', stopGesture, { passive: false });
  document.addEventListener('gestureend', stopGesture, { passive: false });

  document.addEventListener('dblclick', (e) => {
    e.preventDefault();
  });
}

/* ---------------- Bootstrap ---------------- */

requestPersistentStorage();
preventMobileZoom();
setupEvents();
registerServiceWorker();
renderAll();
