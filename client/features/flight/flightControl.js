import { generateUUID, nowSecAligned, formatDuration } from "../shared/utils.js";
import { updateFlightSummary, flightSummaries } from "./summary.js";
import { resetChecklistForm } from "../checklist/checklist.js";
import { showToast } from "../shared/toast.js";
import { showAlert } from "../shared/alertModal.js";

let flightId = null;
let started = false;
let takeoffTime = null;
let landTime = null;
let flightDuration = null;
let flightDurationSec = null;
let isSavedToServer = false;
let tempFlightData = {};        // ⭐ Lưu tạm trong bộ nhớ

let summaryApplied = false;
let summaryLastDurationSec = null;

let manualTimeSectionEl = null;
let manualSegments = [];
let flightSegments = [];
let currentSegmentTakeoff = null;
let manualOverrideApplied = false;

let segmentHistorySectionEl = null;

function ensureSegmentHistorySection() {
  if (segmentHistorySectionEl) return segmentHistorySectionEl;
  const section = document.getElementById("segmentHistorySection");
  if (!section) return null;

  section.innerHTML = `
    <div class="manual-time-panel segment-history-panel">
      <div class="manual-time-header">
        <div class="manual-time-title">飛行履歴</div>
      </div>

      <div class="manual-time-table-wrap">
        <table class="manual-time-table">
          <thead>
            <tr>
              <th>離陸時間</th>
              <th>着陸時間</th>
              <th>飛行時間</th>
            </tr>
          </thead>
          <tbody id="segmentHistoryBody"></tbody>
        </table>
      </div>

      <div class="manual-total-row">
        <div class="form-field no-arrow">
          <label>総飛行時間</label>
          <input id="segmentHistoryTotal" type="text" readonly />
        </div>
      </div>
    </div>
  `;

  segmentHistorySectionEl = section;
  return segmentHistorySectionEl;
}

function renderSegmentHistoryUI() {
  // If manual editor is open, keep history hidden to avoid duplication.
  if (manualTimeSectionEl && manualTimeSectionEl.style.display === "block") {
    const existing = ensureSegmentHistorySection();
    if (existing) existing.style.display = "none";
    return;
  }

  const section = ensureSegmentHistorySection();
  if (!section) return;

  const body = section.querySelector("#segmentHistoryBody");
  const totalEl = section.querySelector("#segmentHistoryTotal");
  if (!body || !totalEl) return;

  const fmt = getTimeFmt();
  const completed = flightSegments || [];
  const inProgress = currentSegmentTakeoff ? [{ takeoff: currentSegmentTakeoff, land: null, durationSec: null, _inProgress: true }] : [];
  const rows = [...completed, ...inProgress];

  // show only when there is something to display
  if (!rows.length) {
    section.style.display = "none";
    body.innerHTML = "";
    totalEl.value = "";
    return;
  }

  section.style.display = "block";
  body.innerHTML = "";

  rows.forEach((seg) => {
    const tr = document.createElement("tr");
    const off = seg.takeoff ? seg.takeoff.toLocaleTimeString("ja-JP", fmt) : "-";
    const on = seg.land ? seg.land.toLocaleTimeString("ja-JP", fmt) : "-";
    const dur = Number.isFinite(seg.durationSec) ? formatHms(seg.durationSec) : "-";
    tr.innerHTML = `
      <td>${off}</td>
      <td>${on}</td>
      <td>${dur}</td>
    `;
    body.appendChild(tr);
  });

  const totalSec = sumSegmentsSeconds(completed);
  totalEl.value = formatHms(totalSec);
}

function getTimeFmt() {
  return { hour12: false, hour: "2-digit", minute: "2-digit" };
}

function roundSecondsToMinute(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(0, Math.round(n / 60) * 60);
}

function sumSegmentsSeconds(segments) {
  return (segments || []).reduce(
    (sum, s) => sum + (Number.isFinite(s?.durationSec) ? s.durationSec : 0),
    0
  );
}

function renderFlightStatus({ inProgressTakeoff = null } = {}) {
  const statusEl = document.getElementById("flightStatus");
  if (!statusEl || !flightId) return;

  // Hide raw status from UI (still used by PDF export)
  statusEl.classList.add("hidden-for-ui");

  const fmt = getTimeFmt();

  const completed = flightSegments || [];
  const totalSec = sumSegmentsSeconds(completed);
  const totalText = formatDuration(totalSec);
  const overallOff = completed.length ? completed[0].takeoff : (takeoffTime || inProgressTakeoff);
  const overallOn = completed.length ? completed[completed.length - 1].land : landTime;

  const lines = [];

  if (overallOff && overallOn && completed.length) {
    lines.push(`✅フライトID ${flightId}`);
    lines.push(`🚁離陸時間：${overallOff.toLocaleTimeString("ja-JP", fmt)}`);
    lines.push(`🚁着陸時間：${overallOn.toLocaleTimeString("ja-JP", fmt)}`);
    lines.push(`フライト時間：${totalText}`);
  } else if (inProgressTakeoff) {
    // During a segment: show takeoff line, but do not emit landing/time lines yet.
    lines.push(`🚁 離陸時間：${inProgressTakeoff.toLocaleTimeString("ja-JP", fmt)}`);
  } else if (flightId) {
    lines.push(`フライトID ${flightId} で飛行準備完了`);
  }

  if (completed.length) {
    lines.push("区間履歴：");
    completed.forEach((seg, idx) => {
      const off = seg.takeoff?.toLocaleTimeString("ja-JP", fmt) || "-";
      const on = seg.land?.toLocaleTimeString("ja-JP", fmt) || "-";
      const dur = Number.isFinite(seg.durationSec) ? formatHms(seg.durationSec) : "-";
      // IMPORTANT: avoid using labels like '離陸時間：' here (PDF regex matches first occurrence).
      lines.push(`${idx + 1}回目 ${off} → ${on}（${dur}）`);
    });
  }

  statusEl.innerText = lines.join("\n");

  // Render pretty UI separately (but keep hidden during manual editing)
  renderSegmentHistoryUI();
}

