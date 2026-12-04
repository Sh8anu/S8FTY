/**
 * S8FTY Analytics Engine
 * Computes streaks, discipline scores, circadian profiles, heatmaps, trends, and personal records.
 */

import {
  METRICS,
  createEmptyHour,
  isHourActive,
  pad2,
  shiftDateKey,
  toDateKey,
} from './storage.js';

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return rem > 0 ? `${m}m${pad2(rem)}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return `${h}h${pad2(remM)}m`;
}

export function getDateRangeKeys(logs, rangeKey) {
  const today = toDateKey(new Date());
  if (rangeKey === 'TODAY') return [today];

  if (rangeKey === '7D' || rangeKey === '30D') {
    const count = rangeKey === '7D' ? 7 : 30;
    const keys = [];
    for (let i = count - 1; i >= 0; i--) {
      keys.push(shiftDateKey(today, -i));
    }
    return keys;
  }

  // ALL: from earliest logged date up to today
  const allDates = Object.keys(logs).sort();
  if (allDates.length === 0) return [today];
  const first = allDates[0] < today ? allDates[0] : today;
  const keys = [];
  let cursor = first;
  let guard = 0;
  while (cursor <= today && guard < 3650) {
    keys.push(cursor);
    cursor = shiftDateKey(cursor, 1);
    guard++;
  }
  return keys;
}

export function aggregateDay(logs, dateKey, settings) {
  const dayData = logs[dateKey] || {};
  const totals = {
    faceWashed: 0,
    duePlanks: 0,
    pesudochestLifts: 0,
    squats: 0,
    sideCurls: 0,
    hiit: 0,
    affirmations: 0,
    activeHours: 0,
  };

  for (let h = 0; h < 24; h++) {
    const entry = dayData[pad2(h)];
    if (!entry) continue;
    const e = { ...createEmptyHour(), ...entry };
    if (isHourActive(e)) totals.activeHours++;
    if (e.faceWashed) totals.faceWashed++;
    totals.duePlanks += Number(e.duePlanks) || 0;
    totals.pesudochestLifts += Number(e.pesudochestLifts) || 0;
    totals.squats += Number(e.squats) || 0;
    totals.sideCurls += Number(e.sideCurls) || 0;
    totals.hiit += Number(e.hiit) || 0;
    totals.affirmations += Number(e.affirmations) || 0;
  }

  const goals = settings.dailyGoals;
  const ratios = [
    Math.min(1, totals.activeHours / Math.max(1, goals.activeHours)),
    Math.min(1, totals.faceWashed / Math.max(1, goals.faceWashed)),
    Math.min(1, totals.duePlanks / Math.max(1, goals.duePlanks)),
    Math.min(1, totals.pesudochestLifts / Math.max(1, goals.pesudochestLifts)),
    Math.min(1, totals.squats / Math.max(1, goals.squats)),
    Math.min(1, totals.sideCurls / Math.max(1, goals.sideCurls)),
    Math.min(1, totals.hiit / Math.max(1, goals.hiit)),
    Math.min(1, totals.affirmations / Math.max(1, goals.affirmations)),
  ];
  const disciplineScore = Math.round(
    (ratios.reduce((a, b) => a + b, 0) / ratios.length) * 100
  );

  return { dateKey, ...totals, disciplineScore };
}

export function hourIntensityScore(entry) {
  if (!entry || !isHourActive(entry)) return 0;
  let pts = 0;
  if (entry.faceWashed) pts += 1;
  if (entry.duePlanks > 0) pts += entry.duePlanks >= 60 ? 2 : 1;
  if (entry.pesudochestLifts > 0) pts += entry.pesudochestLifts >= 15 ? 2 : 1;
  if (entry.squats > 0) pts += entry.squats >= 20 ? 2 : 1;
  if (entry.sideCurls > 0) pts += entry.sideCurls >= 15 ? 2 : 1;
  if (entry.hiit > 0) pts += entry.hiit >= 10 ? 2 : 1;
  if (entry.affirmations > 0) pts += 1;

  if (pts <= 2) return 1;
  if (pts <= 5) return 2;
  if (pts <= 8) return 3;
  return 4;
}

export function computeStreaks(logs) {
  const today = toDateKey(new Date());
  const allDates = Object.keys(logs).sort();
  if (allDates.length === 0) {
    return { currentDayStreak: 0, longestDayStreak: 0, currentHourStreak: 0 };
  }

  // Day streaks
  const activeDaySet = new Set();
  for (const d of allDates) {
    const dayObj = logs[d] || {};
    if (Object.values(dayObj).some((e) => isHourActive(e))) {
      activeDaySet.add(d);
    }
  }

  let currentDayStreak = 0;
  let cursor = activeDaySet.has(today) ? today : shiftDateKey(today, -1);
  while (activeDaySet.has(cursor)) {
    currentDayStreak++;
    cursor = shiftDateKey(cursor, -1);
  }

  let longestDayStreak = 0;
  let run = 0;
  let prev = null;
  for (const d of [...activeDaySet].sort()) {
    if (prev && shiftDateKey(prev, 1) === d) {
      run++;
    } else {
      run = 1;
    }
    if (run > longestDayStreak) longestDayStreak = run;
    prev = d;
  }

  // Current hour streak (counting backwards from current hour or previous hour)
  const now = new Date();
  let hCursorDate = today;
  let hCursor = now.getHours();
  const isNowActive = isHourActive(logs[hCursorDate]?.[pad2(hCursor)]);
  if (!isNowActive) {
    hCursor--;
    if (hCursor < 0) {
      hCursor = 23;
      hCursorDate = shiftDateKey(hCursorDate, -1);
    }
  }
  let currentHourStreak = 0;
  let guard = 0;
  while (guard < 24 * 60) {
    if (isHourActive(logs[hCursorDate]?.[pad2(hCursor)])) {
      currentHourStreak++;
      hCursor--;
      if (hCursor < 0) {
        hCursor = 23;
        hCursorDate = shiftDateKey(hCursorDate, -1);
      }
      guard++;
    } else {
      break;
    }
  }

  return { currentDayStreak, longestDayStreak, currentHourStreak };
}

export function computeAnalytics(logs, settings, rangeKey = '7D') {
  const dateKeys = getDateRangeKeys(logs, rangeKey);
  const dailySeries = dateKeys.map((dk) => aggregateDay(logs, dk, settings));
  const streaks = computeStreaks(logs);

  const today = toDateKey(new Date());
  const currentHour = new Date().getHours();

  let totalActiveHours = 0;
  let possibleHours = 0;
  const totals = {
    faceWashed: 0,
    duePlanks: 0,
    pesudochestLifts: 0,
    squats: 0,
    sideCurls: 0,
    hiit: 0,
    affirmations: 0,
  };

  for (const day of dailySeries) {
    totalActiveHours += day.activeHours;
    possibleHours += day.dateKey === today ? currentHour + 1 : 24;
    for (const m of METRICS) {
      totals[m.key] += day[m.key];
    }
  }

  const daysCount = Math.max(1, dailySeries.length);
  const consistencyPct =
    possibleHours > 0 ? Math.round((totalActiveHours / possibleHours) * 100) : 0;
  const avgDiscipline = Math.round(
    dailySeries.reduce((acc, d) => acc + d.disciplineScore, 0) / daysCount
  );

  // Circadian profile (00..23) across range
  const hourlyProfile = Array.from({ length: 24 }, (_, h) => ({
    hour: h,
    activeDays: 0,
    totalVolumeScore: 0,
    duePlanks: 0,
    squats: 0,
    pesudochestLifts: 0,
    sideCurls: 0,
    hiit: 0,
    faceWashed: 0,
    affirmations: 0,
  }));

  // Personal Bests across ALL logs (all-time)
  const records = {
    bestHour: { score: 0, dateKey: '-', hour: '-' },
    bestDay: { disciplineScore: 0, activeHours: 0, dateKey: '-' },
    maxPlankHour: { value: 0, dateKey: '-', hour: '-' },
    maxSquatsDay: { value: 0, dateKey: '-' },
    maxChestDay: { value: 0, dateKey: '-' },
    maxCurlsDay: { value: 0, dateKey: '-' },
    maxHiitDay: { value: 0, dateKey: '-' },
  };

  for (const dk of dateKeys) {
    const dayObj = logs[dk] || {};
    for (let h = 0; h < 24; h++) {
      const entry = dayObj[pad2(h)];
      if (!entry) continue;
      const e = { ...createEmptyHour(), ...entry };
      if (isHourActive(e)) {
        hourlyProfile[h].activeDays++;
        hourlyProfile[h].totalVolumeScore += hourIntensityScore(e);
      }
      if (e.faceWashed) hourlyProfile[h].faceWashed++;
      hourlyProfile[h].duePlanks += e.duePlanks || 0;
      hourlyProfile[h].pesudochestLifts += e.pesudochestLifts || 0;
      hourlyProfile[h].squats += e.squats || 0;
      hourlyProfile[h].sideCurls += e.sideCurls || 0;
      hourlyProfile[h].hiit += e.hiit || 0;
      hourlyProfile[h].affirmations += e.affirmations || 0;
    }
  }

  // All-time records scan
  for (const dk of Object.keys(logs)) {
    const agg = aggregateDay(logs, dk, settings);
    if (agg.disciplineScore > records.bestDay.disciplineScore) {
      records.bestDay = {
        disciplineScore: agg.disciplineScore,
        activeHours: agg.activeHours,
        dateKey: dk,
      };
    }
    if (agg.squats > records.maxSquatsDay.value) {
      records.maxSquatsDay = { value: agg.squats, dateKey: dk };
    }
    if (agg.pesudochestLifts > records.maxChestDay.value) {
      records.maxChestDay = { value: agg.pesudochestLifts, dateKey: dk };
    }
    if (agg.sideCurls > records.maxCurlsDay.value) {
      records.maxCurlsDay = { value: agg.sideCurls, dateKey: dk };
    }
    if (agg.hiit > records.maxHiitDay.value) {
      records.maxHiitDay = { value: agg.hiit, dateKey: dk };
    }

    const dayObj = logs[dk] || {};
    for (const hk of Object.keys(dayObj)) {
      const e = { ...createEmptyHour(), ...dayObj[hk] };
      const score =
        (e.faceWashed ? 10 : 0) +
        (e.duePlanks || 0) / 5 +
        (e.pesudochestLifts || 0) +
        (e.squats || 0) +
        (e.sideCurls || 0) +
        (e.hiit || 0) * 3 +
        (e.affirmations || 0) * 5;
      if (score > records.bestHour.score) {
        records.bestHour = { score: Math.round(score), dateKey: dk, hour: hk };
      }
      if ((e.duePlanks || 0) > records.maxPlankHour.value) {
        records.maxPlankHour = { value: e.duePlanks, dateKey: dk, hour: hk };
      }
    }
  }

  // Peak hour
  let peakHour = hourlyProfile[0];
  for (const hp of hourlyProfile) {
    if (hp.totalVolumeScore > peakHour.totalVolumeScore) {
      peakHour = hp;
    }
  }

  return {
    rangeKey,
    dateKeys,
    daysCount,
    dailySeries,
    totals,
    totalActiveHours,
    possibleHours,
    consistencyPct,
    avgDiscipline,
    streaks,
    hourlyProfile,
    peakHour,
    records,
  };
}
