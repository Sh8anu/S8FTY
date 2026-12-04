/**
 * S8FTY Storage & Schema Layer
 * Pure localStorage persistence with export/import & demo seeding.
 */

export const STORAGE_KEY = 's8fty_hourly_log_v1';
export const SETTINGS_KEY = 's8fty_settings_v1';

export const METRICS = [
  {
    key: 'faceWashed',
    short: 'FACE',
    label: 'faceWashed',
    desc: 'Face washed this hour',
    type: 'bool',
    unit: '',
    increments: [],
  },
  {
    key: 'duePlanks',
    short: 'PLANK',
    label: 'duePlanks',
    desc: 'Duration of planks (sec)',
    type: 'duration',
    unit: 's',
    increments: [-15, 15, 30, 60],
  },
  {
    key: 'pesudochestLifts',
    short: 'CHEST',
    label: 'pesudochestLifts',
    desc: 'Pseudo chest lifts (reps)',
    type: 'count',
    unit: '',
    increments: [-5, -1, 1, 5, 10],
  },
  {
    key: 'squats',
    short: 'SQUAT',
    label: 'squats',
    desc: 'Squats (reps)',
    type: 'count',
    unit: '',
    increments: [-5, -1, 1, 5, 10],
  },
  {
    key: 'sideCurls',
    short: 'CURLS',
    label: 'sideCurls',
    desc: 'Side curls (reps)',
    type: 'count',
    unit: '',
    increments: [-5, -1, 1, 5, 10],
  },
  {
    key: 'hiit',
    short: 'HIIT',
    label: 'hiit',
    desc: 'HIIT (minutes)',
    type: 'count',
    unit: 'm',
    increments: [-5, -1, 1, 5, 10],
  },
  {
    key: 'affirmations',
    short: 'AFFIRM',
    label: 'affirmations',
    desc: 'Positive affirmations',
    type: 'affirmation',
    unit: '',
    increments: [-1, 1],
  },
];

export const DEFAULT_AFFIRMATIONS = [
  'I execute with calm precision every single hour.',
  'Small hourly reps compound into unbreakable discipline.',
  'My body is strong, my mind is quiet and focused.',
  'I choose consistency over intensity.',
  'Every hour is a clean slate to show up.',
  'Discipline is the highest form of self-respect.',
  'I am building endurance, clarity, and composure.',
];

export const DEFAULT_SETTINGS = {
  dailyGoals: {
    activeHours: 8,
    faceWashed: 2,
    duePlanks: 180, // 3 mins total
    pesudochestLifts: 50,
    squats: 100,
    sideCurls: 60,
    hiit: 20,
    affirmations: 4,
  },
};

export function createEmptyHour() {
  return {
    faceWashed: false,
    duePlanks: 0,
    pesudochestLifts: 0,
    squats: 0,
    sideCurls: 0,
    hiit: 0,
    affirmations: 0,
    affirmationText: '',
    updatedAt: null,
  };
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function toDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  return `${y}-${m}-${d}`;
}

export function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return toDateKey(dt);
}

export function isHourActive(entry) {
  if (!entry) return false;
  return Boolean(
    entry.faceWashed ||
      entry.duePlanks > 0 ||
      entry.pesudochestLifts > 0 ||
      entry.squats > 0 ||
      entry.sideCurls > 0 ||
      entry.hiit > 0 ||
      entry.affirmations > 0
  );
}

export function loadAllLogs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveAllLogs(logs) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(logs));
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw);
    return {
      dailyGoals: {
        ...DEFAULT_SETTINGS.dailyGoals,
        ...(parsed?.dailyGoals || {}),
      },
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function getHourEntry(logs, dateKey, hour) {
  const hKey = pad2(hour);
  const existing = logs?.[dateKey]?.[hKey];
  if (!existing) return createEmptyHour();
  return { ...createEmptyHour(), ...existing };
}

export function updateHourEntry(logs, dateKey, hour, mutator) {
  const hKey = pad2(hour);
  const next = { ...logs };
  const day = { ...(next[dateKey] || {}) };
  const current = { ...createEmptyHour(), ...(day[hKey] || {}) };
  const updated = mutator(current);
  updated.updatedAt = new Date().toISOString();

  if (isHourActive(updated) || (updated.affirmationText && updated.affirmationText.trim())) {
    day[hKey] = updated;
    next[dateKey] = day;
  } else {
    delete day[hKey];
    if (Object.keys(day).length === 0) {
      delete next[dateKey];
    } else {
      next[dateKey] = day;
    }
  }
  saveAllLogs(next);
  return next;
}

export function exportAsJSON(logs, settings) {
  return JSON.stringify(
    {
      app: 'S8FTY',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings,
      logs,
    },
    null,
    2
  );
}

export function exportAsCSV(logs) {
  const header = [
    'date',
    'hour',
    'faceWashed',
    'duePlanks_sec',
    'pesudochestLifts',
    'squats',
    'sideCurls',
    'hiit_min',
    'affirmations',
    'affirmationText',
    'updatedAt',
  ].join(',');

  const rows = [];
  const dates = Object.keys(logs).sort();
  for (const dateKey of dates) {
    const hours = Object.keys(logs[dateKey] || {}).sort();
    for (const hKey of hours) {
      const e = { ...createEmptyHour(), ...logs[dateKey][hKey] };
      const safeText = `"${String(e.affirmationText || '').replace(/"/g, '""')}"`;
      rows.push(
        [
          dateKey,
          `${hKey}:00`,
          e.faceWashed ? 1 : 0,
          e.duePlanks,
          e.pesudochestLifts,
          e.squats,
          e.sideCurls,
          e.hiit,
          e.affirmations,
          safeText,
          e.updatedAt || '',
        ].join(',')
      );
    }
  }
  return [header, ...rows].join('\n');
}

export function seedDemoLogs(days = 14) {
  const logs = {};
  const now = new Date();
  for (let d = days - 1; d >= 0; d--) {
    const dt = new Date(now);
    dt.setDate(now.getDate() - d);
    const dateKey = toDateKey(dt);
    const maxHour = d === 0 ? now.getHours() : 22;

    for (let h = 6; h <= maxHour; h++) {
      // Realistic sparse-to-consistent hourly pattern
      const prob = h >= 7 && h <= 20 ? 0.58 : 0.25;
      if (Math.random() > prob) continue;
      const hKey = pad2(h);
      if (!logs[dateKey]) logs[dateKey] = {};
      const affCount = Math.random() > 0.55 ? 1 : 0;
      logs[dateKey][hKey] = {
        faceWashed: h === 7 || h === 21 ? true : Math.random() > 0.85,
        duePlanks: Math.random() > 0.35 ? Math.floor(Math.random() * 4 + 1) * 15 : 0,
        pesudochestLifts: Math.random() > 0.3 ? Math.floor(Math.random() * 15 + 5) : 0,
        squats: Math.random() > 0.25 ? Math.floor(Math.random() * 20 + 10) : 0,
        sideCurls: Math.random() > 0.35 ? Math.floor(Math.random() * 16 + 6) : 0,
        hiit: Math.random() > 0.72 ? Math.floor(Math.random() * 10 + 5) : 0,
        affirmations: affCount,
        affirmationText: affCount
          ? DEFAULT_AFFIRMATIONS[Math.floor(Math.random() * DEFAULT_AFFIRMATIONS.length)]
          : '',
        updatedAt: new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), h, 15).toISOString(),
      };
    }
  }
  saveAllLogs(logs);
  return logs;
}
