import {
  DEFAULT_AFFIRMATIONS,
  DEFAULT_SETTINGS,
  METRICS,
  createEmptyHour,
  exportAsCSV,
  exportAsJSON,
  getHourEntry,
  isHourActive,
  loadAllLogs,
  loadSettings,
  pad2,
  saveAllLogs,
  saveSettings,
  seedDemoLogs,
  shiftDateKey,
  toDateKey,
  updateHourEntry,
} from './storage.js';
import {
  aggregateDay,
  computeAnalytics,
  formatDuration,
  hourIntensityScore,
} from './analytics.js';

const state = {
  logs: loadAllLogs(),
  settings: loadSettings(),
  view: 'log', // 'log' | 'timeline' | 'analytics' | 'data'
  selectedDate: toDateKey(new Date()),
  selectedHour: new Date().getHours(),
  analyticsRange: '7D',
  trendMetric: 'disciplineScore',
  inspectedHeatmapCell: null,
  affirmIdx: 0,
  plankTimer: {
    running: false,
    startedAt: null,
    elapsedSec: 0,
    intervalId: null,
  },
  deferredInstallPrompt: null,
  swStatus: 'checking...',
};

const viewContainer = document.getElementById('view-container');
const liveClockEl = document.getElementById('live-clock');
const plankPillEl = document.getElementById('plank-timer-pill');
const plankDisplayEl = document.getElementById('plank-timer-display');
const cliForm = document.getElementById('cli-form');
const cliInput = document.getElementById('cli-input');
const cliOutput = document.getElementById('cli-output');

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setCliMsg(msg, isError = false) {
  cliOutput.textContent = msg;
  cliOutput.className = `cli-output ${isError ? 'danger' : 'muted'}`;
}

function updateClock() {
  const now = new Date();
  const ymd = toDateKey(now);
  const hms = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  liveClockEl.textContent = `${ymd} ${hms}`;
}

