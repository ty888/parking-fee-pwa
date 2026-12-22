export const STORAGE_KEY = 'parking_fee_app_v1';
export const DEFAULT_FEE = 20;

export const PROVINCE_PREFIXES = [
  '京', '沪', '粤', '苏', '浙', '鲁', '川', '渝', '鄂', '湘',
  '闽', '皖', '豫', '冀', '津', '辽', '吉', '黑', '晋', '蒙',
  '桂', '琼', '贵', '云', '陕', '甘', '青', '宁', '新', '藏', '赣',
];

/**
 * Generate a lightweight unique ID.
 */
export function createId(prefix = 'id') {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/**
 * Format a Date object into local YYYY-MM-DD (avoiding UTC timezone drift).
 */
export function getLocalDateStr(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parse YYYY-MM-DD into a local Date at midnight.
 */
export function parseLocalDate(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!match) return new Date();
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/**
 * Shift a YYYY-MM-DD string by deltaDays in local calendar time.
 */
export function shiftDateStr(dateStr, deltaDays) {
  const d = parseLocalDate(dateStr);
  d.setDate(d.getDate() + deltaDays);
  return getLocalDateStr(d);
}

/**
 * Format date string for UI header display.
 */
export function formatDateMeta(dateStr, todayStr = getLocalDateStr()) {
  const d = parseLocalDate(dateStr);
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const monthDay = `${d.getMonth() + 1}月${d.getDate()}日`;
  const weekday = weekdays[d.getDay()];

  let badge = '';
  if (dateStr === todayStr) badge = '今天';
  else if (dateStr === shiftDateStr(todayStr, -1)) badge = '昨天';
  else if (dateStr === shiftDateStr(todayStr, 1)) badge = '明天';

  return {
    dateStr,
    year: d.getFullYear(),
    monthDay,
    weekday,
    badge,
    fullLabel: `${d.getFullYear()}年${monthDay} ${weekday}`,
    shortLabel: `${d.getMonth() + 1}/${d.getDate()}`,
  };
}

/**
 * Format ISO timestamp to local HH:mm.
 */
export function formatTimeStr(isoStr) {
  if (!isoStr) return '--:--';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '--:--';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Normalize a license plate: trim, uppercase, strip spaces and middle dots/hyphens.
 */
export function normalizePlate(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s·•\.\-_]/g, '');
}

const PLATE_EXTRACT_REGEX = /[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼使领][A-Za-z](?:[\s·•\.\-]*[A-Za-z0-9]){5,6}/;

/**
 * Extract a Chinese license plate from arbitrary clipboard text (e.g. WeChat messages).
 */
export function extractPlateFromText(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  const match = text.match(PLATE_EXTRACT_REGEX);
  if (match) return normalizePlate(match[0]).slice(0, 8);
  // Fallback: keep only alphanumeric characters (e.g. tail digits like "8866")
  return normalizePlate(text)
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

/**
 * Check whether a normalized plate looks like a valid Chinese plate (7 or 8 chars).
 */
export function isValidPlate(raw) {
  const plate = normalizePlate(raw);
  return plate.length >= 6 && plate.length <= 9;
}

/**
 * Detect 8-character New Energy Vehicle (NEV) green plates.
 */
export function isNewEnergyPlate(raw) {
  const plate = normalizePlate(raw);
  return plate.length === 8;
}

/**
 * Split plate into prefix (e.g., "粤B") and suffix (e.g., "88888") for crisp rendering.
 */
export function splitPlateDisplay(raw) {
  const plate = normalizePlate(raw);
  if (plate.length <= 2) return { head: plate, tail: '' };
  return {
    head: plate.slice(0, 2),
    tail: plate.slice(2),
  };
}

/**
 * Sanitize numeric fee input.
 */
export function sanitizeFee(value, fallback = DEFAULT_FEE) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.round(n * 100) / 100;
}

/**
 * Create a fresh empty state.
 */
export function createEmptyState(defaultFee = DEFAULT_FEE) {
  return {
    version: 1,
    settings: {
      defaultFee: sanitizeFee(defaultFee, DEFAULT_FEE),
    },
    vehicles: [],
    records: [],
  };
}

/**
 * Normalize/migrate raw parsed JSON into a safe state shape.
 */
export function normalizeState(raw, todayStr = getLocalDateStr()) {
  const base = createEmptyState();
  if (!raw || typeof raw !== 'object') return base;

  const defaultFee = sanitizeFee(raw?.settings?.defaultFee, DEFAULT_FEE);
  base.settings.defaultFee = defaultFee;

  if (Array.isArray(raw.vehicles)) {
    const seenIds = new Set();
    base.vehicles = raw.vehicles
      .filter((v) => v && typeof v === 'object' && normalizePlate(v.plate).length >= 5)
      .map((v) => {
        let id = String(v.id || createId('veh'));
        if (seenIds.has(id)) id = createId('veh');
        seenIds.add(id);
        return {
          id,
          plate: normalizePlate(v.plate),
          owner: String(v.owner || '').trim().slice(0, 30),
          defaultFee: sanitizeFee(v.defaultFee, defaultFee),
          note: String(v.note || '').trim().slice(0, 80),
          pinned: Boolean(v.pinned),
          archived: Boolean(v.archived),
          createdAt: v.createdAt || new Date().toISOString(),
        };
      });
  }

  if (Array.isArray(raw.records)) {
    const seenRecIds = new Set();
    base.records = raw.records
      .filter((r) => r && typeof r === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || '')))
      .map((r) => {
        let id = String(r.id || createId('rec'));
        if (seenRecIds.has(id)) id = createId('rec');
        seenRecIds.add(id);
        const status = r.status === 'paid' ? 'paid' : 'entered';
        const hasOperatedField = r.operated !== undefined;
        // Historical paid records prior to today migrate gracefully as operated=true
        const operated = hasOperatedField
          ? Boolean(r.operated)
          : status === 'paid' && String(r.date) < todayStr;
        const paidAt = status === 'paid' ? (r.paidAt || r.enteredAt || new Date().toISOString()) : null;
        const operatedAt = operated ? (r.operatedAt || paidAt || r.enteredAt || new Date().toISOString()) : null;
        return {
          id,
          date: String(r.date),
          vehicleId: String(r.vehicleId || ''),
          plateSnapshot: normalizePlate(r.plateSnapshot || r.plate || ''),
          ownerSnapshot: String(r.ownerSnapshot || '').trim().slice(0, 30),
          status,
          operated,
          fee: sanitizeFee(r.fee, defaultFee),
          enteredAt: r.enteredAt || new Date().toISOString(),
          paidAt,
          operatedAt,
          note: String(r.note || '').trim().slice(0, 80),
        };
      })
      .filter((r) => r.plateSnapshot.length >= 5);
  }

  return base;
}

