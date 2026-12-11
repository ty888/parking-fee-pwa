import {
  PROVINCE_PREFIXES,
  getLocalDateStr,
  shiftDateStr,
  formatDateMeta,
  formatTimeStr,
  normalizePlate,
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
  createDemoState,
} from './store.js';

let state = loadState();
let activeTab = 'today';
let selectedDate = getLocalDateStr();
let vehicleSearch = '';
let vehicleFilter = 'active'; // 'active' | 'archived'
let statsRange = '7d'; // 'today' | '7d' | 'month' | '30d' | 'all'
let selectedChartKey = null;
let deferredInstallPrompt = null;
let currentSheetType = null;
let entrySheetSearch = '';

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
  installHeaderBtn: document.getElementById('installHeaderBtn'),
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

function isStandaloneMode() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function updateInstallUI() {
  if (deferredInstallPrompt && !isStandaloneMode()) {
    dom.installHeaderBtn.classList.remove('hidden');
  } else {
    dom.installHeaderBtn.classList.add('hidden');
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
  updateInstallUI();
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

  const pendingHtml = summary.pendingRecords.length
    ? summary.pendingRecords
        .map(
          (r) => `
      <div class="record-card is-pending">
        <div class="record-main" data-action="edit-record" data-id="${escapeHtml(r.id)}">
          <div class="record-top-row">
            ${renderPlateBadge(r.plateSnapshot)}
            ${r.ownerSnapshot ? `<span class="owner-tag">${escapeHtml(r.ownerSnapshot)}</span>` : ''}
          </div>
          <div class="record-meta-row">
            <span>进场 ${escapeHtml(formatTimeStr(r.enteredAt))}</span>
            <span class="fee-chip tabular-nums">预计 ¥${escapeHtml(r.fee)}</span>
            ${r.note ? `<span>· ${escapeHtml(r.note)}</span>` : ''}
          </div>
        </div>
        <div class="record-actions">
          <button class="pay-action-btn tabular-nums" type="button" data-action="mark-paid" data-id="${escapeHtml(r.id)}">
            已缴 +¥${escapeHtml(r.fee)}
          </button>
        </div>
      </div>`
        )
        .join('')
    : '';

  const paidHtml = summary.paidRecords.length
    ? summary.paidRecords
        .map(
          (r) => `
      <div class="record-card is-paid">
        <div class="record-main" data-action="edit-record" data-id="${escapeHtml(r.id)}">
          <div class="record-top-row">
            ${renderPlateBadge(r.plateSnapshot)}
            ${r.ownerSnapshot ? `<span class="owner-tag">${escapeHtml(r.ownerSnapshot)}</span>` : ''}
          </div>
          <div class="record-meta-row">
            <span>已缴 ${escapeHtml(formatTimeStr(r.paidAt))}</span>
            <span class="fee-chip tabular-nums" style="color: var(--success); border-color: var(--success-border); background: var(--success-bg);">+¥${escapeHtml(r.fee)}</span>
            ${r.note ? `<span>· ${escapeHtml(r.note)}</span>` : ''}
          </div>
        </div>
        <div class="record-actions">
          <button class="sub-action-btn" type="button" data-action="revert-paid" data-id="${escapeHtml(r.id)}">撤回</button>
          <button class="sub-action-btn primary-soft" type="button" data-action="second-entry" data-vehicle-id="${escapeHtml(r.vehicleId)}">再记1次</button>
        </div>
      </div>`
        )
        .join('')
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
              : '先录入你常代缴的车牌号（支持从手机记事簿直接粘贴多行），以后每天点一下就能记账。'
          }
        </p>
        <div class="btn-row">
          <button class="btn btn-primary" type="button" data-action="open-entry-sheet">+ 登记进场</button>
          ${
            !hasVehicles
              ? `<button class="btn btn-secondary" type="button" data-action="open-batch-import">从记事簿批量导入</button>
                 <button class="btn btn-secondary" type="button" data-action="load-demo">加载示例体验</button>`
              : ''
          }
        </div>
      </div>`;
  } else {
    listContent = `
      <div class="section-head">
        <h2 class="section-title">待缴费 <span class="count-pill warning tabular-nums">${summary.pendingCount}</span></h2>
        ${summary.pendingCount > 0 ? '<span style="font-size:12px;color:var(--text-muted)">点绿色按钮确认代缴</span>' : ''}
      </div>
      ${
        pendingHtml ||
        `<div class="card" style="text-align:center;color:var(--text-muted);font-size:13px;">当前进场车辆已全部缴费完成 🎉</div>`
      }

      <div class="section-head">
        <h2 class="section-title">已缴费 <span class="count-pill success tabular-nums">${summary.paidCount}</span></h2>
      </div>
      ${
        paidHtml ||
        `<div class="card" style="text-align:center;color:var(--text-muted);font-size:13px;">还没有已缴费记录，代缴后点绿色按钮即可入账</div>`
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
        <div class="stat-tile-label">待缴费</div>
      </div>
      <div class="stat-tile is-paid">
        <div class="stat-tile-val">${summary.paidCount}</div>
        <div class="stat-tile-label">已缴费</div>
      </div>
      <div class="stat-tile">
        <div class="stat-tile-val">${summary.enteredCount}</div>
        <div class="stat-tile-label">总进场</div>
      </div>
      <div class="stat-tile is-revenue">
        <div class="stat-tile-val">¥${summary.revenue}</div>
        <div class="stat-tile-label">当日收益</div>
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
          if (dayStatus.status === 'pending') statusLabel = `今日待缴 (${dayStatus.pendingCount})`;
          else if (dayStatus.status === 'paid') statusLabel = `今日已缴 (${dayStatus.paidCount})`;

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
  const standalone = isStandaloneMode();
  const installHtml = standalone
    ? `<p class="setting-desc" style="color:var(--success);font-weight:600;">✅ 当前已以「桌面应用」模式独立运行！</p>`
    : `
      ${
        deferredInstallPrompt
          ? `<button class="btn btn-primary btn-block" style="margin-bottom:10px;" type="button" data-action="trigger-install">📲 一键添加到手机桌面</button>`
          : ''
      }
      <p class="setting-desc" style="margin-bottom:6px;">把本网页固定到手机主屏幕，像普通 App 一样一点即开、支持离线：</p>
      <ol class="guide-steps">
        <li><strong>苹果 iPhone（Safari 浏览器）</strong>：点击底部中间的「分享」图标（方框带向上箭头）→ 往下滑选择「添加到主屏幕」→ 点右上角「添加」。</li>
        <li><strong>安卓手机（Chrome / Edge / 夸克等）</strong>：点击浏览器右上角「⋮」菜单 → 选择「添加到主屏幕」或「安装应用」。</li>
      </ol>`;

  dom.views.settings.innerHTML = `
    <div class="card">
      <h3 class="setting-card-title">📱 变成手机桌面入口（PWA）</h3>
      ${installHtml}
    </div>

    <div class="card">
      <h3 class="setting-card-title">💰 默认单次代缴收益</h3>
      <p class="setting-desc">新增车牌时默认使用此金额（每辆车也可以单独设置不同单价）。</p>
      <div class="inline-form-row">
        <input id="defaultFeeInput" class="form-input tabular-nums" type="number" min="0" step="1" value="${escapeHtml(state.settings.defaultFee)}" style="max-width:140px;" />
        <span style="color:var(--text-secondary);font-size:14px;">元 / 次</span>
        <button class="btn btn-primary btn-sm" type="button" data-action="save-default-fee">保存</button>
      </div>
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
      <h3 class="setting-card-title">🧪 演示与重置</h3>
      <div class="settings-action-list">
        <button class="btn btn-secondary btn-block" type="button" data-action="load-demo">加载一组体验示例数据</button>
        <button class="btn btn-danger btn-block" type="button" data-action="open-clear-confirm">清空全部本地数据</button>
      </div>
    </div>
  `;
}

/* ---------------- Bottom Sheets ---------------- */

function openSheet(title, html, type) {
  currentSheetType = type;
  dom.sheetTitle.textContent = title;
  dom.sheetBody.innerHTML = html;
  dom.sheetBackdrop.classList.remove('hidden');
}

function closeSheet() {
  currentSheetType = null;
  dom.sheetBackdrop.classList.add('hidden');
  dom.sheetBody.innerHTML = '';
}

function renderProvinceStripHtml(currentVal = '') {
  const firstChar = normalizePlate(currentVal).slice(0, 1);
  return `
    <div class="province-strip">
      ${PROVINCE_PREFIXES.map(
        (p) => `<button type="button" class="prov-chip ${firstChar === p ? 'active' : ''}" data-action="pick-province" data-prov="${p}">${p}</button>`
      ).join('')}
    </div>`;
}

function openEntrySheet() {
  entrySheetSearch = '';
  const dateMeta = formatDateMeta(selectedDate);
  openSheet(`登记进场（${dateMeta.monthDay}）`, buildEntrySheetBody(), 'entry');
}

function buildEntrySheetBody() {
  const activeVehicles = state.vehicles.filter((v) => !v.archived);
  const statsMap = getVehicleStatsMap(state);
  const kwRaw = entrySheetSearch.trim();
  const kwPlate = normalizePlate(kwRaw);

  const sorted = activeVehicles
    .filter((v) => {
      if (!kwRaw) return true;
      return (
        v.plate.includes(kwPlate) ||
        v.owner.toLowerCase().includes(kwRaw.toLowerCase()) ||
        v.note.toLowerCase().includes(kwRaw.toLowerCase())
      );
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
            <button class="btn btn-sm btn-success" type="button" data-action="quick-create-enter" data-paid="1">直接已缴</button>
          </div>
        </div>
        <input id="quickCreateOwnerInput" class="form-input" style="margin-top:8px;padding:7px 10px;font-size:13px;" type="text" placeholder="可选：车主称呼（如 王总）" />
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
          <button class="btn btn-sm btn-success" type="button" data-action="sheet-enter-veh" data-id="${escapeHtml(v.id)}" data-paid="1">已缴</button>
        </div>
      </div>`
        )
        .join('')
    : `<p style="font-size:13px;color:var(--text-muted);text-align:center;padding:12px 0;">
        ${activeVehicles.length === 0 ? '车牌库暂无车辆，请在上方输入完整车牌直接入库进场，或用下方省份快捷键。' : '匹配的常客车牌今天已全部登记过啦'}
      </p>`;

  const enteredHtml = enteredToday.length
    ? `
      <div style="margin-top:14px;padding-top:10px;border-top:1px dashed var(--border);">
        <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">
          当天已登记（同一辆车二次进场可点“再记1次”）
        </div>
        ${enteredToday
          .map(
            ({ v, st }) => `
          <div class="quick-pick-item">
            <div class="quick-pick-info">
              <div style="display:flex;align-items:center;gap:6px;">
                ${renderPlateBadge(v.plate, true)}
                <span class="status-tag ${st.status}">${st.status === 'pending' ? '待缴中' : '已缴'} (${st.enteredCount}次)</span>
              </div>
            </div>
            <button class="sub-action-btn primary-soft" type="button" data-action="sheet-enter-dup" data-id="${escapeHtml(v.id)}">+ 再记1次</button>
          </div>`
          )
          .join('')}
      </div>`
    : '';

  return `
    ${renderProvinceStripHtml(entrySheetSearch)}
    <div class="form-group" style="margin-bottom:10px;">
      <input id="entrySheetSearchInput" class="form-input plate-input" type="text" placeholder="搜车牌/车主，或输新车牌如 粤B88888" value="${escapeHtml(entrySheetSearch)}" />
    </div>
    ${quickCreateHtml}
    <div>${notEnteredHtml}</div>
    ${enteredHtml}
  `;
}

function refreshEntrySheetPreservingFocus() {
  if (currentSheetType !== 'entry') return;
  const oldInput = document.getElementById('entrySheetSearchInput');
  const pos = oldInput?.selectionStart ?? entrySheetSearch.length;
  dom.sheetBody.innerHTML = buildEntrySheetBody();
  const nextInput = document.getElementById('entrySheetSearchInput');
  if (nextInput) {
    nextInput.focus();
    try {
      nextInput.setSelectionRange(pos, pos);
    } catch {
      // Ignore
    }
  }
}

function openVehicleFormSheet(vehicleId = null) {
  const editing = vehicleId ? state.vehicles.find((v) => v.id === vehicleId) : null;
  const title = editing ? '管理车辆信息' : '新增车牌';
  const html = `
    <form id="vehicleForm" data-vehicle-id="${editing ? escapeHtml(editing.id) : ''}">
      <div class="form-group">
        <label class="form-label">车牌号码 *</label>
        ${renderProvinceStripHtml(editing?.plate || '')}
        <input id="vehPlateInput" class="form-input plate-input" type="text" required placeholder="例如 粤B88888 或 粤BD12345" value="${escapeHtml(editing?.plate || '')}" />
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
  const html = `
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;">
      ${renderPlateBadge(rec.plateSnapshot)}
      ${rec.ownerSnapshot ? `<span class="owner-tag">${escapeHtml(rec.ownerSnapshot)}</span>` : ''}
      <span class="status-tag ${rec.status === 'paid' ? 'paid' : 'pending'}">${rec.status === 'paid' ? '已缴费' : '待缴费'}</span>
    </div>
    <form id="recordEditForm" data-record-id="${escapeHtml(rec.id)}">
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

  dom.installHeaderBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    updateInstallUI();
  });

  // Sheet close
  dom.sheetCloseBtn.addEventListener('click', closeSheet);
  dom.sheetBackdrop.addEventListener('click', (e) => {
    if (e.target === dom.sheetBackdrop) closeSheet();
  });

  // Delegated clicks inside main content & sheet
  document.addEventListener('click', async (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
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
    } else if (action === 'mark-paid') {
      const id = target.dataset.id;
      const before = state.records.find((r) => r.id === id);
      if (!before) return;
      const res = markRecordPaid(state, id);
      commitState(res.state);
      showToast(`${before.plateSnapshot} 已缴 +¥${res.record.fee}`, {
        onUndo: () => commitState(restoreRecord(state, before)),
      });
    } else if (action === 'revert-paid') {
      const id = target.dataset.id;
      const before = state.records.find((r) => r.id === id);
      if (!before) return;
      const res = revertRecordToEntered(state, id);
      commitState(res.state);
      showToast(`已将 ${before.plateSnapshot} 撤回待缴费`, {
        onUndo: () => commitState(restoreRecord(state, before)),
      });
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
    } else if (action === 'pick-province') {
      const prov = target.dataset.prov;
      if (currentSheetType === 'entry') {
        const rest = entrySheetSearch.trim();
        const hasProvPrefix = PROVINCE_PREFIXES.includes(rest.slice(0, 1));
        entrySheetSearch = hasProvPrefix ? prov + rest.slice(1) : prov + rest;
        refreshEntrySheetPreservingFocus();
      } else if (currentSheetType === 'vehicle-form') {
        const input = document.getElementById('vehPlateInput');
        if (input) {
          const val = input.value.trim();
          const hasProvPrefix = PROVINCE_PREFIXES.includes(val.slice(0, 1));
          input.value = hasProvPrefix ? prov + val.slice(1) : prov + val;
          input.focus();
          // Update active state visually
          for (const chip of dom.sheetBody.querySelectorAll('.prov-chip')) {
            chip.classList.toggle('active', chip.dataset.prov === prov);
          }
        }
      }
    } else if (action === 'sheet-enter-veh') {
      const vid = target.dataset.id;
      const paid = target.dataset.paid === '1';
      const res = recordEntry(state, selectedDate, vid, { paid });
      if (res.record) {
        commitState(res.state);
        dom.sheetBody.innerHTML = buildEntrySheetBody();
        showToast(
          `${res.record.plateSnapshot} ${paid ? `已直接记已缴 +¥${res.record.fee}` : '已登记进场'}`
        );
      }
    } else if (action === 'sheet-enter-dup') {
      const vid = target.dataset.id;
      const res = recordEntry(state, selectedDate, vid, { allowDuplicate: true });
      if (res.record) {
        commitState(res.state);
        dom.sheetBody.innerHTML = buildEntrySheetBody();
        showToast(`${res.record.plateSnapshot} 已再次登记进场`);
      }
    } else if (action === 'quick-create-enter') {
      const paid = target.dataset.paid === '1';
      const ownerVal = document.getElementById('quickCreateOwnerInput')?.value || '';
      const addRes = addVehicle(state, { plate: entrySheetSearch, owner: ownerVal });
      if (addRes.error && !addRes.vehicle) {
        showToast(addRes.error);
        return;
      }
      const entRes = recordEntry(addRes.state, selectedDate, addRes.vehicle.id, { paid });
      commitState(entRes.state);
      entrySheetSearch = '';
      dom.sheetBody.innerHTML = buildEntrySheetBody();
      showToast(
        `新车牌 ${addRes.vehicle.plate} 已入库并${paid ? `直接已缴 +¥${entRes.record.fee}` : '登记进场'}`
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
    } else if (action === 'trigger-install') {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        renderSettingsView();
        updateInstallUI();
      }
    } else if (action === 'save-default-fee') {
      const val = document.getElementById('defaultFeeInput')?.value;
      const fee = sanitizeFee(val, state.settings.defaultFee);
      commitState(updateSettings(state, { defaultFee: fee }));
      showToast(`默认单次收益已保存为 ¥${fee}`);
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
    } else if (action === 'load-demo') {
      const demo = createDemoState(getLocalDateStr());
      selectedDate = getLocalDateStr();
      commitState(demo);
      showToast('已加载演示数据，可直接点「已缴 +¥20」体验');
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
    } else if (el.id === 'entrySheetSearchInput') {
      entrySheetSearch = el.value;
      refreshEntrySheetPreservingFocus();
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

  // Form submissions inside Bottom Sheet
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (form.id === 'vehicleForm') {
      e.preventDefault();
      const vehicleId = form.dataset.vehicleId;
      const payload = {
        plate: document.getElementById('vehPlateInput')?.value,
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
      const res = updateRecord(state, recordId, { fee, note });
      commitState(res.state);
      closeSheet();
      showToast('记录已更新');
    }
  });

  // PWA install prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    updateInstallUI();
    if (activeTab === 'settings') renderSettingsView();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    updateInstallUI();
    showToast('已添加到手机桌面！');
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignore registration errors in unsupported contexts
      });
    });
  }
}

/* ---------------- Bootstrap ---------------- */

requestPersistentStorage();
setupEvents();
registerServiceWorker();
renderAll();