function formatHms(totalSeconds) {
  // Display durations as HH:MM (no seconds)
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const totalMin = Math.max(0, Math.round(safe / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}`;
}

function formatLocalTime(date) {
  // Persist as ISO-8601 with an explicit local timezone offset.
  // Example: 2025-12-25T10:03:00+07:00
  // - Unambiguous and Safari-safe
  // - Preserves local calendar date for date-based filtering
  const d = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(d.getTime())) return "";

  const pad = (n) => String(n).padStart(2, "0");
  const y = d.getFullYear();
  const mo = pad(d.getMonth() + 1);
  const da = pad(d.getDate());
  const h = pad(d.getHours());
  const mi = pad(d.getMinutes());
  const s = pad(d.getSeconds());

  const offsetMin = -d.getTimezoneOffset(); // minutes east of UTC
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const oh = pad(Math.floor(abs / 60));
  const om = pad(abs % 60);

  return `${y}-${mo}-${da}T${h}:${mi}:${s}${sign}${oh}:${om}`;
}

function getFieldEl(id, globalFallback) {
  if (typeof globalFallback !== "undefined" && globalFallback) return globalFallback;
  return document.getElementById(id);
}

function ensureFlightInitialized() {
  if (flightId) return true;

  const pilotEl = getFieldEl("pilotSelect", (typeof pilotSelect !== "undefined" ? pilotSelect : undefined));
  const droneEl = getFieldEl("droneSelect", (typeof droneSelect !== "undefined" ? droneSelect : undefined));
  const purposeEl = getFieldEl("purposeSelect", (typeof purposeSelect !== "undefined" ? purposeSelect : undefined));
  const locationEl = getFieldEl("flightLocation", (typeof flightLocation !== "undefined" ? flightLocation : undefined));

  const pilot = pilotEl?.value || "";
  const drone = droneEl?.value || "";
  const purpose = purposeEl?.value || "";
  const location = locationEl?.value || "";

  if (!pilot || !drone || !purpose) {
    showToast("操縦者・機体・目的を選択してください。", "warning");
    return false;
  }

  // Cache inputs (same payload shape as before)
  tempFlightData = {
    pilot,
    drone,
    purpose,
    location,
    preChecks: (() => {
      const items = [];
      document.querySelectorAll("#preCheckList .check-item").forEach(row => {
        const item = row.dataset.checkItem;
        const status = row.dataset.status;
        if (item && status) {
          items.push({ item, status });
        }
      });
      return items;
    })(),
    // postChecks: [...document.querySelectorAll("#postCheckList input:checked")].map((c) => c.value),
    noIssues: document.getElementById("noIssues")?.checked,
    landingComment: document.getElementById("landingComment")?.value?.trim() || "",
    flightSquawk: document.getElementById("flightSquawk")?.value?.trim() || "",
    actionDate: document.getElementById("actionDate")?.value || "",
    correctiveAction: document.getElementById("correctiveAction")?.value?.trim() || "",
  };

  // Reset state for a new flight
  isSavedToServer = false;
  flightDurationSec = null;
  flightDuration = null;
  started = false;
  takeoffTime = null;
  landTime = null;
  manualSegments = [];
  flightSegments = [];
  currentSegmentTakeoff = null;
  manualOverrideApplied = false;
  summaryApplied = false;
  summaryLastDurationSec = null;

  // Previously we locked certain inputs at start; that behavior was removed to allow
  // checklists and post-landing fields to remain editable at any time.

  flightId = generateUUID();
  renderFlightStatus();

  const startEl = document.getElementById("startBtn");
  if (startEl) startEl.disabled = true;

  const takeoffEl = document.getElementById("takeoffBtn");
  if (takeoffEl) takeoffEl.disabled = false;

  return true;
}

// ===============================
// 🔵 保存して飛行開始
// ===============================
export function saveAndStart() {
  // Deprecated: button is hidden, but keep this callable for backward compatibility.
  ensureFlightInitialized();
}

function applyDurationToSummary(pilot, drone, newDurationSec) {
  const safeNew = Number.isFinite(newDurationSec) ? Math.max(0, Math.floor(newDurationSec)) : 0;

  if (!summaryApplied) {
    updateFlightSummary(pilot, drone, safeNew);
    summaryApplied = true;
    summaryLastDurationSec = safeNew;
    return;
  }

  const prev = Number.isFinite(summaryLastDurationSec) ? summaryLastDurationSec : 0;
  const delta = safeNew - prev;
  if (delta === 0) return;

  if (!flightSummaries.drones[drone]) flightSummaries.drones[drone] = 0;
  if (!flightSummaries.pilots[pilot]) flightSummaries.pilots[pilot] = 0;

  flightSummaries.drones[drone] = Math.max(0, (flightSummaries.drones[drone] || 0) + delta);
  flightSummaries.pilots[pilot] = Math.max(0, (flightSummaries.pilots[pilot] || 0) + delta);
  summaryLastDurationSec = safeNew;
}


// ===============================
// 🟢 離陸
// ===============================
export function takeoff() {
  if (!flightId) {
    const ok = ensureFlightInitialized();
    if (!ok) return;
  }

  if (manualOverrideApplied) {
    showAlert("後から入力のデータがあるため、離陸/着陸ボタンは使用できません。", "注意", "warning");
    return;
  }

  if (started) {
    showAlert("既に離陸しています。着陸してください。", "注意", "warning");
    return;
  }

  started = true;
  currentSegmentTakeoff = nowSecAligned();
  if (!takeoffTime) takeoffTime = currentSegmentTakeoff;

  // mark as not saved if user restarts takeoff flow
  isSavedToServer = false;

  renderFlightStatus({ inProgressTakeoff: currentSegmentTakeoff });

  takeoffBtn.disabled = true;
  takeoffBtn.classList.replace("blue", "gray");
  landBtn.disabled = false;
}


// ===============================
// 🔴 着陸
// ===============================
export function land() {
  if (!started) {
    showAlert("離陸していません。", "注意", "warning");
    return;
  }

  if (!currentSegmentTakeoff) {
    showAlert("離陸時間がありません。", "注意", "warning");
    return;
  }

  const landedAt = nowSecAligned();
  const rawDiffSec = Math.max(0, Math.round((landedAt - currentSegmentTakeoff) / 1000));
  const diffSec = roundSecondsToMinute(rawDiffSec);

  flightSegments.push({ takeoff: currentSegmentTakeoff, land: landedAt, durationSec: diffSec });
  // keep manual table in sync if user opens it later
  manualSegments = flightSegments.map(s => ({ off: s.takeoff, on: s.land, durationSec: s.durationSec }));

  started = false;
  currentSegmentTakeoff = null;

  landTime = landedAt;
  flightDurationSec = sumSegmentsSeconds(flightSegments);
  flightDuration = formatDuration(flightDurationSec);

  renderFlightStatus();

  landBtn.disabled = true;
  landBtn.classList.replace("red", "gray");

  // allow multiple segments (take off again) until saved
  takeoffBtn.disabled = false;
  takeoffBtn.classList.replace("gray", "blue");

  applyDurationToSummary(pilotSelect.value, droneSelect.value, flightDurationSec);
}

function parseLocalDateTimeInput(value) {
  // value from <input type="datetime-local"> e.g. "2025-12-23T14:30" or "2025-12-23T14:30:15"
  if (!value) return null;
  const m = value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/
  );
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6] || "0");
  const d = new Date(year, month - 1, day, hour, minute, second, 0);
  return Number.isFinite(d.getTime()) ? d : null;
}

function parseHmsToSeconds(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  const m = trimmed.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const s = Number(m[3] || "0");
  if (![h, min, s].every(Number.isFinite)) return null;
  if (min < 0 || min > 59 || s < 0 || s > 59 || h < 0) return null;
  return h * 3600 + min * 60 + s;
}

function parseHmsToSecondsStrict(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  // Require HH:MM (minutes mandatory)
  const m = trimmed.match(/^(\d+):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (![h, min].every(Number.isFinite)) return null;
  if (min < 0 || min > 59 || h < 0) return null;
  return h * 3600 + min * 60;
}

// Parse duration input which may be either:
// - a plain integer number of minutes (e.g. "20")
// - an HH:MM string (e.g. "00:20" or "1:30")
// - (fallback) other h:m[:s] formats handled by parseHmsToSeconds
function parseDurationInputToSeconds(value) {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;

  // Digits-only: treat as minutes
  if (/^\d+$/.test(s)) {
    const m = Number(s);
    if (!Number.isFinite(m) || m < 0) return null;
    return Math.round(m * 60);
  }

  // HH:MM or HH:MM:SS style
  const strict = parseHmsToSecondsStrict(s);
  if (strict !== null) return strict;

  // try looser parser (e.g., H:MM:SS)
  const loose = parseHmsToSeconds(s);
  if (loose !== null) return loose;

  return null;
} 

function formatForDatetimeLocal(date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function ensureManualTimeSection() {
  if (manualTimeSectionEl) return manualTimeSectionEl;
  const section = document.getElementById("manualTimeSection");
  if (!section) return null;

  section.innerHTML = `
    <div class="manual-time-panel">
      <div class="manual-time-header">
        <div class="manual-time-title">手動入力</div>
        <button class="btn secondary" type="button" id="manualAddRow">追加</button>
      </div>


      <div class="manual-time-table-wrap">
        <table class="manual-time-table">
          <thead>
            <tr>
              <th>離陸時間</th>
              <th>着陸時間</th>
              <th>飛行時間(分)</th>
              <th class="manual-col-action">操作</th>
            </tr>
          </thead>
          <tbody id="manualSegmentsBody"></tbody>
        </table>
      </div>

      <div class="manual-total-row">
        <div class="form-field no-arrow">
          <label>総飛行時間（自動計算）</label>
          <input id="manualTotalFlightTime" type="text" readonly />
        </div>
      </div>
    </div>
  `;

  section.querySelector("#manualAddRow")?.addEventListener("click", () => {
    const body = section.querySelector("#manualSegmentsBody");
    if (!body) return;
    body.appendChild(createManualRow());
    recomputeTotalFromSection();
  });

  manualTimeSectionEl = section;
  return manualTimeSectionEl;
}

/**
 * Syncs manual time input from UI to flight state.
 * Reads directly from displayed values on screen, not from user selection events.
 */
function syncManualStateFromSection() {
  const section = manualTimeSectionEl;
  if (!section) return;
  const body = section.querySelector("#manualSegmentsBody");
  if (!body) return;

  const rows = [...body.querySelectorAll("tr")];
  if (rows.length === 0) return;

  const segments = [];
  
  for (const tr of rows) {
    const offEl = tr.querySelector(".manual-off");
    const onEl = tr.querySelector(".manual-on");
    const durMinEl = tr.querySelector(".manual-dur-minute");

    // Read displayed values directly from screen
    const off = parseLocalDateTimeInput(offEl?.value || "");
    const on = parseLocalDateTimeInput(onEl?.value || "");
    
    if (!off || !on) {
      continue;
    }
    
    // Handle overnight flights
    let landingDate = on;
    if (on < off) {
      landingDate = new Date(on.getTime() + 24 * 60 * 60 * 1000);
    }
    
    if (landingDate < off) {
      continue;
    }

    // Calculate duration from displayed times (what user sees on screen)
    // Only use manual selection if explicitly set by user
    let durationSec = null;
    const isManual = durMinEl?.dataset.manual === "true";
    const selectedMin = durMinEl?.value || "";
    
    if (isManual && selectedMin) {
      // User explicitly selected duration - use it
      const minutes = parseInt(selectedMin, 10);
      if (!isNaN(minutes) && minutes >= 0 && minutes < 1000) {
        durationSec = minutes * 60;
      }
    }
    
    // Always calculate from displayed times as fallback/primary source
    if (durationSec === null) {
      durationSec = roundSecondsToMinute(Math.max(0, Math.round((landingDate - off) / 1000)));
    }

    // Ensure dataset is updated for UI consistency
    if (durMinEl && Number.isFinite(durationSec)) {
      durMinEl.dataset.seconds = String(durationSec);
    }

    segments.push({ off, on, durationSec });
  }

  if (segments.length === 0) {
    return;
  }

  const totalSec = segments.reduce(
    (sum, s) => sum + (Number.isFinite(s.durationSec) ? s.durationSec : 0),
    0
  );
  const overallOff = segments[0].off;
  const overallOn = segments[segments.length - 1].on;

  // Update flight state
  manualSegments = segments;
  manualOverrideApplied = true;
  flightSegments = segments.map(s => ({ 
    takeoff: s.off, 
    land: s.on, 
    durationSec: s.durationSec 
  }));
  currentSegmentTakeoff = null;
  started = false;
  takeoffTime = overallOff;
  landTime = overallOn;
  flightDurationSec = totalSec;
  flightDuration = formatDuration(totalSec);

  renderFlightStatus();

  // Disable flight control buttons when manual entry is active
  if (typeof startBtn !== "undefined") startBtn.disabled = true;
  if (typeof takeoffBtn !== "undefined") takeoffBtn.disabled = true;
  if (typeof landBtn !== "undefined") landBtn.disabled = true;

  applyDurationToSummary(pilotSelect.value, droneSelect.value, totalSec);
}

function normalizeManualDurationsToHhmm() {
  // Select dropdown already displays minutes, ensure dataset.seconds is set correctly
  // When saving, minutes will be converted to HH:MM format
  try {
    const rows = document.querySelectorAll("tr");
    rows.forEach((tr) => {
      const durMinEl = tr.querySelector(".manual-dur-minute");
      
      if (durMinEl) {
        const selectedMin = durMinEl.value || "";
        if (selectedMin && selectedMin !== "") {
          const minutes = parseInt(selectedMin, 10);
          if (!isNaN(minutes) && minutes >= 0 && minutes < 1000) {
            const sec = minutes * 60;
            durMinEl.dataset.seconds = String(sec);
          }
        }
      }
    });
  } catch (e) {
    console.warn("Could not normalize manual durations:", e);
  }
} 

function createManualRow({ off = null, on = null, durationSec = null, durationText = "" } = {}) {
  const tr = document.createElement("tr");
  
  // Create select dropdown for minutes only (0-999 minutes) - user selects minutes, then format to HH:MM when saving
  const minutesOptions = Array.from({ length: 1000 }, (_, i) => {
    return `<option value="${i}">${i}分</option>`;
  }).join("");
  
  tr.innerHTML = `
    <td data-label="離陸時間">
      <div class="datetime-input-wrapper">
        <input class="manual-off manual-input" type="datetime-local" step="60" placeholder="時刻を選択" />
      </div>
    </td>
    <td data-label="着陸時間">
      <div class="datetime-input-wrapper">
        <input class="manual-on manual-input" type="datetime-local" step="60" placeholder="時刻を選択" />
      </div>
    </td>
    <td data-label="飛行時間(分)">
      <select class="manual-dur-minute manual-input">
        <option value="">自動計算</option>
        ${minutesOptions}
      </select>
    </td> 
    <td class="manual-col-action" data-label="操作">
      <button class="secondary manual-row-delete" type="button" aria-label="Delete row">削除</button>
    </td>
  `;

  const offEl = tr.querySelector(".manual-off");
  const onEl = tr.querySelector(".manual-on");
  const durMinEl = tr.querySelector(".manual-dur-minute");
  const delBtn = tr.querySelector("button");
  const offPlaceholder = offEl?.parentElement?.querySelector(".datetime-placeholder");
  const onPlaceholder = onEl?.parentElement?.querySelector(".datetime-placeholder");

  // Function to update placeholder visibility
  const updatePlaceholder = (inputEl, placeholderEl) => {
    if (!inputEl || !placeholderEl) return;
    if (inputEl.value) {
      placeholderEl.style.display = "none";
    } else {
      placeholderEl.style.display = "block";
    }
  };

  if (offEl && off) offEl.value = formatForDatetimeLocal(off);
  if (onEl && on) onEl.value = formatForDatetimeLocal(on);

  // Update placeholder visibility initially
  updatePlaceholder(offEl, offPlaceholder);
  updatePlaceholder(onEl, onPlaceholder);

  // Set initial minute value if durationSec is provided
  if (durMinEl) {
    if (Number.isFinite(durationSec)) {
      const totalMinutes = Math.round(durationSec / 60);
      if (totalMinutes >= 0 && totalMinutes < 1000) {
        durMinEl.value = String(totalMinutes);
        durMinEl.dataset.manual = "true";
        durMinEl.dataset.seconds = String(durationSec);
      } else {
        durMinEl.value = "";
        durMinEl.dataset.manual = "false";
      }
    } else if (durationText) {
      // Try to parse durationText as minutes or HH:MM
      // First try as minutes (digits only)
      const minutesOnly = parseInt(durationText.replace(/[^0-9]/g, ""), 10);
      if (!isNaN(minutesOnly) && minutesOnly >= 0 && minutesOnly < 1000) {
        durMinEl.value = String(minutesOnly);
        durMinEl.dataset.manual = "true";
        const sec = minutesOnly * 60;
        durMinEl.dataset.seconds = String(sec);
      } else {
        // Try to parse as HH:MM
        const hmsMatch = durationText.match(/^(\d{1,2}):(\d{2})$/);
        if (hmsMatch) {
          const hours = parseInt(hmsMatch[1], 10);
          const minutes = parseInt(hmsMatch[2], 10);
          if (hours >= 0 && hours < 24 && minutes >= 0 && minutes < 60) {
            const totalMinutes = hours * 60 + minutes;
            if (totalMinutes < 1000) {
              durMinEl.value = String(totalMinutes);
              durMinEl.dataset.manual = "true";
              const sec = totalMinutes * 60;
              durMinEl.dataset.seconds = String(sec);
            } else {
              durMinEl.value = "";
              durMinEl.dataset.manual = "false";
            }
          } else {
            durMinEl.value = "";
            durMinEl.dataset.manual = "false";
          }
        } else {
          durMinEl.value = "";
          durMinEl.dataset.manual = "false";
        }
      }
    } else {
      durMinEl.value = "";
      durMinEl.dataset.manual = "false";
    }
  }

  /**
   * Handles duration dropdown change - marks as manual when user explicitly selects
   */
  const onDurationChange = () => {
    const minValue = durMinEl?.value || "";
    
    if (!minValue || minValue === "") {
      // User cleared selection - switch to auto-calculate mode
      durMinEl.dataset.manual = "false";
      delete durMinEl.dataset.seconds;
      recomputeRow();
      return;
    }

    // User explicitly selected duration - mark as manual
    const minutes = parseInt(minValue, 10);
    if (!isNaN(minutes) && minutes >= 0 && minutes < 1000) {
      const sec = minutes * 60;
      durMinEl.dataset.manual = "true";
      durMinEl.dataset.seconds = String(sec);
      recomputeTotalFromSection();
    }
  };

  /**
   * Recomputes duration for this row based on displayed takeoff/landing times.
   * Updates the dropdown to show calculated value, but only if not manually set.
   */
  const recomputeRow = () => {
    if (!durMinEl || !offEl || !onEl) return;
    
    const offValue = offEl.value || "";
    const onValue = onEl.value || "";
    const offD = parseLocalDateTimeInput(offValue);
    const onD = parseLocalDateTimeInput(onValue);
    const isManual = durMinEl.dataset.manual === "true";

    // If manually set, don't auto-calculate
    if (isManual) {
      recomputeTotalFromSection();
      return;
    }

    // Auto-calculate from displayed times
    if (!offD || !onD) {
      durMinEl.value = "";
      durMinEl.selectedIndex = 0;
      delete durMinEl.dataset.seconds;
      durMinEl.dataset.manual = "false";
      recomputeTotalFromSection();
      return;
    }

    // Handle overnight flights
    let landingDate = onD;
    if (onD < offD) {
      landingDate = new Date(onD.getTime() + 24 * 60 * 60 * 1000);
    }

    if (landingDate < offD) {
      durMinEl.value = "";
      durMinEl.selectedIndex = 0;
      delete durMinEl.dataset.seconds;
      durMinEl.dataset.manual = "false";
      recomputeTotalFromSection();
      return;
    }

    // Calculate and update display
    const sec = roundSecondsToMinute(Math.max(0, Math.round((landingDate - offD) / 1000)));
    const totalMinutes = Math.round(sec / 60);
    
    if (totalMinutes >= 0 && totalMinutes < 1000) {
      // Find and select the matching option
      const minutesValue = String(totalMinutes);
      let found = false;
      
      for (let i = 0; i < durMinEl.options.length; i++) {
        if (durMinEl.options[i].value === minutesValue) {
          durMinEl.selectedIndex = i;
          durMinEl.value = minutesValue;
          found = true;
          break;
        }
      }
      
      if (!found) {
        durMinEl.value = minutesValue;
      }
      
      durMinEl.dataset.seconds = String(sec);
      durMinEl.dataset.manual = "false";
    } else {
      durMinEl.value = "";
      durMinEl.selectedIndex = 0;
      delete durMinEl.dataset.seconds;
      durMinEl.dataset.manual = "false";
    }
    
    recomputeTotalFromSection();
  }; 

  // Event listeners for time inputs - recompute when displayed values change
  offEl?.addEventListener("input", () => {
    updatePlaceholder(offEl, offPlaceholder);
    recomputeRow();
  });
  offEl?.addEventListener("change", () => {
    updatePlaceholder(offEl, offPlaceholder);
    recomputeRow();
  });
  onEl?.addEventListener("input", () => {
    updatePlaceholder(onEl, onPlaceholder);
    recomputeRow();
  });
  onEl?.addEventListener("change", () => {
    updatePlaceholder(onEl, onPlaceholder);
    recomputeRow();
  });
  
  // Duration dropdown - mark as manual when user explicitly selects
  durMinEl?.addEventListener("change", onDurationChange);

  delBtn?.addEventListener("click", () => {
    tr.remove();
    recomputeTotalFromSection();
  });

  // initial compute - use setTimeout to ensure DOM is fully ready
  setTimeout(() => {
    recomputeRow();
    recomputeTotalFromSection();
  }, 0);

  return tr;
}

/**
 * Recomputes total flight time from displayed values in manual time section.
 * Reads directly from what's shown on screen, not from selection events.
 */
function recomputeTotalFromSection() {
  const section = manualTimeSectionEl;
  if (!section) return;
  const body = section.querySelector("#manualSegmentsBody");
  const totalEl = section.querySelector("#manualTotalFlightTime");
  if (!body || !totalEl) return;

  let totalSec = 0;
  
  body.querySelectorAll("tr").forEach(tr => {
    const durMinEl = tr.querySelector(".manual-dur-minute");
    const offEl = tr.querySelector(".manual-off");
    const onEl = tr.querySelector(".manual-on");
    
    // Read displayed values directly from screen
    const off = parseLocalDateTimeInput(offEl?.value || "");
    const on = parseLocalDateTimeInput(onEl?.value || "");
    
    if (!off || !on) return;
    
    // Handle overnight flights
    let landingDate = on;
    if (on < off) {
      landingDate = new Date(on.getTime() + 24 * 60 * 60 * 1000);
    }
    
    if (landingDate < off) return;
    
    // Calculate duration: use manual selection if explicitly set, otherwise calculate from times
    let durationSec = null;
    const isManual = durMinEl?.dataset.manual === "true";
    const selectedMin = durMinEl?.value || "";
    
    if (isManual && selectedMin) {
      const minutes = parseInt(selectedMin, 10);
      if (!isNaN(minutes) && minutes >= 0 && minutes < 1000) {
        durationSec = minutes * 60;
      }
    }
    
    // Always calculate from displayed times (what's on screen)
    if (durationSec === null) {
      durationSec = roundSecondsToMinute(Math.max(0, Math.round((landingDate - off) / 1000)));
    }
    
    if (Number.isFinite(durationSec) && durationSec >= 0) {
      totalSec += durationSec;
    }
  });
  
  totalEl.value = formatHms(totalSec);

  // Auto-sync to flight state
  syncManualStateFromSection();
}

// (Apply button removed) Manual entry auto-syncs into flight state.

// ===============================
// 🟣 後から入力 (manual)
// ===============================
export function openManualFlightTimeModal() {
  if (!flightId) {
    const ok = ensureFlightInitialized();
    if (!ok) return;
  }

  const section = ensureManualTimeSection();
  if (!section) return;

  // Hide history while editing manual times
  const history = ensureSegmentHistorySection();
  if (history) history.style.display = "none";

  // toggle
  if (section.style.display === "block") {
    section.style.display = "none";
    // bring history back when closing manual editor
    renderSegmentHistoryUI();
    return;
  }

  const body = section.querySelector("#manualSegmentsBody");
  if (!body) return;

  // reset rows
  body.innerHTML = "";

  const fromCompleted = (flightSegments && flightSegments.length)
    ? flightSegments.map(s => ({ off: s.takeoff, on: s.land, durationSec: s.durationSec }))
    : null;

  const seedSegments = (manualSegments && manualSegments.length)
    ? manualSegments
    : (fromCompleted && fromCompleted.length)
      ? fromCompleted
      : ((takeoffTime && landTime) ? [{ off: takeoffTime, on: landTime, durationSec: null }] : [{ off: null, on: null, durationSec: null }]);

  seedSegments.forEach(seg => {
    body.appendChild(createManualRow({
      off: seg.off,
      on: seg.on,
      durationSec: seg.durationSec,
      durationText: seg.durationText || ""
    }));
  });

  recomputeTotalFromSection();

  section.style.display = "block";

  // Ensure checklists and post-landing inputs remain editable while manual editor is open
  try {
    // Buttons are always enabled, no need to enable/disable them
    // document.querySelectorAll("#preCheckList input" /*, #postCheckList input */).forEach(i => {
    //   i.disabled = false;
    // });
    ["noIssues", "landingComment", "flightSquawk", "actionDate", "correctiveAction"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.disabled = false;
    });
    console.log("✅ Manual editor opened — checklists and post-landing inputs enabled");
  } catch (e) {
    console.warn("Could not ensure inputs enabled:", e);
  }
}

function buildFlightPayload() {
  if (!flightId || !takeoffTime || !landTime) return null;

  const postLanding = {
    noIssues: document.getElementById("noIssues")?.checked,
    comment: document.getElementById("landingComment")?.value || "",
    flightSquawk: document.getElementById("flightSquawk")?.value?.trim() || "",
    actionDate: document.getElementById("actionDate")?.value || "",
    correctiveAction: document.getElementById("correctiveAction")?.value?.trim() || ""
  };

  const durationSec = Number.isFinite(flightDurationSec) ? flightDurationSec : 0;
  return {
    flightId,
    pilotId: pilotSelect?.dataset?.optionId || "",
    pilot: pilotSelect.value,
    droneId: droneSelect?.dataset?.optionId || undefined,
    drone: droneSelect.value,
    purpose: purposeSelect.value,
    location: flightLocation.value,
    takeoffTime: formatLocalTime(takeoffTime),
    landTime: formatLocalTime(landTime),
    duration: durationSec,
    durationFormatted: formatHms(durationSec), // HH:MM format for database
    segments: (flightSegments || []).map((s) => {
      const segDurationSec = Number.isFinite(s?.durationSec) ? s.durationSec : 0;
      return {
        takeoffTime: s?.takeoff ? formatLocalTime(s.takeoff) : "",
        landTime: s?.land ? formatLocalTime(s.land) : "",
        duration: segDurationSec,
        durationFormatted: formatHms(segDurationSec), // HH:MM format for database
      };
    }),
    // Collect checklist items with their status (normal or abnormal)
    preFlightChecks: (() => {
      const items = [];
      document.querySelectorAll("#preCheckList .check-item").forEach(row => {
        const item = row.dataset.checkItem;
        const status = row.dataset.status; // "normal", "abnormal", or ""
        if (item && status) {
          items.push({ item, status });
        }
      });
      return items;
    })(),
    // postFlightChecks: [...document.querySelectorAll("#postCheckList input:checked")].map(c => c.value),
    // Collect remarks for each checklist item
    checklistRemarks: (() => {
      const remarks = [];
      document.querySelectorAll("#preCheckList .check-item").forEach(row => {
        const item = row.dataset.checkItem;
        const remarksText = row.dataset.remarks || "";
        if (item && remarksText) {
          remarks.push({ item, remarks: remarksText });
        }
      });
      return remarks;
    })(),
    // Get notes from textarea
    checklistNotes: document.getElementById("checklistNotes")?.value?.trim() || "",
    postLanding
  };
}

function buildFlightPayloadsFromSegments() {
  if (!flightId) return null;

  const segs = (flightSegments || []).filter((s) => s?.takeoff && s?.land);
  if (!segs.length) return null;

  const postLanding = {
    noIssues: document.getElementById("noIssues")?.checked,
    comment: document.getElementById("landingComment")?.value || "",
    flightSquawk: document.getElementById("flightSquawk")?.value?.trim() || "",
    actionDate: document.getElementById("actionDate")?.value || "",
    correctiveAction: document.getElementById("correctiveAction")?.value?.trim() || ""
  };

  const common = {
    pilotId: pilotSelect?.dataset?.optionId || "",
    pilot: pilotSelect.value,
    droneId: droneSelect?.dataset?.optionId || undefined,
    drone: droneSelect.value,
    purpose: purposeSelect.value,
    location: flightLocation.value,
    // Collect checklist items with their status (normal or abnormal)
    preFlightChecks: (() => {
      const items = [];
      document.querySelectorAll("#preCheckList .check-item").forEach(row => {
        const item = row.dataset.checkItem;
        const status = row.dataset.status; // "normal", "abnormal", or ""
        if (item && status) {
          items.push({ item, status });
        }
      });
      return items;
    })(),
    // postFlightChecks: [...document.querySelectorAll("#postCheckList input:checked")].map(c => c.value),
    // Collect remarks for each checklist item
    checklistRemarks: (() => {
      const remarks = [];
      document.querySelectorAll("#preCheckList .check-item").forEach(row => {
        const item = row.dataset.checkItem;
        const remarksText = row.dataset.remarks || "";
        if (item && remarksText) {
          remarks.push({ item, remarks: remarksText });
        }
      });
      return remarks;
    })(),
    // Get notes from textarea
    checklistNotes: document.getElementById("checklistNotes")?.value?.trim() || "",
    postLanding
  };

  // Persist each segment as an independent record.
  // This matches the requirement: 3 segments => 3 stored data entries.
  return segs.map((s) => {
    const segDurationSec = Number.isFinite(s?.durationSec) ? s.durationSec : 0;
    return {
      flightId: generateUUID(),
      ...common,
      takeoffTime: formatLocalTime(s.takeoff),
      landTime: formatLocalTime(s.land),
      duration: segDurationSec,
      durationFormatted: formatHms(segDurationSec), // HH:MM format for database
      segments: [
        {
          takeoffTime: formatLocalTime(s.takeoff),
          landTime: formatLocalTime(s.land),
          duration: segDurationSec,
          durationFormatted: formatHms(segDurationSec), // HH:MM format for database
        },
      ],
    };
  });
}

function resetHiddenSelect(hiddenId) {
  const hidden = document.getElementById(hiddenId);
  if (!hidden) return;
  hidden.value = "";
  delete hidden.dataset.optionId;
  const wrapper = hidden.closest(".form-field");
  const selected = wrapper?.querySelector(".selected");
  if (selected) selected.innerText = "選択してください";
  wrapper?.classList.remove("open");
  wrapper?.querySelector(".dropdown")?.classList.remove("show");
}

function resetPostLandingFields() {
  const noIssues = document.getElementById("noIssues");
  if (noIssues) {
    noIssues.checked = false;
    noIssues.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const fields = ["landingComment", "flightSquawk", "actionDate", "correctiveAction"];
  fields.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
}

/**
 * Clears in-memory flight state and form UI so the user can enter the next record immediately.
 */
export function resetFlightEntryForm() {
  flightId = null;
  started = false;
  takeoffTime = null;
  landTime = null;
  flightDuration = null;
  flightDurationSec = null;
  isSavedToServer = false;
  tempFlightData = {};
  summaryApplied = false;
  summaryLastDurationSec = null;
  manualSegments = [];
  flightSegments = [];
  currentSegmentTakeoff = null;
  manualOverrideApplied = false;

  resetHiddenSelect("pilotSelect");
  resetHiddenSelect("droneSelect");
  resetHiddenSelect("purposeSelect");

  const locationEl = document.getElementById("flightLocation");
  if (locationEl) locationEl.value = "";

  const mapContainer = document.getElementById("miniMapContainer");
  if (mapContainer) mapContainer.style.display = "none";

  resetChecklistForm();
  resetPostLandingFields();

  const statusEl = document.getElementById("flightStatus");
  if (statusEl) {
    statusEl.innerText = "フライト準備中...";
    statusEl.classList.remove("hidden-for-ui");
  }

  if (manualTimeSectionEl) {
    manualTimeSectionEl.style.display = "none";
    manualTimeSectionEl.querySelector("#manualSegmentsBody")?.replaceChildren();
    const totalEl = manualTimeSectionEl.querySelector("#manualTotalFlightTime");
    if (totalEl) totalEl.value = "";
  }

  if (segmentHistorySectionEl) {
    segmentHistorySectionEl.style.display = "none";
    segmentHistorySectionEl.querySelector("#segmentHistoryBody")?.replaceChildren();
    const totalEl = segmentHistorySectionEl.querySelector("#segmentHistoryTotal");
    if (totalEl) totalEl.value = "";
  }

  const takeoffEl = document.getElementById("takeoffBtn");
  const landEl = document.getElementById("landBtn");
  if (takeoffEl) {
    takeoffEl.disabled = false;
    takeoffEl.classList.remove("gray");
    if (!takeoffEl.classList.contains("blue")) takeoffEl.classList.add("blue");
  }
  if (landEl) {
    landEl.disabled = true;
    landEl.classList.remove("red");
    if (!landEl.classList.contains("gray")) landEl.classList.add("gray");
  }

  const startEl = document.getElementById("startBtn");
  if (startEl) startEl.disabled = false;
}

// ===============================
// 💾 Save record (manual)
// ===============================
export async function saveFlightRecord() {
  if (!flightId) {
    const ok = ensureFlightInitialized();
    if (!ok) return;
  }
  
  if (started || currentSegmentTakeoff) {
    showAlert("飛行中です。先に着陸してください。", "注意", "warning");
    return;
  }
  
  // Sync from displayed UI values before saving - ensures we save what user sees on screen
  syncManualStateFromSection();
  
  // Validate checklist - check if all items have been checked
  const { validateChecklist } = await import("../checklist/checklist.js");
  const isValid = await validateChecklist();
  if (!isValid) {
    return;
  }
  
  // Validate based on synced state
  const hasFlightSegments = flightSegments && flightSegments.length > 0;
  
  if (!hasFlightSegments) {
    showAlert("飛行記録がありません。離陸時間と着陸時間を入力してください。", "注意", "warning");
    return;
  }
  
  if (!takeoffTime || !landTime) {
    showAlert("離陸時間または着陸時間がありません。", "注意", "warning");
    return;
  }
  
  if (isSavedToServer) {
    showAlert("このフライトは既に保存されています。", "注意", "warning");
    return;
  }

  const payloads = buildFlightPayloadsFromSegments();
  if (!payloads || !payloads.length) {
    // Fallback: keep old behavior if we cannot expand segments.
    const payload = buildFlightPayload();
    if (!payload) {
      showAlert("保存データを作成できません。", "注意", "warning");
      return;
    }
    console.log("POST DATA:", payload);
    const ok = await saveFlightToServer(payload);
    if (ok) {
      const { showToast } = await import("../shared/toast.js");
      showToast("保存しました。", "success");
      resetFlightEntryForm();
    }
    return;
  }

  // Save each segment independently.
  for (let i = 0; i < payloads.length; i++) {
    const p = payloads[i];
    console.log(`POST DATA (segment ${i + 1}/${payloads.length}):`, p);
    const ok = await saveFlightToServer(p);
    if (!ok) {
      const { showToast } = await import("../shared/toast.js");
      showToast(`保存に失敗しました。（${i + 1}回目）`, "error");
      return;
    }
  }

  const { showToast } = await import("../shared/toast.js");
  showToast("保存しました。", "success");
  resetFlightEntryForm();
}


async function saveFlightToServer(data) {
  try {
    // lưu local (giữ nguyên)
    try {
      const all = JSON.parse(localStorage.getItem("flights") || "[]");
      // Get userId from token if available
      let userId = null;
      try {
        const token = localStorage.getItem("token");
        if (token) {
          const parts = String(token).split(".");
          if (parts.length >= 2) {
            const payloadJson = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
            const payload = JSON.parse(payloadJson);
            userId = payload?.userId ?? payload?.id ?? payload?._id ?? payload?.sub ?? null;
          }
        }
      } catch (e) {
        // Ignore token parsing errors
      }
      
      const entry = {
        ...data,
        createdAt: new Date().toISOString(),
        _owner: localStorage.getItem("userName") || "",
        userId: userId, // Add userId to local storage entry
      };
      all.push(entry);
      localStorage.setItem("flights", JSON.stringify(all));
    } catch (e) {
      console.warn("Could not save local flight copy:", e);
    }


    const token = localStorage.getItem("token");

    // sanitize payload: convert empty strings to null where appropriate to avoid backend parsing errors
    const payloadToSend = JSON.parse(JSON.stringify(data));
    
    // Remove userId from payload - backend will automatically assign it from token
    delete payloadToSend.userId;
    
    // Sanitize checklistRemarks: filter out empty remarks, ensure array format
    if (payloadToSend.checklistRemarks) {
      payloadToSend.checklistRemarks = Array.isArray(payloadToSend.checklistRemarks)
        ? payloadToSend.checklistRemarks.filter(r => r && r.item && r.remarks && String(r.remarks).trim())
        : [];
    } else {
      payloadToSend.checklistRemarks = [];
    }
    
    // Sanitize checklistNotes: convert empty to empty string
    if (payloadToSend.checklistNotes !== undefined && payloadToSend.checklistNotes !== null) {
      payloadToSend.checklistNotes = String(payloadToSend.checklistNotes).trim();
    } else {
      payloadToSend.checklistNotes = "";
    }
    
    if (payloadToSend.postLanding) {
      const pl = payloadToSend.postLanding;
      pl.actionDate = pl.actionDate && String(pl.actionDate).trim() ? pl.actionDate : null;
      pl.flightSquawk = pl.flightSquawk && String(pl.flightSquawk).trim() ? pl.flightSquawk : null;
      pl.correctiveAction = pl.correctiveAction && String(pl.correctiveAction).trim() ? pl.correctiveAction : null;
      pl.comment = pl.comment && String(pl.comment).trim() ? pl.comment : null;

      // If user marked 'noIssues' and left comment empty, set explicit default so PDF shows '特になし'
      if (pl.noIssues === true && !pl.comment) {
        pl.comment = "特になし";
      }
    }

    const res = await fetch(`${API_URL}/api/flights`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`,
      },
      body: JSON.stringify(payloadToSend),
    });

    // Handle authentication errors
    if (res.status === 401) {
      showToast("認証エラー。再ログインしてください。", "error");
      window.location.href = "/login";
      throw new Error("Unauthorized");
    }

    // Handle network errors (CORS, 502, etc.)
    if (!res.ok) {
      let errorMessage = "サーバーエラーが発生しました";
      try {
        const errorData = await res.json();
        errorMessage = errorData?.error || errorData?.message || errorMessage;
      } catch (e) {
        // If response is not JSON, use status text
        if (res.status === 502) {
          errorMessage = "サーバーが一時的に利用できません。しばらくしてから再度お試しください。";
        } else if (res.status === 0 || res.statusText === "") {
          errorMessage = "ネットワークエラーまたはCORSエラーが発生しました。サーバーの設定を確認してください。";
        } else {
          errorMessage = `サーバーエラー (${res.status}): ${res.statusText || "Unknown error"}`;
        }
      }
      throw new Error(errorMessage);
    }

    const result = await res.json();
    console.log("✅ Lưu thành công:", result);
    return true;
  } catch (err) {
    // Check if it's a network/CORS error
    if (err.name === "TypeError" && err.message.includes("fetch")) {
      console.error("❌ Network/CORS error:", err);
      showToast("ネットワークエラーまたはCORSエラーが発生しました。サーバーへの保存に失敗しました。", "error");
    } else {
      console.error("❌ Lỗi khi lưu flight:", err.message || err);
      showToast(`データ保存中にエラーが発生しました。${err.message || "Unknown error"}`, "error");
    }
    // Return false but data is already saved to localStorage
    return false;
  }
}