function formatMMSS(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${pad2(m)}:${pad2(s)}`;
}

function togglePlankTimer() {
  const pt = state.plankTimer;
  if (!pt.running) {
    pt.running = true;
    pt.startedAt = Date.now();
    pt.elapsedSec = 0;
    plankPillEl.classList.add('running');
    plankDisplayEl.textContent = '00:00';
    pt.intervalId = setInterval(() => {
      pt.elapsedSec = Math.floor((Date.now() - pt.startedAt) / 1000);
      plankDisplayEl.textContent = formatMMSS(pt.elapsedSec);
    }, 250);
    setCliMsg('PLANK TIMER STARTED — press [t] or click pill to stop & log.');
  } else {
    clearInterval(pt.intervalId);
    const loggedSec = Math.max(1, Math.floor((Date.now() - pt.startedAt) / 1000));
    pt.running = false;
    pt.startedAt = null;
    pt.elapsedSec = 0;
    plankPillEl.classList.remove('running');
    plankDisplayEl.textContent = '00:00';

    mutateMetric('duePlanks', loggedSec, false);
    setCliMsg(`LOGGED +${loggedSec}s to duePlanks @ ${state.selectedDate} ${pad2(state.selectedHour)}:00`);
  }
  if (state.view === 'log') render();
}

function mutateMetric(key, deltaOrVal, isAbsolute = false) {
  state.logs = updateHourEntry(
    state.logs,
    state.selectedDate,
    state.selectedHour,
    (entry) => {
      const next = { ...entry };
      if (key === 'faceWashed') {
        next.faceWashed = isAbsolute ? Boolean(deltaOrVal) : !next.faceWashed;
      } else {
        const base = Number(next[key]) || 0;
        const val = isAbsolute ? Number(deltaOrVal) : base + Number(deltaOrVal);
        next[key] = Math.max(0, Math.round(val));
      }
      return next;
    }
  );
  render();
}

function setAffirmationText(text, incrementIfEmpty = false) {
  state.logs = updateHourEntry(
    state.logs,
    state.selectedDate,
    state.selectedHour,
    (entry) => {
      const next = { ...entry, affirmationText: text };
      if (incrementIfEmpty && next.affirmations === 0 && text.trim()) {
        next.affirmations = 1;
      }
      return next;
    }
  );
}

function renderDateHeader() {
  const today = toDateKey(new Date());
  const isToday = state.selectedDate === today;
  return `
    <div class="date-bar">
      <div class="btn-group">
        <button class="btn-sm" data-action="prev-day">&lt; PREV DAY</button>
        <button class="btn-sm ${isToday ? 'btn-accent' : ''}" data-action="today">TODAY</button>
        <button class="btn-sm" data-action="next-day">NEXT DAY &gt;</button>
      </div>
      <div class="muted">DATE: <span class="${isToday ? 'accent' : ''}">${state.selectedDate}</span></div>
    </div>
  `;
}

function renderLogView() {
  const today = toDateKey(new Date());
  const nowHour = new Date().getHours();
  const entry = getHourEntry(state.logs, state.selectedDate, state.selectedHour);
  const dayAgg = aggregateDay(state.logs, state.selectedDate, state.settings);

  const hourCells = Array.from({ length: 24 }, (_, h) => {
    const hEntry = getHourEntry(state.logs, state.selectedDate, h);
    const active = isHourActive(hEntry);
    const isNow = state.selectedDate === today && h === nowHour;
    const selected = h === state.selectedHour;
    const cls = [
      'hour-cell',
      active ? 'has-data' : '',
      isNow ? 'is-now' : '',
      selected ? 'selected' : '',
    ]
      .filter(Boolean)
      .join(' ');
    return `<button class="${cls}" data-hour="${h}" title="Select ${pad2(h)}:00">${pad2(h)}</button>`;
  }).join('');

  const metricRows = METRICS.map((m, idx) => {
    const val = entry[m.key];
    let displayVal = '';
    let nonzero = false;
    if (m.type === 'bool') {
      displayVal = val ? '[x] YES' : '[ ] NO';
      nonzero = Boolean(val);
    } else if (m.type === 'duration') {
      displayVal = formatDuration(val);
      nonzero = val > 0;
    } else {
      displayVal = `${val}${m.unit}`;
      nonzero = val > 0;
    }

    let actionsHtml = '';
    if (m.type === 'bool') {
      actionsHtml = `
        <button class="btn-sm ${val ? 'btn-accent' : ''}" data-toggle="${m.key}">
          ${val ? 'SET NO [f]' : 'MARK WASHED [f]'}
        </button>
      `;
    } else {
      const incBtns = m.increments
        .map((inc) => {
          const sign = inc > 0 ? `+${inc}` : `${inc}`;
          return `<button class="btn-sm" data-inc="${m.key}:${inc}">${sign}${m.unit}</button>`;
        })
        .join('');
      const timerBtn =
        m.key === 'duePlanks'
          ? `<button class="btn-sm ${state.plankTimer.running ? 'amber' : 'btn-accent'}" data-action="toggle-plank">${
              state.plankTimer.running ? 'STOP & LOG' : 'START TIMER'
            }</button>`
          : '';
      actionsHtml = `${incBtns}${timerBtn}`;
    }

    return `
      <div class="metric-row">
        <div class="metric-name">
          <span class="metric-key">${pad2(idx + 1)}. ${m.label}</span>
          <span class="metric-desc">${m.desc}</span>
        </div>
        <div class="metric-val ${nonzero ? 'nonzero' : ''}">${displayVal}</div>
        <div class="metric-actions">${actionsHtml}</div>
      </div>
    `;
  }).join('');

  return `
    <section class="term-section">
      ${renderDateHeader()}
      <div style="margin-top:10px" class="hour-strip">${hourCells}</div>
    </section>

    <section class="term-section">
      <div class="term-header">
        <span class="term-title">
          HOUR LOG // ${state.selectedDate} @ <span class="accent">${pad2(state.selectedHour)}:00</span>
        </span>
        <div class="btn-group">
          <button class="btn-sm" data-action="prev-hour">[&lt; HR]</button>
          <button class="btn-sm" data-action="now-hour">[NOW]</button>
          <button class="btn-sm" data-action="next-hour">[HR &gt;]</button>
          <button class="btn-sm btn-danger" data-action="clear-hour">CLR HR</button>
        </div>
      </div>

      <div class="metric-list">${metricRows}</div>

      <div class="affirm-box">
        <div class="date-bar">
          <span class="muted">AFFIRMATION NOTE (OPTIONAL)</span>
          <button class="btn-sm" data-action="cycle-affirm">INSERT PROMPT &amp; +1</button>
        </div>
        <input
          id="affirm-text-input"
          class="affirm-input"
          type="text"
          placeholder="Type your positive affirmation for ${pad2(state.selectedHour)}:00..."
          value="${escapeHtml(entry.affirmationText || '')}"
        />
      </div>
    </section>

    <section class="term-section">
      <div class="term-header">
        <span class="term-title">DAY SUMMARY // ${state.selectedDate}</span>
        <span class="accent">SCORE: ${dayAgg.disciplineScore}/100 | ACTIVE HRS: ${dayAgg.activeHours}/24</span>
      </div>
      <div class="muted" style="font-size:12px;">
        FACE: ${dayAgg.faceWashed}h &nbsp;|&nbsp;
        PLANK: ${formatDuration(dayAgg.duePlanks)} &nbsp;|&nbsp;
        CHEST: ${dayAgg.pesudochestLifts} &nbsp;|&nbsp;
        SQUATS: ${dayAgg.squats} &nbsp;|&nbsp;
        CURLS: ${dayAgg.sideCurls} &nbsp;|&nbsp;
        HIIT: ${dayAgg.hiit}m &nbsp;|&nbsp;
        AFFIRM: ${dayAgg.affirmations}
      </div>
    </section>
  `;
}

function renderTimelineView() {
  const today = toDateKey(new Date());
  const nowHour = new Date().getHours();
  const dayAgg = aggregateDay(state.logs, state.selectedDate, state.settings);

  const rows = Array.from({ length: 24 }, (_, h) => {
    const e = getHourEntry(state.logs, state.selectedDate, h);
    const active = isHourActive(e);
    const isNow = state.selectedDate === today && h === nowHour;
    const rowCls = ['clickable', isNow ? 'row-now' : ''].filter(Boolean).join(' ');
    return `
      <tr class="${rowCls}" data-jump-hour="${h}" title="Click to edit ${pad2(h)}:00">
        <td>${pad2(h)}:00 ${active ? '<span class="accent">*</span>' : ''}</td>
        <td>${e.faceWashed ? '<span class="accent">YES</span>' : '<span class="muted">-</span>'}</td>
        <td>${e.duePlanks ? formatDuration(e.duePlanks) : '<span class="muted">-</span>'}</td>
        <td>${e.pesudochestLifts || '<span class="muted">-</span>'}</td>
        <td>${e.squats || '<span class="muted">-</span>'}</td>
        <td>${e.sideCurls || '<span class="muted">-</span>'}</td>
        <td>${e.hiit ? `${e.hiit}m` : '<span class="muted">-</span>'}</td>
        <td>${e.affirmations || '<span class="muted">-</span>'}</td>
      </tr>
    `;
  }).join('');

  return `
    <section class="term-section">
      ${renderDateHeader()}
    </section>
    <section class="term-section">
      <div class="term-header">
        <span class="term-title">24-HOUR MATRIX // ${state.selectedDate}</span>
        <span class="muted">Click any hour row to edit</span>
      </div>
      <div class="table-wrap">
        <table class="term-table">
          <thead>
            <tr>
              <th>HOUR</th>
              <th>FACE</th>
              <th>PLANK</th>
              <th>CHEST</th>
              <th>SQUAT</th>
              <th>CURLS</th>
              <th>HIIT</th>
              <th>AFFRM</th>
            </tr>
          </thead>
          <tbody>
            ${rows}
            <tr class="row-total">
              <td>TOTAL (${dayAgg.activeHours}/24)</td>
              <td>${dayAgg.faceWashed}h</td>
              <td>${formatDuration(dayAgg.duePlanks)}</td>
              <td>${dayAgg.pesudochestLifts}</td>
              <td>${dayAgg.squats}</td>
              <td>${dayAgg.sideCurls}</td>
              <td>${dayAgg.hiit}m</td>
              <td>${dayAgg.affirmations}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderTrendSVG(dailySeries, metricKey) {
  const values = dailySeries.map((d) => d[metricKey] || 0);
  const maxVal = Math.max(1, ...values);
  const w = 640;
  const h = 140;
  const padX = 16;
  const padY = 16;
  const plotW = w - padX * 2;
  const plotH = h - padY * 2;

  const n = values.length;
  const barW = Math.max(3, Math.floor(plotW / Math.max(1, n)) - 2);

  const bars = values
    .map((v, i) => {
      const x = padX + (n === 1 ? plotW / 2 - barW / 2 : (i / n) * plotW);
      const bh = (v / maxVal) * plotH;
      const y = h - padY - bh;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${Math.max(1, bh).toFixed(1)}" fill="#00ff88" opacity="0.85" />`;
    })
    .join('');

  // 7-day moving average polyline
  const maPoints = values
    .map((_, i) => {
      const start = Math.max(0, i - 6);
      const slice = values.slice(start, i + 1);
      const avg = slice.reduce((a, b) => a + b, 0) / slice.length;
      const x = padX + (n === 1 ? plotW / 2 : ((i + 0.5) / n) * plotW);
      const y = h - padY - (avg / maxVal) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return `
    <svg class="trend-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <line x1="${padX}" y1="${h - padY}" x2="${w - padX}" y2="${h - padY}" stroke="#222" stroke-width="1" />
      <line x1="${padX}" y1="${padY}" x2="${w - padX}" y2="${padY}" stroke="#141414" stroke-dasharray="3,3" stroke-width="1" />
      ${bars}
      ${n > 1 ? `<polyline fill="none" stroke="#ffb000" stroke-width="2" points="${maPoints}" />` : ''}
      <text x="${padX}" y="12" fill="#6e6e6e" font-size="10" font-family="Roboto Mono, monospace">MAX: ${
        metricKey === 'duePlanks' ? formatDuration(maxVal) : maxVal
      } | AMBER: 7D MOVING AVG</text>
    </svg>
  `;
}

function renderAnalyticsView() {
  const data = computeAnalytics(state.logs, state.settings, state.analyticsRange);
  const ranges = ['TODAY', '7D', '30D', 'ALL'];
  const rangeBtns = ranges
    .map(
      (r) =>
        `<button class="btn-sm ${state.analyticsRange === r ? 'btn-accent' : ''}" data-range="${r}">${r}</button>`
    )
    .join('');

  const metricOptions = [
    { key: 'disciplineScore', label: 'DISCIPLINE SCORE' },
    { key: 'activeHours', label: 'ACTIVE HOURS' },
    ...METRICS.map((m) => ({ key: m.key, label: m.label })),
  ]
    .map(
      (opt) =>
        `<option value="${opt.key}" ${state.trendMetric === opt.key ? 'selected' : ''}>${opt.label}</option>`
    )
    .join('');

  // Volume & Daily Averages
  const metricBreakdown = METRICS.map((m) => {
    const total = data.totals[m.key];
    const avg = total / data.daysCount;
    const goal = state.settings.dailyGoals[m.key] || 1;
    const pct = Math.min(100, Math.round((avg / goal) * 100));
    const totalStr = m.key === 'duePlanks' ? formatDuration(total) : `${total}${m.unit}`;
    const avgStr = m.key === 'duePlanks' ? formatDuration(avg) : `${avg.toFixed(1)}${m.unit}`;
    return `
      <div class="bar-row">
        <span class="muted">${m.short}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        <span class="bar-val">${totalStr} <span class="muted">(${avgStr}/d)</span></span>
      </div>
    `;
  }).join('');

  // Heatmap (last up to 14 days in view for readability)
  const hmDates = data.dateKeys.slice(-14).reverse();
  const hmGlyphs = ['·', '░', '▒', '▓', '█'];
  const hmRows = hmDates
    .map((dk) => {
      const cells = Array.from({ length: 24 }, (_, h) => {
        const e = getHourEntry(state.logs, dk, h);
        const lvl = hourIntensityScore(e);
        return `<div class="hm-cell hm-${lvl}" data-hm="${dk}:${h}" title="${dk} ${pad2(h)}:00">${hmGlyphs[lvl]}</div>`;
      }).join('');
      return `
        <div class="heatmap-row">
          <span class="heatmap-date">${dk}</span>
          ${cells}
        </div>
      `;
    })
    .join('');

  // Circadian profile
  const maxHourlyScore = Math.max(1, ...data.hourlyProfile.map((p) => p.totalVolumeScore));
  const circadianBars = data.hourlyProfile
    .map((p) => {
      const pct = Math.round((p.totalVolumeScore / maxHourlyScore) * 100);
      return `
        <div class="bar-row">
          <span class="muted">${pad2(p.hour)}:00</span>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
          <span class="bar-val">${p.activeDays}d active</span>
        </div>
      `;
    })
    .join('');

  let inspectText = 'Click any heatmap cell to inspect hourly breakdown.';
  if (state.inspectedHeatmapCell) {
    const [dk, hStr] = state.inspectedHeatmapCell.split(':');
    const e = getHourEntry(state.logs, dk, Number(hStr));
    inspectText = `${dk} @ ${pad2(hStr)}:00 => FACE:${e.faceWashed ? 'YES' : 'NO'} | PLANK:${formatDuration(
      e.duePlanks
    )} | CHEST:${e.pesudochestLifts} | SQUATS:${e.squats} | CURLS:${e.sideCurls} | HIIT:${e.hiit}m | AFFIRM:${
      e.affirmations
    }`;
  }

  return `
    <section class="term-section">
      <div class="term-header">
        <span class="term-title">ANALYTICS ENGINE // RANGE: ${data.rangeKey} (${data.daysCount}D)</span>
        <div class="btn-group">${rangeBtns}</div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">AVG DISCIPLINE</div>
          <div class="kpi-value accent">${data.avgDiscipline}/100</div>
          <div class="kpi-sub">Goal-weighted score</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">HOURLY CONSISTENCY</div>
          <div class="kpi-value">${data.consistencyPct}%</div>
          <div class="kpi-sub">${data.totalActiveHours} / ${data.possibleHours} hrs</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">DAY STREAK</div>
          <div class="kpi-value amber">${data.streaks.currentDayStreak}d</div>
          <div class="kpi-sub">Best: ${data.streaks.longestDayStreak}d</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">HOUR STREAK / PEAK</div>
          <div class="kpi-value">${data.streaks.currentHourStreak}h</div>
          <div class="kpi-sub">Peak hr: ${pad2(data.peakHour.hour)}:00</div>
        </div>
      </div>
    </section>

    <section class="term-section">
      <div class="term-header">
        <span class="term-title">VOLUME &amp; DAILY GOAL PACE</span>
        <span class="muted">TOTAL (AVG/DAY vs GOAL)</span>
      </div>
      ${metricBreakdown}
    </section>

    <section class="term-section">
      <div class="term-header">
        <span class="term-title">DAILY TREND // ${state.trendMetric}</span>
        <select id="trend-metric-select" class="btn-sm">${metricOptions}</select>
      </div>
      ${renderTrendSVG(data.dailySeries, state.trendMetric)}
    </section>

    <section class="term-section">
      <div class="term-header">
        <span class="term-title">24H ACTIVITY HEATMAP (LAST ${hmDates.length} DAYS)</span>
        <span class="muted">· 0 &nbsp; ░ 1 &nbsp; ▒ 2 &nbsp; ▓ 3 &nbsp; █ 4</span>
      </div>
      <div class="heatmap-wrap">
        <div class="heatmap-grid">${hmRows}</div>
      </div>
      <div class="hm-inspect">${escapeHtml(inspectText)}</div>
    </section>

    <section class="term-section">
      <div class="term-header">
        <span class="term-title">CIRCADIAN PROFILE (00:00 - 23:00)</span>
        <span class="muted">PEAK: ${pad2(data.peakHour.hour)}:00</span>
      </div>
      ${circadianBars}
    </section>

    <section class="term-section">
      <div class="term-header">
        <span class="term-title">ALL-TIME PERSONAL RECORDS</span>
      </div>
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">BEST DAY SCORE</div>
          <div class="kpi-value accent">${data.records.bestDay.disciplineScore}/100</div>
          <div class="kpi-sub">${data.records.bestDay.dateKey}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">MAX PLANK (1H)</div>
          <div class="kpi-value">${formatDuration(data.records.maxPlankHour.value)}</div>
          <div class="kpi-sub">${data.records.maxPlankHour.dateKey} ${data.records.maxPlankHour.hour}:00</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">MAX SQUATS (1D)</div>
          <div class="kpi-value">${data.records.maxSquatsDay.value}</div>
          <div class="kpi-sub">${data.records.maxSquatsDay.dateKey}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">MAX CHEST / CURLS (1D)</div>
          <div class="kpi-value">${data.records.maxChestDay.value} / ${data.records.maxCurlsDay.value}</div>
          <div class="kpi-sub">HIIT best: ${data.records.maxHiitDay.value}m</div>
        </div>
      </div>
    </section>
  `;
}

function renderDataView() {
  const g = state.settings.dailyGoals;
  const totalDays = Object.keys(state.logs).length;
  const totalHours = Object.values(state.logs).reduce((acc, d) => acc + Object.keys(d).length, 0);

  return `
    <section class="term-section">
      <div class="term-header">
        <span class="term-title">DAILY TARGETS (FOR DISCIPLINE SCORE)</span>
        <button class="btn-sm btn-accent" data-action="save-goals">SAVE TARGETS</button>
      </div>
      <div class="goals-grid">
        <div class="goal-field"><label class="muted">activeHours / day</label><input id="goal-activeHours" type="number" min="1" max="24" value="${g.activeHours}" /></div>
        <div class="goal-field"><label class="muted">faceWashed (hrs/day)</label><input id="goal-faceWashed" type="number" min="1" value="${g.faceWashed}" /></div>
        <div class="goal-field"><label class="muted">duePlanks (sec/day)</label><input id="goal-duePlanks" type="number" min="1" value="${g.duePlanks}" /></div>
        <div class="goal-field"><label class="muted">pesudochestLifts / day</label><input id="goal-pesudochestLifts" type="number" min="1" value="${g.pesudochestLifts}" /></div>
        <div class="goal-field"><label class="muted">squats / day</label><input id="goal-squats" type="number" min="1" value="${g.squats}" /></div>
        <div class="goal-field"><label class="muted">sideCurls / day</label><input id="goal-sideCurls" type="number" min="1" value="${g.sideCurls}" /></div>
        <div class="goal-field"><label class="muted">hiit (min/day)</label><input id="goal-hiit" type="number" min="1" value="${g.hiit}" /></div>
        <div class="goal-field"><label class="muted">affirmations / day</label><input id="goal-affirmations" type="number" min="1" value="${g.affirmations}" /></div>
      </div>
    </section>

    <section class="term-section">
      <div class="term-header">
        <span class="term-title">BACKUP &amp; DATA MANAGEMENT</span>
        <span class="muted">${totalDays} days | ${totalHours} logged hours</span>
      </div>
      <div class="btn-group">
        <button class="btn-accent" data-action="export-json">EXPORT JSON</button>
        <button class="btn-accent" data-action="export-csv">EXPORT CSV</button>
        <label class="btn-sm" style="border:1px solid var(--border-strong); padding:3px 8px; cursor:pointer;">
          IMPORT JSON
          <input id="import-json-input" type="file" accept=".json,application/json" style="display:none;" />
        </label>
        <button data-action="seed-demo">SEED 14D DEMO</button>
        <button class="btn-danger" data-action="wipe-all">WIPE ALL DATA</button>
      </div>
    </section>

    <section class="term-section">
      <div class="term-header">
        <span class="term-title">PWA &amp; SYSTEM STATUS</span>
      </div>
      <div class="muted" style="display:flex; flex-direction:column; gap:6px;">
        <div>SERVICE WORKER: <span class="accent">${state.swStatus}</span></div>
        <div>FONT: Roboto Mono | THEME: Pitch Black (#000000)</div>
        <div>SHORTCUTS: [1-4] Switch Views | [f] Toggle faceWashed | [t] Plank Timer | [[] / []] Prev/Next Hour | [/] CLI Focus</div>
        ${
          state.deferredInstallPrompt
            ? `<div><button class="btn-accent" data-action="install-pwa">INSTALL S8FTY PWA</button></div>`
            : `<div>INSTALL: Use browser menu ("Install App" / "Add to Home Screen") if not already installed.</div>`
        }
      </div>
    </section>
  `;
}

function render() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === state.view);
  });

  if (state.view === 'log') viewContainer.innerHTML = renderLogView();
  else if (state.view === 'timeline') viewContainer.innerHTML = renderTimelineView();
  else if (state.view === 'analytics') viewContainer.innerHTML = renderAnalyticsView();
  else if (state.view === 'data') viewContainer.innerHTML = renderDataView();

  bindViewEvents();
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function bindViewEvents() {
  viewContainer.querySelectorAll('[data-hour]').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedHour = Number(el.dataset.hour);
      render();
    });
  });

  viewContainer.querySelectorAll('[data-jump-hour]').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedHour = Number(el.dataset.jumpHour);
      state.view = 'log';
      render();
    });
  });

  viewContainer.querySelectorAll('[data-toggle]').forEach((el) => {
    el.addEventListener('click', () => mutateMetric(el.dataset.toggle, null, false));
  });

  viewContainer.querySelectorAll('[data-inc]').forEach((el) => {
    const [key, val] = el.dataset.inc.split(':');
    el.addEventListener('click', () => mutateMetric(key, Number(val), false));
  });

  viewContainer.querySelectorAll('[data-range]').forEach((el) => {
    el.addEventListener('click', () => {
      state.analyticsRange = el.dataset.range;
      render();
    });
  });

  viewContainer.querySelectorAll('[data-hm]').forEach((el) => {
    el.addEventListener('click', () => {
      state.inspectedHeatmapCell = el.dataset.hm;
      render();
    });
  });

  const trendSel = document.getElementById('trend-metric-select');
  if (trendSel) {
    trendSel.addEventListener('change', (e) => {
      state.trendMetric = e.target.value;
      render();
    });
  }

  const affirmInput = document.getElementById('affirm-text-input');
  if (affirmInput) {
    affirmInput.addEventListener('change', (e) => {
      setAffirmationText(e.target.value, true);
      render();
    });
  }

  const importInput = document.getElementById('import-json-input');
  if (importInput) {
    importInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed.logs || typeof parsed.logs !== 'object') {
          throw new Error('Invalid S8FTY backup format');
        }
        state.logs = parsed.logs;
        saveAllLogs(state.logs);
        if (parsed.settings?.dailyGoals) {
          state.settings = {
            dailyGoals: { ...DEFAULT_SETTINGS.dailyGoals, ...parsed.settings.dailyGoals },
          };
          saveSettings(state.settings);
        }
        setCliMsg('IMPORTED JSON BACKUP SUCCESSFULLY.');
        render();
      } catch (err) {
        setCliMsg(`IMPORT FAILED: ${err.message}`, true);
      }
    });
  }

  viewContainer.querySelectorAll('[data-action]').forEach((el) => {
    el.addEventListener('click', async () => {
      const act = el.dataset.action;
      if (act === 'prev-day') {
        state.selectedDate = shiftDateKey(state.selectedDate, -1);
        render();
      } else if (act === 'next-day') {
        state.selectedDate = shiftDateKey(state.selectedDate, 1);
        render();
      } else if (act === 'today') {
        state.selectedDate = toDateKey(new Date());
        state.selectedHour = new Date().getHours();
        render();
      } else if (act === 'prev-hour') {
        state.selectedHour = (state.selectedHour + 23) % 24;
        render();
      } else if (act === 'next-hour') {
        state.selectedHour = (state.selectedHour + 1) % 24;
        render();
      } else if (act === 'now-hour') {
        state.selectedDate = toDateKey(new Date());
        state.selectedHour = new Date().getHours();
        render();
      } else if (act === 'clear-hour') {
        state.logs = updateHourEntry(state.logs, state.selectedDate, state.selectedHour, () =>
          createEmptyHour()
        );
        setCliMsg(`CLEARED ${state.selectedDate} ${pad2(state.selectedHour)}:00`);
        render();
      } else if (act === 'toggle-plank') {
        togglePlankTimer();
      } else if (act === 'cycle-affirm') {
        const prompt = DEFAULT_AFFIRMATIONS[state.affirmIdx % DEFAULT_AFFIRMATIONS.length];
        state.affirmIdx++;
        state.logs = updateHourEntry(state.logs, state.selectedDate, state.selectedHour, (e) => ({
          ...e,
          affirmations: e.affirmations + 1,
          affirmationText: prompt,
        }));
        render();
      } else if (act === 'save-goals') {
        const nextGoals = { ...state.settings.dailyGoals };
        for (const k of Object.keys(nextGoals)) {
          const inp = document.getElementById(`goal-${k}`);
          if (inp) nextGoals[k] = Math.max(1, Number(inp.value) || 1);
        }
        state.settings = { dailyGoals: nextGoals };
        saveSettings(state.settings);
        setCliMsg('DAILY TARGETS SAVED.');
        render();
      } else if (act === 'export-json') {
        downloadFile(
          `s8fty-backup-${toDateKey(new Date())}.json`,
          exportAsJSON(state.logs, state.settings),
          'application/json'
        );
        setCliMsg('EXPORTED JSON BACKUP.');
      } else if (act === 'export-csv') {
        downloadFile(
          `s8fty-hourly-${toDateKey(new Date())}.csv`,
          exportAsCSV(state.logs),
          'text/csv'
        );
        setCliMsg('EXPORTED CSV.');
      } else if (act === 'seed-demo') {
        state.logs = seedDemoLogs(14);
        setCliMsg('SEEDED 14 DAYS OF DEMO DATA.');
        render();
      } else if (act === 'wipe-all') {
        if (confirm('WIPE ALL S8FTY DATA? This cannot be undone.')) {
          state.logs = {};
          saveAllLogs({});
          setCliMsg('ALL DATA WIPED.');
          render();
        }
      } else if (act === 'install-pwa' && state.deferredInstallPrompt) {
        state.deferredInstallPrompt.prompt();
        await state.deferredInstallPrompt.userChoice;
        state.deferredInstallPrompt = null;
        render();
      }
    });
  });
}