/**
 * Load state from Storage.
 */
export function loadState(storage = globalThis.localStorage) {
  try {
    if (!storage) return createEmptyState();
    const text = storage.getItem(STORAGE_KEY);
    if (!text) return createEmptyState();
    return normalizeState(JSON.parse(text));
  } catch {
    return createEmptyState();
  }
}

/**
 * Save state to Storage.
 */
export function saveState(state, storage = globalThis.localStorage) {
  try {
    if (!storage) return false;
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/**
 * Ask browser for persistent storage if available (silent best-effort).
 */
export async function requestPersistentStorage() {
  try {
    if (globalThis.navigator?.storage?.persist) {
      return await globalThis.navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported environments
  }
  return false;
}

/**
 * Update global settings. Only syncs existing vehicles when syncAllVehicles === true.
 * Never alters historical records.
 */
export function updateSettings(state, patch) {
  const nextFee = sanitizeFee(patch?.defaultFee, state.settings.defaultFee);
  const syncAllVehicles = patch?.syncAllVehicles === true;
  return {
    ...state,
    settings: {
      ...state.settings,
      defaultFee: nextFee,
    },
    vehicles: syncAllVehicles
      ? state.vehicles.map((v) => ({
          ...v,
          defaultFee: nextFee,
        }))
      : state.vehicles,
  };
}

/**
 * Add a vehicle to the library. Prevents duplicate plates among active or archived vehicles.
 */
export function addVehicle(state, input) {
  const plate = normalizePlate(input?.plate);
  if (!isValidPlate(plate)) {
    return { state, vehicle: null, duplicate: false, error: '请输入正确的车牌号（如 粤B88888）' };
  }

  const existing = state.vehicles.find((v) => v.plate === plate);
  if (existing) {
    // If previously archived, restore it cleanly and optionally update fields
    if (existing.archived) {
      const restored = {
        ...existing,
        archived: false,
        owner: input?.owner !== undefined && String(input.owner).trim() ? String(input.owner).trim() : existing.owner,
        defaultFee: input?.defaultFee !== undefined ? sanitizeFee(input.defaultFee, existing.defaultFee) : existing.defaultFee,
        note: input?.note !== undefined && String(input.note).trim() ? String(input.note).trim() : existing.note,
      };
      return {
        state: {
          ...state,
          vehicles: state.vehicles.map((v) => (v.id === existing.id ? restored : v)),
        },
        vehicle: restored,
        duplicate: false,
        restoredFromArchive: true,
        error: null,
      };
    }
    return {
      state,
      vehicle: existing,
      duplicate: true,
      error: `车牌 ${plate} 已在车牌库中`,
    };
  }

  const vehicle = {
    id: createId('veh'),
    plate,
    owner: String(input?.owner || '').trim().slice(0, 30),
    defaultFee: sanitizeFee(input?.defaultFee, state.settings.defaultFee),
    note: String(input?.note || '').trim().slice(0, 80),
    pinned: Boolean(input?.pinned),
    archived: false,
    createdAt: new Date().toISOString(),
  };

  return {
    state: {
      ...state,
      vehicles: [vehicle, ...state.vehicles],
    },
    vehicle,
    duplicate: false,
    error: null,
  };
}

/**
 * Update vehicle metadata.
 */
export function updateVehicle(state, vehicleId, patch) {
  const target = state.vehicles.find((v) => v.id === vehicleId);
  if (!target) return { state, vehicle: null, error: '未找到该车辆' };

  const nextPlate = patch?.plate !== undefined ? normalizePlate(patch.plate) : target.plate;
  if (!isValidPlate(nextPlate)) {
    return { state, vehicle: null, error: '请输入正确的车牌号' };
  }

  const conflict = state.vehicles.find((v) => v.id !== vehicleId && v.plate === nextPlate);
  if (conflict) {
    return { state, vehicle: null, error: `车牌 ${nextPlate} 已存在` };
  }

  const updated = {
    ...target,
    plate: nextPlate,
    owner: patch?.owner !== undefined ? String(patch.owner).trim().slice(0, 30) : target.owner,
    defaultFee: patch?.defaultFee !== undefined ? sanitizeFee(patch.defaultFee, target.defaultFee) : target.defaultFee,
    note: patch?.note !== undefined ? String(patch.note).trim().slice(0, 80) : target.note,
    pinned: patch?.pinned !== undefined ? Boolean(patch.pinned) : target.pinned,
    archived: patch?.archived !== undefined ? Boolean(patch.archived) : target.archived,
  };

  return {
    state: {
      ...state,
      vehicles: state.vehicles.map((v) => (v.id === vehicleId ? updated : v)),
    },
    vehicle: updated,
    error: null,
  };
}

export function togglePinVehicle(state, vehicleId) {
  const target = state.vehicles.find((v) => v.id === vehicleId);
  if (!target) return state;
  return {
    ...state,
    vehicles: state.vehicles.map((v) => (v.id === vehicleId ? { ...v, pinned: !v.pinned } : v)),
  };
}

export function toggleArchiveVehicle(state, vehicleId) {
  const target = state.vehicles.find((v) => v.id === vehicleId);
  if (!target) return state;
  return {
    ...state,
    vehicles: state.vehicles.map((v) => (v.id === vehicleId ? { ...v, archived: !v.archived } : v)),
  };
}

export function deleteVehicle(state, vehicleId) {
  return {
    ...state,
    vehicles: state.vehicles.filter((v) => v.id !== vehicleId),
  };
}

/**
 * Parse multiline text pasted from mobile notes into vehicle drafts.
 * Supported lines:
 *   粤B88888
 *   粤B88888 王总
 *   粤B88888,王总,25
 *   粤BD12345 李姐 固定20
 */
export function parseBatchVehiclesText(text, fallbackFee = DEFAULT_FEE) {
  const lines = String(text || '').split(/\r?\n/);
  const items = [];
  const seenPlates = new Set();
  let invalidCount = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Split by comma, Chinese comma, tab, or whitespace
    const parts = trimmed.split(/[,，\t]+|\s+/).filter(Boolean);
    const plate = normalizePlate(parts[0] || '');

    if (!isValidPlate(plate)) {
      invalidCount += 1;
      continue;
    }

    if (seenPlates.has(plate)) continue;
    seenPlates.add(plate);

    let owner = '';
    let fee = fallbackFee;
    let note = '';

    if (parts.length >= 2) {
      const maybeFeeLast = Number(parts[parts.length - 1]);
      if (parts.length >= 3 && Number.isFinite(maybeFeeLast) && maybeFeeLast >= 0) {
        fee = sanitizeFee(maybeFeeLast, fallbackFee);
        owner = parts.slice(1, -1).join(' ').slice(0, 30);
      } else if (parts.length === 2 && /^\d+(\.\d+)?$/.test(parts[1])) {
        fee = sanitizeFee(parts[1], fallbackFee);
      } else {
        owner = parts.slice(1).join(' ').slice(0, 30);
      }
    }

    items.push({ plate, owner, defaultFee: fee, note });
  }

  return { items, invalidCount };
}

/**
 * Batch import vehicles from text, skipping duplicates already in library.
 */
export function batchImportVehicles(state, text) {
  const { items, invalidCount } = parseBatchVehiclesText(text, state.settings.defaultFee);
  let nextState = state;
  const addedVehicles = [];
  let skippedCount = 0;

  // Iterate in reverse so top lines stay near top when prepended
  for (const item of items) {
    const res = addVehicle(nextState, item);
    if (res.duplicate || res.error) {
      skippedCount += 1;
    } else if (res.vehicle) {
      nextState = res.state;
      addedVehicles.push(res.vehicle);
    }
  }

  return {
    state: nextState,
    addedCount: addedVehicles.length,
    skippedCount,
    invalidCount,
    addedVehicles,
  };
}

/**
 * Record a vehicle entry on a given date.
 */
export function recordEntry(state, dateStr, vehicleId, options = {}) {
  const vehicle = state.vehicles.find((v) => v.id === vehicleId);
  if (!vehicle) {
    return { state, record: null, alreadyExists: false, error: '未找到该车辆' };
  }

  const {
    paid = false,
    operated = false,
    fee,
    note = '',
    allowDuplicate = false,
    now = new Date(),
  } = options;

  if (!allowDuplicate) {
    const existing = state.records.find((r) => r.date === dateStr && r.vehicleId === vehicleId);
    if (existing) {
      return { state, record: existing, alreadyExists: true, error: null };
    }
  }

  const ts = now instanceof Date ? now.toISOString() : String(now);
  const record = {
    id: createId('rec'),
    date: dateStr,
    vehicleId: vehicle.id,
    plateSnapshot: vehicle.plate,
    ownerSnapshot: vehicle.owner,
    status: paid ? 'paid' : 'entered',
    operated: Boolean(operated),
    fee: sanitizeFee(fee, vehicle.defaultFee ?? state.settings.defaultFee),
    enteredAt: ts,
    paidAt: paid ? ts : null,
    operatedAt: operated ? ts : null,
    note: String(note || '').trim().slice(0, 80),
  };

  return {
    state: {
      ...state,
      records: [record, ...state.records],
    },
    record,
    alreadyExists: false,
    error: null,
  };
}

/**
 * Mark an entered record as paid.
 */
export function markRecordPaid(state, recordId, feeOverride, now = new Date()) {
  const target = state.records.find((r) => r.id === recordId);
  if (!target) return { state, record: null };

  const ts = now instanceof Date ? now.toISOString() : String(now);
  const updated = {
    ...target,
    status: 'paid',
    fee: feeOverride !== undefined ? sanitizeFee(feeOverride, target.fee) : target.fee,
    paidAt: ts,
  };

  return {
    state: {
      ...state,
      records: state.records.map((r) => (r.id === recordId ? updated : r)),
    },
    record: updated,
  };
}

/**
 * Revert a paid record back to entered (pending payment).
 */
export function revertRecordToEntered(state, recordId) {
  const target = state.records.find((r) => r.id === recordId);
  if (!target) return { state, record: null };

  const updated = {
    ...target,
    status: 'entered',
    paidAt: null,
  };

  return {
    state: {
      ...state,
      records: state.records.map((r) => (r.id === recordId ? updated : r)),
    },
    record: updated,
  };
}

/**
 * Toggle whether I have already operated the parking fee payment for this record.
 */
export function toggleRecordOperated(state, recordId, nextOperated, now = new Date()) {
  const target = state.records.find((r) => r.id === recordId);
  if (!target) return { state, record: null };

  const flag = nextOperated !== undefined ? Boolean(nextOperated) : !target.operated;
  const ts = now instanceof Date ? now.toISOString() : String(now);
  const updated = {
    ...target,
    operated: flag,
    operatedAt: flag ? ts : null,
  };

  return {
    state: {
      ...state,
      records: state.records.map((r) => (r.id === recordId ? updated : r)),
    },
    record: updated,
  };
}

/**
 * Update fee, note, payment status, or operated status on a record.
 */
export function updateRecord(state, recordId, patch, now = new Date()) {
  const target = state.records.find((r) => r.id === recordId);
  if (!target) return { state, record: null };

  const ts = now instanceof Date ? now.toISOString() : String(now);
  const nextStatus = patch?.status !== undefined ? (patch.status === 'paid' ? 'paid' : 'entered') : target.status;
  const nextOperated = patch?.operated !== undefined ? Boolean(patch.operated) : Boolean(target.operated);

  const updated = {
    ...target,
    status: nextStatus,
    paidAt: nextStatus === 'paid' ? (target.paidAt || ts) : null,
    operated: nextOperated,
    operatedAt: nextOperated ? (target.operatedAt || ts) : null,
    fee: patch?.fee !== undefined ? sanitizeFee(patch.fee, target.fee) : target.fee,
    note: patch?.note !== undefined ? String(patch.note).trim().slice(0, 80) : target.note,
  };

  return {
    state: {
      ...state,
      records: state.records.map((r) => (r.id === recordId ? updated : r)),
    },
    record: updated,
  };
}

/**
 * Delete an entry record and return it for Undo support.
 */
export function deleteRecord(state, recordId) {
  const removedRecord = state.records.find((r) => r.id === recordId) || null;
  if (!removedRecord) return { state, removedRecord: null };
  return {
    state: {
      ...state,
      records: state.records.filter((r) => r.id !== recordId),
    },
    removedRecord,
  };
}

/**
 * Restore a previously deleted or modified record (Undo).
 */
export function restoreRecord(state, record) {
  if (!record || !record.id) return state;
  const exists = state.records.some((r) => r.id === record.id);
  if (exists) {
    return {
      ...state,
      records: state.records.map((r) => (r.id === record.id ? record : r)),
    };
  }
  return {
    ...state,
    records: [record, ...state.records],
  };
}

/**
 * Get summary and separated lists for a specific YYYY-MM-DD.
 * A record is considered settled only when BOTH paid (owner paid me) AND operated (I paid parking fee).
 * Revenue is always computed strictly from status === 'paid'.
 */
export function getDaySummary(state, dateStr) {
  const dayRecords = state.records.filter((r) => r.date === dateStr);
  const pendingRecords = dayRecords
    .filter((r) => r.status !== 'paid' || !r.operated)
    .sort((a, b) => String(b.enteredAt).localeCompare(String(a.enteredAt)));
  const settledRecords = dayRecords
    .filter((r) => r.status === 'paid' && Boolean(r.operated))
    .sort((a, b) =>
      String(b.operatedAt || b.paidAt || b.enteredAt).localeCompare(
        String(a.operatedAt || a.paidAt || a.enteredAt)
      )
    );
  const paidRecords = dayRecords.filter((r) => r.status === 'paid');
  const unpaidCount = dayRecords.filter((r) => r.status !== 'paid').length;
  const unoperatedCount = dayRecords.filter((r) => !r.operated).length;
  const operatedCount = dayRecords.filter((r) => Boolean(r.operated)).length;

  const revenue = paidRecords.reduce((sum, r) => sum + sanitizeFee(r.fee, 0), 0);

  return {
    date: dateStr,
    enteredCount: dayRecords.length,
    pendingCount: pendingRecords.length,
    unpaidCount,
    unoperatedCount,
    paidCount: paidRecords.length,
    operatedCount,
    settledCount: settledRecords.length,
    revenue: Math.round(revenue * 100) / 100,
    pendingRecords,
    settledRecords,
    paidRecords,
    allRecords: dayRecords,
  };
}

/**
 * Check a vehicle's status on a given day.
 */
export function getVehicleDayStatus(state, vehicleId, dateStr) {
  const recs = state.records.filter((r) => r.date === dateStr && r.vehicleId === vehicleId);
  const unpaidCount = recs.filter((r) => r.status !== 'paid').length;
  const unoperatedCount = recs.filter((r) => !r.operated).length;
  const pendingCount = recs.filter((r) => r.status !== 'paid' || !r.operated).length;
  const settledCount = recs.filter((r) => r.status === 'paid' && Boolean(r.operated)).length;
  const paidCount = recs.filter((r) => r.status === 'paid').length;
  let status = 'none';
  if (pendingCount > 0) status = 'pending';
  else if (settledCount > 0) status = 'paid';

  return {
    enteredCount: recs.length,
    pendingCount,
    unpaidCount,
    unoperatedCount,
    paidCount,
    settledCount,
    status,
  };
}

/**
 * Aggregate lifetime stats per vehicle.
 */
export function getVehicleStatsMap(state) {
  const map = new Map();
  for (const r of state.records) {
    const key = r.vehicleId || r.plateSnapshot;
    const prev = map.get(key) || {
      totalEntries: 0,
      paidCount: 0,
      pendingCount: 0,
      totalRevenue: 0,
      lastDate: '',
    };
    prev.totalEntries += 1;
    if (r.status === 'paid') {
      prev.paidCount += 1;
      prev.totalRevenue = Math.round((prev.totalRevenue + sanitizeFee(r.fee, 0)) * 100) / 100;
    } else {
      prev.pendingCount += 1;
    }
    if (!prev.lastDate || r.date > prev.lastDate) {
      prev.lastDate = r.date;
    }
    map.set(key, prev);
  }
  return map;
}

/**
 * Compute comprehensive statistics for the Stats page.
 * range: 'today' | '7d' | 'month' | '30d' | 'all'
 */
export function getStats(state, range = '7d', todayStr = getLocalDateStr()) {
  let startDate = null;
  const endDate = todayStr;

  if (range === 'today') {
    startDate = todayStr;
  } else if (range === '7d') {
    startDate = shiftDateStr(todayStr, -6);
  } else if (range === 'month') {
    startDate = `${todayStr.slice(0, 7)}-01`;
  } else if (range === '30d') {
    startDate = shiftDateStr(todayStr, -29);
  }

  const filtered = state.records.filter((r) => {
    if (!startDate) return true;
    return r.date >= startDate && r.date <= endDate;
  });

  const paidRecords = filtered.filter((r) => r.status === 'paid');
  const pendingRecords = filtered.filter((r) => r.status === 'entered');
  const totalRevenue = Math.round(
    paidRecords.reduce((sum, r) => sum + sanitizeFee(r.fee, 0), 0) * 100
  ) / 100;

  const activeDaySet = new Set(paidRecords.map((r) => r.date));
  const uniqueVehicleSet = new Set(filtered.map((r) => r.vehicleId || r.plateSnapshot));
  const activeDays = activeDaySet.size;
  const avgDailyRevenue = activeDays > 0 ? Math.round((totalRevenue / activeDays) * 100) / 100 : 0;

  // Build chart series
  const byDateMap = new Map();
  for (const r of state.records) {
    const cur = byDateMap.get(r.date) || { revenue: 0, paidCount: 0, pendingCount: 0, enteredCount: 0 };
    cur.enteredCount += 1;
    if (r.status === 'paid') {
      cur.paidCount += 1;
      cur.revenue = Math.round((cur.revenue + sanitizeFee(r.fee, 0)) * 100) / 100;
    } else {
      cur.pendingCount += 1;
    }
    byDateMap.set(r.date, cur);
  }

  let series = [];
  if (range === 'today' || range === '7d') {
    const chartStart = shiftDateStr(todayStr, -6);
    for (let i = 0; i < 7; i += 1) {
      const ds = shiftDateStr(chartStart, i);
      const val = byDateMap.get(ds) || { revenue: 0, paidCount: 0, pendingCount: 0, enteredCount: 0 };
      const meta = formatDateMeta(ds, todayStr);
      series.push({
        key: ds,
        label: ds === todayStr ? '今天' : `${ds.slice(8, 10)}日`,
        fullLabel: `${meta.monthDay}（${meta.weekday}）`,
        dateStr: ds,
        ...val,
      });
    }
  } else if (range === 'month') {
    const totalDaysInRange = Number(todayStr.slice(8, 10));
    const prefix = todayStr.slice(0, 8);
    for (let day = 1; day <= totalDaysInRange; day += 1) {
      const ds = `${prefix}${String(day).padStart(2, '0')}`;
      const val = byDateMap.get(ds) || { revenue: 0, paidCount: 0, pendingCount: 0, enteredCount: 0 };
      series.push({
        key: ds,
        label: `${day}`,
        fullLabel: `${Number(todayStr.slice(5, 7))}月${day}日`,
        dateStr: ds,
        ...val,
      });
    }
  } else if (range === '30d') {
    const chartStart = shiftDateStr(todayStr, -29);
    for (let i = 0; i < 30; i += 1) {
      const ds = shiftDateStr(chartStart, i);
      const val = byDateMap.get(ds) || { revenue: 0, paidCount: 0, pendingCount: 0, enteredCount: 0 };
      series.push({
        key: ds,
        label: ds.slice(8, 10),
        fullLabel: `${Number(ds.slice(5, 7))}月${Number(ds.slice(8, 10))}日`,
        dateStr: ds,
        ...val,
      });
    }
  } else {
    // 'all': aggregate by month (or last 7 days if only 1 month and few days)
    const byMonth = new Map();
    for (const r of state.records) {
      const m = r.date.slice(0, 7);
      const cur = byMonth.get(m) || { revenue: 0, paidCount: 0, pendingCount: 0, enteredCount: 0 };
      cur.enteredCount += 1;
      if (r.status === 'paid') {
        cur.paidCount += 1;
        cur.revenue = Math.round((cur.revenue + sanitizeFee(r.fee, 0)) * 100) / 100;
      } else {
        cur.pendingCount += 1;
      }
      byMonth.set(m, cur);
    }
    const months = [...byMonth.keys()].sort();
    series = months.map((m) => ({
      key: m,
      label: `${Number(m.slice(5, 7))}月`,
      fullLabel: `${m.slice(0, 4)}年${Number(m.slice(5, 7))}月`,
      dateStr: `${m}-01`,
      ...byMonth.get(m),
    }));
  }

  // Vehicle ranking within filtered records
  const vehicleMap = new Map();
  const libById = new Map(state.vehicles.map((v) => [v.id, v]));
  for (const r of filtered) {
    const key = r.vehicleId || r.plateSnapshot;
    const libVeh = libById.get(r.vehicleId);
    const cur = vehicleMap.get(key) || {
      vehicleId: r.vehicleId,
      plate: libVeh?.plate || r.plateSnapshot,
      owner: libVeh?.owner || r.ownerSnapshot || '',
      paidCount: 0,
      pendingCount: 0,
      enteredCount: 0,
      revenue: 0,
    };
    cur.enteredCount += 1;
    if (r.status === 'paid') {
      cur.paidCount += 1;
      cur.revenue = Math.round((cur.revenue + sanitizeFee(r.fee, 0)) * 100) / 100;
    } else {
      cur.pendingCount += 1;
    }
    vehicleMap.set(key, cur);
  }
  const vehicleRanking = [...vehicleMap.values()].sort(
    (a, b) => b.revenue - a.revenue || b.paidCount - a.paidCount || b.enteredCount - a.enteredCount
  );

  // All-time monthly summary (descending)
  const monthlyMap = new Map();
  for (const r of state.records) {
    const m = r.date.slice(0, 7);
    const cur = monthlyMap.get(m) || { month: m, paidCount: 0, pendingCount: 0, enteredCount: 0, revenue: 0 };
    cur.enteredCount += 1;
    if (r.status === 'paid') {
      cur.paidCount += 1;
      cur.revenue = Math.round((cur.revenue + sanitizeFee(r.fee, 0)) * 100) / 100;
    } else {
      cur.pendingCount += 1;
    }
    monthlyMap.set(m, cur);
  }
  const monthlySummary = [...monthlyMap.values()].sort((a, b) => b.month.localeCompare(a.month));

  // Daily feed within filtered range (descending)
  const feedMap = new Map();
  for (const r of filtered) {
    const cur = feedMap.get(r.date) || { date: r.date, enteredCount: 0, paidCount: 0, pendingCount: 0, revenue: 0 };
    cur.enteredCount += 1;
    if (r.status === 'paid') {
      cur.paidCount += 1;
      cur.revenue = Math.round((cur.revenue + sanitizeFee(r.fee, 0)) * 100) / 100;
    } else {
      cur.pendingCount += 1;
    }
    feedMap.set(r.date, cur);
  }
  const dailyFeed = [...feedMap.values()].sort((a, b) => b.date.localeCompare(a.date));

  return {
    range,
    startDate,
    endDate,
    totalRevenue,
    paidCount: paidRecords.length,
    pendingCount: pendingRecords.length,
    enteredCount: filtered.length,
    activeDays,
    avgDailyRevenue,
    uniqueVehicleCount: uniqueVehicleSet.size,
    series,
    vehicleRanking,
    monthlySummary,
    dailyFeed,
  };
}

/**
 * Build a clean plain-text daily reconciliation report for pasting into WeChat/Notes.
 */
export function buildDailyTextReport(state, dateStr = getLocalDateStr()) {
  const summary = getDaySummary(state, dateStr);
  const meta = formatDateMeta(dateStr);
  const lines = [
    `【代缴停车日报】${meta.fullLabel}`,
    `总进场：${summary.enteredCount} 辆｜已结清：${summary.settledCount} 辆｜待处理：${summary.pendingCount} 辆（待收款 ${summary.unpaidCount} / 待代缴 ${summary.unoperatedCount}）`,
    `今日已收收益：¥${summary.revenue}`,
  ];

  if (summary.pendingRecords.length > 0) {
    lines.push('');
    lines.push('⏳ 待处理：');
    for (const r of summary.pendingRecords) {
      const owner = r.ownerSnapshot ? `（${r.ownerSnapshot}）` : '';
      const payLabel = r.status === 'paid' ? '已收款' : '待收款';
      const opLabel = r.operated ? '我已代缴' : '待代缴';
      lines.push(`- ${r.plateSnapshot}${owner} ¥${r.fee} [${payLabel}·${opLabel}]`);
    }
  }

  if (summary.settledRecords.length > 0) {
    lines.push('');
    lines.push('✅ 已结清：');
    for (const r of summary.settledRecords) {
      const owner = r.ownerSnapshot ? `（${r.ownerSnapshot}）` : '';
      lines.push(`- ${r.plateSnapshot}${owner} +¥${r.fee} [已收款·我已代缴]`);
    }
  }

  return lines.join('\n');
}

/**
 * Export state as formatted JSON backup string.
 */
export function exportDataJson(state) {
  return JSON.stringify(
    {
      app: 'parking-fee-pwa',
      exportedAt: new Date().toISOString(),
      ...state,
    },
    null,
    2
  );
}

/**
 * Parse and validate an imported JSON backup string.
 */
export function importDataJson(jsonString) {
  try {
    const parsed = JSON.parse(String(jsonString || ''));
    if (!parsed || typeof parsed !== 'object' || (!Array.isArray(parsed.vehicles) && !Array.isArray(parsed.records))) {
      return { ok: false, state: null, error: '备份文件格式不正确，未找到车辆或记录数据' };
    }
    const nextState = normalizeState(parsed);
    return { ok: true, state: nextState, error: null };
  } catch {
    return { ok: false, state: null, error: 'JSON 解析失败，请确认选择的是正确的备份文件' };
  }
}

/**
 * Create realistic demo data for quick evaluation.
 */
export function createDemoState(todayStr = getLocalDateStr()) {
  const fee = DEFAULT_FEE;
  const vehicles = [
    { id: 'demo_v1', plate: '粤B88668', owner: '王总', defaultFee: 20, note: 'B2区固定位旁', pinned: true, archived: false, createdAt: new Date().toISOString() },
    { id: 'demo_v2', plate: '粤BD12890', owner: '李姐', defaultFee: 20, note: '白色比亚迪汉', pinned: true, archived: false, createdAt: new Date().toISOString() },
    { id: 'demo_v3', plate: '粤B3391K', owner: '陈哥', defaultFee: 20, note: '经常晚高峰进场', pinned: false, archived: false, createdAt: new Date().toISOString() },
    { id: 'demo_v4', plate: '粤BF56789', owner: '张工', defaultFee: 20, note: '新能源绿牌', pinned: false, archived: false, createdAt: new Date().toISOString() },
    { id: 'demo_v5', plate: '湘A7721M', owner: '刘老板', defaultFee: 20, note: '周三周五常来', pinned: false, archived: false, createdAt: new Date().toISOString() },
    { id: 'demo_v6', plate: '粤B6092H', owner: '赵小姐', defaultFee: 20, note: '加班才代缴', pinned: false, archived: false, createdAt: new Date().toISOString() },
  ];

  const makeTs = (dateStr, hh, mm) => {
    const d = parseLocalDate(dateStr);
    d.setHours(hh, mm, 0, 0);
    return d.toISOString();
  };

  const records = [
    // Today: 2 pending, 2 paid
    {
      id: 'demo_r1', date: todayStr, vehicleId: 'demo_v1', plateSnapshot: '粤B88668', ownerSnapshot: '王总',
      status: 'entered', fee: 20, enteredAt: makeTs(todayStr, 9, 15), paidAt: null, note: '',
    },
    {
      id: 'demo_r2', date: todayStr, vehicleId: 'demo_v4', plateSnapshot: '粤BF56789', ownerSnapshot: '张工',
      status: 'entered', fee: 20, enteredAt: makeTs(todayStr, 10, 40), paidAt: null, note: '下午5点前记得缴',
    },
    {
      id: 'demo_r3', date: todayStr, vehicleId: 'demo_v2', plateSnapshot: '粤BD12890', ownerSnapshot: '李姐',
      status: 'paid', fee: 20, enteredAt: makeTs(todayStr, 8, 20), paidAt: makeTs(todayStr, 12, 10), note: '',
    },
    {
      id: 'demo_r4', date: todayStr, vehicleId: 'demo_v3', plateSnapshot: '粤B3391K', ownerSnapshot: '陈哥',
      status: 'paid', fee: 20, enteredAt: makeTs(todayStr, 8, 55), paidAt: makeTs(todayStr, 13, 25), note: '',
    },
  ];

  // Past 6 days records
  const pastPlan = [
    [-1, ['demo_v1', 'demo_v2', 'demo_v3', 'demo_v5']],
    [-2, ['demo_v1', 'demo_v2', 'demo_v4']],
    [-3, ['demo_v1', 'demo_v3', 'demo_v5', 'demo_v6']],
    [-4, ['demo_v2', 'demo_v4']],
    [-5, ['demo_v1', 'demo_v2', 'demo_v3', 'demo_v4', 'demo_v5']],
    [-6, ['demo_v1', 'demo_v6']],
  ];

  let idx = 10;
  for (const [delta, vehIds] of pastPlan) {
    const ds = shiftDateStr(todayStr, delta);
    for (const vid of vehIds) {
      const v = vehicles.find((item) => item.id === vid);
      idx += 1;
      records.push({
        id: `demo_r${idx}`,
        date: ds,
        vehicleId: v.id,
        plateSnapshot: v.plate,
        ownerSnapshot: v.owner,
        status: 'paid',
        fee: v.defaultFee,
        enteredAt: makeTs(ds, 9, 10),
        paidAt: makeTs(ds, 18, 5),
        note: '',
      });
    }
  }

  return {
    version: 1,
    settings: { defaultFee: fee },
    vehicles,
    records,
  };
}