function handleCliCommand(raw) {
  const input = raw.trim();
  if (!input) return;

  const parts = input.match(/(?:[^\s"]+|"[^"]*")+/g) || [];
  const cmd = (parts[0] || '').toLowerCase();
  const arg1 = (parts[1] || '').replace(/^"|"$/g, '');

  const aliases = {
    face: 'faceWashed',
    facewashed: 'faceWashed',
    facewshed: 'faceWashed',
    plank: 'duePlanks',
    planks: 'duePlanks',
    dueplanks: 'duePlanks',
    chest: 'pesudochestLifts',
    pesudochestlifts: 'pesudochestLifts',
    squat: 'squats',
    squats: 'squats',
    curl: 'sideCurls',
    curls: 'sideCurls',
    sidecurls: 'sideCurls',
    hiit: 'hiit',
    affirm: 'affirmations',
    affirmation: 'affirmations',
    affirmations: 'affirmations',
  };

  if (cmd === 'help' || cmd === '?') {
    setCliMsg(
      'CMDS: face [0|1] | plank [=]SEC | chest [=]N | squats [=]N | curls [=]N | hiit [=]MIN | affirm [=]N|"text" | hour 0..23 | today | clear'
    );
    return;
  }

  if (cmd === 'hour') {
    const h = Number(arg1);
    if (Number.isInteger(h) && h >= 0 && h <= 23) {
      state.selectedHour = h;
      state.view = 'log';
      setCliMsg(`SWITCHED TO ${pad2(h)}:00`);
      render();
    } else {
      setCliMsg('ERR: hour must be 0..23', true);
    }
    return;
  }

  if (cmd === 'today') {
    state.selectedDate = toDateKey(new Date());
    state.selectedHour = new Date().getHours();
    setCliMsg(`JUMPED TO TODAY ${pad2(state.selectedHour)}:00`);
    render();
    return;
  }

  if (cmd === 'clear') {
    state.logs = updateHourEntry(state.logs, state.selectedDate, state.selectedHour, () =>
      createEmptyHour()
    );
    setCliMsg(`CLEARED ${state.selectedDate} ${pad2(state.selectedHour)}:00`);
    render();
    return;
  }

  const metricKey = aliases[cmd];
  if (!metricKey) {
    setCliMsg(`UNKNOWN CMD "${cmd}". Type "help".`, true);
    return;
  }

  if (metricKey === 'faceWashed') {
    if (arg1 === '1' || arg1 === 'true' || arg1 === 'yes') mutateMetric('faceWashed', true, true);
    else if (arg1 === '0' || arg1 === 'false' || arg1 === 'no') mutateMetric('faceWashed', false, true);
    else mutateMetric('faceWashed', null, false);
    setCliMsg(`UPDATED faceWashed @ ${pad2(state.selectedHour)}:00`);
    return;
  }

  if (metricKey === 'affirmations' && arg1 && isNaN(Number(arg1.replace(/^=/, '')))) {
    state.logs = updateHourEntry(state.logs, state.selectedDate, state.selectedHour, (e) => ({
      ...e,
      affirmations: e.affirmations + 1,
      affirmationText: arg1,
    }));
    setCliMsg(`LOGGED AFFIRMATION +1 "${arg1}"`);
    render();
    return;
  }

  const isAbs = arg1.startsWith('=');
  const num = arg1 ? Number(arg1.replace(/^=/, '')) : 1;
  if (isNaN(num)) {
    setCliMsg(`ERR: expected number for ${cmd}`, true);
    return;
  }
  mutateMetric(metricKey, num, isAbs);
  setCliMsg(`${isAbs ? 'SET' : 'ADDED'} ${metricKey} ${isAbs ? '=' : '+'}${num} @ ${pad2(state.selectedHour)}:00`);
}

// Global listeners
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.view = btn.dataset.view;
    render();
  });
});

plankPillEl.addEventListener('click', togglePlankTimer);

cliForm.addEventListener('submit', (e) => {
  e.preventDefault();
  handleCliCommand(cliInput.value);
  cliInput.value = '';
});

document.addEventListener('keydown', (e) => {
  const activeTag = document.activeElement?.tagName;
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') {
    if (e.key === 'Escape') document.activeElement.blur();
    return;
  }
  if (e.key === '1') { state.view = 'log'; render(); }
  else if (e.key === '2') { state.view = 'timeline'; render(); }
  else if (e.key === '3') { state.view = 'analytics'; render(); }
  else if (e.key === '4') { state.view = 'data'; render(); }
  else if (e.key.toLowerCase() === 'f') { mutateMetric('faceWashed', null, false); }
  else if (e.key.toLowerCase() === 't') { togglePlankTimer(); }
  else if (e.key === '[') { state.selectedHour = (state.selectedHour + 23) % 24; render(); }
  else if (e.key === ']') { state.selectedHour = (state.selectedHour + 1) % 24; render(); }
  else if (e.key === '/') { e.preventDefault(); cliInput.focus(); }
});

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.deferredInstallPrompt = e;
  if (state.view === 'data') render();
});

async function registerSW() {
  if (!('serviceWorker' in navigator)) {
    state.swStatus = 'UNSUPPORTED';
    return;
  }
  try {
    const reg = await navigator.serviceWorker.register('./sw.js');
    state.swStatus = reg.active ? 'ACTIVE (OFFLINE READY)' : 'REGISTERED';
  } catch {
    state.swStatus = 'REGISTRATION FAILED';
  }
}

updateClock();
setInterval(updateClock, 1000);
registerSW();
render();
