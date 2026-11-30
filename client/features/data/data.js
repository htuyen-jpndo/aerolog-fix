
function getToken(){ return localStorage.getItem("token"); }

let globalFlights = [];
let globalMaintenance = [];
let editingId = null;
let editingMaintenanceId = null;

// Flag to prevent auto-save when cancelling
let isCancellingFlight = false;
let isCancellingMaintenance = false;
let isClosingModal = false;

// Pagination state
let currentFlightPage = 1;
let currentMaintenancePage = 1;
const ITEMS_PER_PAGE = 10;

// Expose pagination state to window for filter functions
window.currentFlightPage = currentFlightPage;
window.currentMaintenancePage = currentMaintenancePage;

/* ================= MOBILE DETECTION ================= */
function isMobileDevice() {
  return (
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent
    ) || window.innerWidth < 900
  );
}

/* ================= GET USER ID FROM TOKEN ================= */
function getUserIdFromToken(token) {
  try {
    const parts = String(token).split(".");
    if (parts.length < 2) return null;
    const payloadJson = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
    const payload = JSON.parse(payloadJson);
    return payload?.userId ?? payload?.id ?? payload?._id ?? payload?.sub ?? null;
  } catch {
    return null;
  }
}

/* ================= STRING-ONLY DATE HANDLING ================= */
function toInput(str) {
  if (!str) return "";
  
  try {
    // Parse the datetime string from database (assumed to be in Japan time)
    let dateStr = str.replace(" ", "T");
    if (!dateStr.includes("T")) return "";
    
    // Extract date and time parts
    const [datePart, timePart] = dateStr.split("T");
    if (!datePart || !timePart) return "";
    
    const [year, month, day] = datePart.split("-").map(Number);
    const timeMatch = timePart.match(/(\d{2}):(\d{2})(?::(\d{2}))?/);
    if (!timeMatch) return "";
    
    const hour = Number(timeMatch[1]);
    const minute = Number(timeMatch[2]);
    
    // Create UTC time from Japan time
    // Japan is UTC+9, so subtract 9 hours to get UTC
    const japanTimeUTC = Date.UTC(year, month - 1, day, hour, minute, 0);
    const utcTime = japanTimeUTC - (9 * 60 * 60 * 1000);
    
    // Convert UTC to local time
    // Create a date object from UTC timestamp
    const localDate = new Date(utcTime);
    
    // Format as YYYY-MM-DDTHH:MM for datetime-local input
    const y = localDate.getFullYear();
    const m = String(localDate.getMonth() + 1).padStart(2, "0");
    const d = String(localDate.getDate()).padStart(2, "0");
    const h = String(localDate.getHours()).padStart(2, "0");
    const min = String(localDate.getMinutes()).padStart(2, "0");
    
    return `${y}-${m}-${d}T${h}:${min}`;
  } catch (e) {
    console.error("Error converting to input:", e);
    // Fallback to original behavior
    const base = str.replace(" ", "T");
    return base.length >= 16 ? base.substring(0, 16) : "";
  }
}

// Convert from local time (from input) to Japan time (for saving to database)
// Input is in local time (e.g., VN UTC+7)
// Database needs Japan time (UTC+9)
function fromInput(str) {
  if (!str) return null;
  
  try {
    // Parse the datetime-local value (which is in local time)
    const localDate = parseDateTimeLocal(str);
    if (!localDate) return null;
    
    // Extract components from local date
    const year = localDate.getFullYear();
    const month = localDate.getMonth() + 1;
    const day = localDate.getDate();
    const hour = localDate.getHours();
    const minute = localDate.getMinutes();
    
    // Get UTC timestamp from local date
    // getTimezoneOffset() returns offset in minutes (positive for behind UTC)
    // For VN (UTC+7), getTimezoneOffset() returns -420 (7 * 60)
    // For Japan (UTC+9), getTimezoneOffset() returns -540 (9 * 60)
    const localOffsetMs = localDate.getTimezoneOffset() * 60 * 1000;
    const utcTimestamp = localDate.getTime() + localOffsetMs;
    
    // Create UTC date to get UTC components
    const utcDate = new Date(utcTimestamp);
    const utcYear = utcDate.getUTCFullYear();
    const utcMonth = utcDate.getUTCMonth();
    const utcDay = utcDate.getUTCDate();
    const utcHour = utcDate.getUTCHours();
    const utcMinute = utcDate.getUTCMinutes();
    
    // Convert UTC to Japan time (UTC+9) by adding 9 hours
    // Create a new Date with Japan time components to handle overflow automatically
    const japanDate = new Date(Date.UTC(utcYear, utcMonth, utcDay, utcHour + 9, utcMinute, 0));
    
    // Extract Japan time components using UTC methods
    // (since Date.UTC creates UTC timestamp, UTC methods give us the correct Japan time)
    const japanYear = japanDate.getUTCFullYear();
    const japanMonth = japanDate.getUTCMonth() + 1;
    const japanDay = japanDate.getUTCDate();
    const japanHour = japanDate.getUTCHours();
    const japanMinute = japanDate.getUTCMinutes();
    
    // Format as YYYY-MM-DDTHH:MM:SS for database
    const formattedYear = String(japanYear);
    const formattedMonth = String(japanMonth).padStart(2, "0");
    const formattedDay = String(japanDay).padStart(2, "0");
    const formattedHours = String(japanHour).padStart(2, "0");
    const formattedMinutes = String(japanMinute).padStart(2, "0");
    
    return `${formattedYear}-${formattedMonth}-${formattedDay}T${formattedHours}:${formattedMinutes}:00`;
  } catch (e) {
    console.error("Error converting from input:", e);
    // Fallback to original behavior
    return str.length === 16 ? str + ":00" : str.substring(0, 16) + ":00";
  }
}

function toDisplay(str) {
  if (!str) return "—";
  return str.replace("T", " ").substring(0, 16);
}

function parseDateTimeLocal(value) {
  // Accepts: YYYY-MM-DDTHH:MM or YYYY-MM-DDTHH:MM:SS
  if (!value) return null;
  const parts = String(value).split("T");
  if (parts.length !== 2) return null;

  const datePart = parts[0];
  const timePart = parts[1];

  const [year, month, day] = datePart.split("-").map(Number);
  const timeParts = timePart.split(":");
  const hour = Number(timeParts[0]);
  const minute = Number(timeParts[1]);
  const second = Number(timeParts[2] ?? 0);

  if (
    !Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day) ||
    !Number.isFinite(hour) || !Number.isFinite(minute) || !Number.isFinite(second)
  ) {
    return null;
  }

  // Construct as local time to match datetime-local semantics.
  return new Date(year, month - 1, day, hour, minute, second, 0);
}

function normalizeDurationToHMS(value) {
  if (value == null) return "";
  const str = String(value).trim();
  if (!str) return "";

  if (str.includes(":")) {
    const parts = str.split(":");
    const hour = Number(parts[0] ?? 0);
    const minute = Number(parts[1] ?? 0);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return "";

    return `${String(Math.max(0, Math.floor(hour))).padStart(2, "0")}:${String(Math.max(0, Math.floor(minute))).padStart(2, "0")}`;
  }

  // Legacy data: duration stored as minutes.
  const minutes = Number(str);
  if (!Number.isFinite(minutes)) return "";
  const totalMin = Math.max(0, Math.floor(minutes));
  const h = String(Math.floor(totalMin / 60)).padStart(2, "0");
  const m = String(totalMin % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function durationToHMSDisplay(value) {
  const v = normalizeDurationToHMS(value);
  return v || "—";
}

function calcDuration() {
  const takeoff = document.getElementById("editTakeoff").value;
  const landing = document.getElementById("editLanding").value;
  const dur = document.getElementById("editDuration");

  if (!takeoff || !landing) return;

  const takeoffDate = parseDateTimeLocal(takeoff);
  const landingDate = parseDateTimeLocal(landing);
  if (!takeoffDate || !landingDate) return;

  const ms = landingDate - takeoffDate;
  if (!Number.isFinite(ms) || ms < 0) {
    dur.value = "";
    return;
  }

  const totalMin = Math.max(0, Math.round(ms / 60000));
  const h = String(Math.floor(totalMin / 60)).padStart(2, "0");
  const m = String(totalMin % 60).padStart(2, "0");
  dur.value = `${h}:${m}`;
}

/* ================= ESCAPE HTML ================= */
function escapeHtml(text) {
  if (!text) return "";
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

/** API may return `flightId`, `id`, or `_id` — use one stable value for DOM + PATCH URLs. */
function getFlightRecordId(f) {
  const id = f?.flightId ?? f?.id ?? f?._id;
  return id != null && id !== "" ? String(id) : "";
}

function findFlightByRecordId(flightId) {
  if (flightId == null || flightId === "") return undefined;
  const sid = String(flightId);
  return globalFlights.find(
    (f) => String(f.flightId ?? f.id ?? f._id ?? "") === sid
  );
}

function parseFlightSegments(f) {
  const raw = f?.segments;
  if (raw == null) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const p = JSON.parse(raw);
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  }
  return [];
}

function segmentListTotalSeconds(segments) {
  let sum = 0;
  for (const s of segments) {
    const d = Number(s?.duration);
    if (Number.isFinite(d) && d > 0) sum += d;
  }
  return sum;
}

function formatSecondsAsDurationColon(totalSec) {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return null;
  const totalMin = Math.max(0, Math.round(totalSec / 60));
  const h = String(Math.floor(totalMin / 60)).padStart(2, "0");
  const m = String(totalMin % 60).padStart(2, "0");
  return `${h}:${m}`;
}

/**
 * Top-level takeoff/land may be empty while DB stores per-segment times (see reportExport.js).
 */
function resolveFlightTimes(f) {
  let takeoff = f?.takeoffTime ?? f?.take_off_time;
  let land = f?.landTime ?? f?.landingTime ?? f?.land_time;
  let duration = f?.duration;

  if (
    (duration == null || duration === "") &&
    f?.durationFormatted != null &&
    String(f.durationFormatted).includes(":")
  ) {
    duration = f.durationFormatted;
  }

  const segments = parseFlightSegments(f);
  if (segments.length) {
    const s0 = segments[0];
    const sLast = segments[segments.length - 1];
    takeoff = takeoff || s0?.takeoffTime || s0?.off || s0?.takeoff;
    land = land || sLast?.landTime || sLast?.on || sLast?.land;

    if (duration == null || duration === "") {
      const totalSec = segmentListTotalSeconds(segments);
      const hm = formatSecondsAsDurationColon(totalSec);
      if (hm) duration = hm;
    }
  }

  return { takeoffTime: takeoff, landTime: land, duration };
}

/* ================= LOAD FLIGHTS ================= */
export async function listFlights(){
  const token = getToken();
  if (!token) return;

  const showAll = document.getElementById("chkShowAll")?.checked || false;
  const currentUserName = localStorage.getItem("userName");
  const currentUserId = getUserIdFromToken(token);

  // Mặc định chỉ hiển thị data của user hiện tại
  let url = `${API_URL}/api/flights`;
  if (!showAll && currentUserName) {
    url = `${API_URL}/api/flights?pilot=${encodeURIComponent(currentUserName)}`;
  }

  try {
    const res = await fetch(url, {
      headers:{ Authorization:"Bearer "+ token }
    });

    const j = await res.json();
    let allFlights = Array.isArray(j) ? j : j.flights || [];

    // No client-side filtering - backend already filters data based on user role
    // Sort by date (newest first)
    allFlights.sort((a, b) => {
      const ta = resolveFlightTimes(a).takeoffTime;
      const tb = resolveFlightTimes(b).takeoffTime;
      const timeA = ta ? new Date(ta).getTime() : 0;
      const timeB = tb ? new Date(tb).getTime() : 0;
      return timeB - timeA; // Descending order (newest first)
    });

    globalFlights = allFlights;
    currentFlightPage = 1; // Reset to first page when data reloads
    window.currentFlightPage = 1; // Update window reference

  } catch {
    const tbody = document.getElementById("flightsTableBody");
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align: center; padding: 20px; color: red;">
            サーバー接続エラー
          </td>
        </tr>
      `;
    }
    return;
  }

  renderFlights();
}

/* ================= RENDER FLIGHTS ================= */
function renderFlights(){
  // Get current filter values from input fields
  const searchTerm = document.getElementById("flightSearch")?.value.toLowerCase() || "";
  const startDate = document.getElementById("flightStartDate")?.value || "";
  const endDate = document.getElementById("flightEndDate")?.value || "";
  // Use window function to ensure it's accessible
  if (typeof window.renderFlightsTable === 'function') {
    window.renderFlightsTable(searchTerm, startDate, endDate);
  }
}

// Make renderFlightsTable accessible globally
window.renderFlightsTable = function(searchTerm = "", startDate = "", endDate = ""){
  const tbody = document.getElementById("flightsTableBody");
  if (!tbody) return;

  // Use currentFlightPage from module scope, reset if needed
  if (typeof currentFlightPage !== 'undefined') {
    // Keep current page if already set, otherwise reset to 1
    if (currentFlightPage < 1) currentFlightPage = 1;
  } else {
    currentFlightPage = 1;
  }

  // Filter flights
  let filteredFlights = globalFlights.filter(f => {
    // Search filter
    if (searchTerm) {
      const pilot = (f.pilotName || f.Pilot?.fullName || f.pilot || "").toLowerCase();
      if (!pilot.includes(searchTerm)) return false;
    }
    
    // Date filter
    if (startDate || endDate) {
      const to = resolveFlightTimes(f).takeoffTime;
      const takeoffDate = to ? new Date(to).toISOString().split("T")[0] : "";
      if (startDate && takeoffDate < startDate) return false;
      if (endDate && takeoffDate > endDate) return false;
    }
    
    return true;
  });

  if (!filteredFlights.length){
    tbody.innerHTML = `
      <tr>
        <td colspan="8" style="text-align: center; padding: 20px;">
          <div class="empty-state">
            <i class="ri-inbox-line"></i>
            <p>データがありません。</p>
          </div>
        </td>
      </tr>
    `;
    renderFlightPagination(filteredFlights.length);
    return;
  }

  // Calculate pagination
  const totalPages = Math.ceil(filteredFlights.length / ITEMS_PER_PAGE);
  
  // Get current page from window if set (from filter), otherwise use module variable
  let page = window.currentFlightPage !== undefined ? window.currentFlightPage : currentFlightPage;
  
  // Adjust current page if it's beyond available pages
  if (page > totalPages && totalPages > 0) {
    page = totalPages;
  }
  
  // Update both references
  currentFlightPage = page;
  window.currentFlightPage = page;
  
  const startIndex = (page - 1) * ITEMS_PER_PAGE;
  const endIndex = startIndex + ITEMS_PER_PAGE;
  const currentFlights = filteredFlights.slice(startIndex, endIndex);

  // Render table rows
  tbody.innerHTML = "";
  currentFlights.forEach((f) => {
    const row = document.createElement("tr");
    const fid = getFlightRecordId(f);
    row.setAttribute("data-flight-id", fid);

    const { takeoffTime: tOff, landTime: tLand, duration: durResolved } = resolveFlightTimes(f);

    // Format dates (resolved includes segment fallbacks)
    const takeoffDisplay = toDisplay(tOff);
    const landingDisplay = toDisplay(tLand);
    const durationDisplay = durationToHMSDisplay(durResolved);
    const takeoffInput = toInput(tOff);
    const landingInput = toInput(tLand);
    const durationInput = normalizeDurationToHMS(durResolved);

    row.innerHTML = `
      <td style="display: none;">${escapeHtml(fid || "—")}</td>
      <td>
        <span class="editable-cell" data-flight-id="${fid}" data-field="pilot" data-editing="false">${escapeHtml(f.pilotName || f.Pilot?.fullName || f.pilot || "—")}</span>
      </td>
      <td>
        <span class="editable-cell" data-flight-id="${fid}" data-field="drone" data-editing="false">${escapeHtml(f.drone || "—")}</span>
      </td>
      <td>
        <span class="editable-cell" data-flight-id="${fid}" data-field="purpose" data-editing="false">${escapeHtml(f.purpose || "—")}</span>
      </td>
      <td>
        <span class="editable-cell" data-flight-id="${fid}" data-field="location" data-editing="false">${escapeHtml(f.location || "—")}</span>
      </td>
      <td>
        <span class="editable-cell" data-flight-id="${fid}" data-field="takeoffTime" data-editing="false" style="display: none;">${takeoffDisplay}</span>
        <input type="datetime-local" class="editable-input" data-flight-id="${fid}" data-field="takeoffTime" value="${takeoffInput}" step="60" style="display: none; width: 100%; padding: 4px 8px; border: 1px solid #ddd; border-radius: 4px;">
      </td>
      <td>
        <span class="editable-cell" data-flight-id="${fid}" data-field="landTime" data-editing="false" style="display: none;">${landingDisplay}</span>
        <input type="datetime-local" class="editable-input" data-flight-id="${fid}" data-field="landTime" value="${landingInput}" step="60" style="display: none; width: 100%; padding: 4px 8px; border: 1px solid #ddd; border-radius: 4px;">
      </td>
      <td>
        <span class="editable-cell" data-flight-id="${fid}" data-field="duration" data-editing="false" style="display: none;">${durationDisplay}</span>
        <input type="text" class="editable-input" data-flight-id="${fid}" data-field="duration" value="${durationInput}" placeholder="00:00" style="display: none; width: 100%; padding: 4px 8px; border: 1px solid #ddd; border-radius: 4px;">
      </td>
      <td>
        <div class="action-buttons">
          <button class="btn btn-sm btn-primary" onclick="toggleEditFlight('${fid}')" id="editFlightBtn-${fid}">
            <i class="ri-edit-line"></i> 編集
          </button>
          <button class="btn btn-sm btn-success" onclick="saveFlightChanges('${fid}')" id="saveFlightBtn-${fid}" style="display: none;">
            <i class="ri-save-line"></i> 保存
          </button>
          <button class="btn btn-sm btn-secondary" onclick="cancelFlightChanges('${fid}')" id="cancelFlightBtn-${fid}" style="display: none;">
            <i class="ri-close-line"></i> キャンセル
          </button>
          <button class="btn btn-sm btn-danger" onclick="deleteFlight('${fid}')" id="deleteFlightBtn-${fid}">
            <i class="ri-delete-bin-line"></i> 削除
          </button>
        </div>
      </td>
    `;

    tbody.appendChild(row);

    // Show display cells for time columns on *this* row only (avoid document.querySelector matching the wrong tr when ids collide or are missing).
    const displayCells = row.querySelectorAll(
      '.editable-cell[data-field="takeoffTime"], .editable-cell[data-field="landTime"], .editable-cell[data-field="duration"]'
    );
    const inputCells = row.querySelectorAll(
      '.editable-input[data-field="takeoffTime"], .editable-input[data-field="landTime"], .editable-input[data-field="duration"]'
    );
    displayCells.forEach((cell) => {
      cell.style.display = "";
    });
    inputCells.forEach((input) => {
      input.style.display = "none";
    });
  });

  // Render pagination
  renderFlightPagination(filteredFlights.length);
}

// Toggle edit mode for flight
window.toggleEditFlight = function(flightId) {
  const row = document.querySelector(`tr[data-flight-id="${flightId}"]`);
  if (!row) return;
  
  const cells = row.querySelectorAll('.editable-cell[data-flight-id="' + flightId + '"]');
  const inputs = row.querySelectorAll('.editable-input[data-flight-id="' + flightId + '"]');
  const isEditing = cells[0]?.getAttribute('data-editing') === 'true';
  
  cells.forEach(cell => {
    if (isEditing) {
      cell.setAttribute('contenteditable', 'false');
      cell.setAttribute('data-editing', 'false');
      cell.style.cursor = '';
      // Show display cells for date/duration
      if (['takeoffTime', 'landTime', 'duration'].includes(cell.getAttribute('data-field'))) {
        cell.style.display = '';
        const input = row.querySelector(`.editable-input[data-field="${cell.getAttribute('data-field')}"]`);
        if (input) input.style.display = 'none';
      }
    } else {
      // Save original value
      cell.setAttribute('data-original-value', cell.textContent);
      cell.setAttribute('contenteditable', 'true');
      cell.setAttribute('data-editing', 'true');
      cell.style.cursor = 'text';
      // Hide display cells for date/duration, show inputs
      if (['takeoffTime', 'landTime', 'duration'].includes(cell.getAttribute('data-field'))) {
        cell.style.display = 'none';
        const input = row.querySelector(`.editable-input[data-field="${cell.getAttribute('data-field')}"]`);
        if (input) {
          input.style.display = 'block';
          input.style.pointerEvents = 'auto';
          input.style.backgroundColor = '';
        }
      }
    }
  });
  
  inputs.forEach(input => {
    if (isEditing) {
      input.style.pointerEvents = 'none';
      input.style.backgroundColor = '#f5f5f5';
      input.setAttribute('data-editing', 'false');
      input.style.display = 'none';
      // Show corresponding display cell
      const field = input.getAttribute('data-field');
      const displayCell = row.querySelector(`.editable-cell[data-field="${field}"]`);
      if (displayCell) displayCell.style.display = '';
    } else {
      // Save original value
      input.setAttribute('data-original-value', input.value);
      input.style.pointerEvents = 'auto';
      input.style.backgroundColor = '';
      input.setAttribute('data-editing', 'true');
      // Hide corresponding display cell
      const field = input.getAttribute('data-field');
      const displayCell = row.querySelector(`.editable-cell[data-field="${field}"]`);
      if (displayCell) displayCell.style.display = 'none';
    }
  });
  
  // Highlight entire row when editing
  if (isEditing) {
    row.classList.remove('row-editing');
  } else {
    row.classList.add('row-editing');
  }
  
  // Toggle buttons
  const editBtn = document.getElementById(`editFlightBtn-${flightId}`);
  const saveBtn = document.getElementById(`saveFlightBtn-${flightId}`);
  const cancelBtn = document.getElementById(`cancelFlightBtn-${flightId}`);
  const deleteBtn = document.getElementById(`deleteFlightBtn-${flightId}`);
  
  if (isEditing) {
    if (editBtn) editBtn.style.display = 'inline-flex';
    if (saveBtn) saveBtn.style.display = 'none';
    if (cancelBtn) cancelBtn.style.display = 'none';
    if (deleteBtn) deleteBtn.style.display = 'inline-flex';
  } else {
    if (editBtn) editBtn.style.display = 'none';
    if (saveBtn) saveBtn.style.display = 'inline-flex';
    if (cancelBtn) cancelBtn.style.display = 'inline-flex';
    if (deleteBtn) deleteBtn.style.display = 'none';
  }
};

// Cancel flight changes
window.cancelFlightChanges = function(flightId) {
  const row = document.querySelector(`tr[data-flight-id="${flightId}"]`);
  if (!row) return;
  
  // Restore original values
  const cells = row.querySelectorAll('.editable-cell[data-flight-id="' + flightId + '"]');
  const inputs = row.querySelectorAll('.editable-input[data-flight-id="' + flightId + '"]');
  
  cells.forEach(cell => {
    const originalValue = cell.getAttribute('data-original-value');
    if (originalValue !== null) {
      cell.textContent = originalValue;
    }
  });
  
  inputs.forEach(input => {
    const originalValue = input.getAttribute('data-original-value');
    if (originalValue !== null) {
      input.value = originalValue;
    }
  });
  
  // Disable editing mode
  toggleEditFlight(flightId);
};

// Save flight changes
window.saveFlightChanges = async function(flightId) {
  const row = document.querySelector(`tr[data-flight-id="${flightId}"]`);
  if (!row) return;
  
  const flight = findFlightByRecordId(flightId);
  if (!flight) return;
  
  const updates = {};
  const cells = row.querySelectorAll('.editable-cell[data-flight-id="' + flightId + '"]');
  const inputs = row.querySelectorAll('.editable-input[data-flight-id="' + flightId + '"]');
  
  // Collect values from editable cells
  cells.forEach(cell => {
    const field = cell.getAttribute('data-field');
    if (field && !['takeoffTime', 'landTime', 'duration'].includes(field)) {
      updates[field] = cell.textContent.trim();
    }
  });
  
  // Collect values from inputs (date/time fields)
  inputs.forEach(input => {
    const field = input.getAttribute('data-field');
    if (field === 'takeoffTime' || field === 'landTime') {
      updates[field] = fromInput(input.value);
    } else if (field === 'duration') {
      const value = input.value.trim();
      if (value && value.includes(':')) {
        const [hours, minutes] = value.split(':').map(Number);
        updates[field] = (hours * 60 + minutes) * 60; // Convert to seconds
      } else {
        updates[field] = value ? Number(value) * 60 : 0;
      }
    }
  });
  
  try {
    const response = await fetch(`${API_URL}/api/flights/${flightId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + getToken()
      },
      body: JSON.stringify(updates)
    });
    
    if (!response.ok) {
      throw new Error('保存に失敗しました');
    }
    
    // Update local data
    Object.keys(updates).forEach(key => {
      flight[key] = updates[key];
    });
    
    // Update display values
    if (updates.takeoffTime) {
      const displayCell = row.querySelector('.editable-cell[data-field="takeoffTime"]');
      if (displayCell) displayCell.textContent = toDisplay(updates.takeoffTime);
    }
    if (updates.landTime) {
      const displayCell = row.querySelector('.editable-cell[data-field="landTime"]');
      if (displayCell) displayCell.textContent = toDisplay(updates.landTime);
    }
    if (updates.duration) {
      const displayCell = row.querySelector('.editable-cell[data-field="duration"]');
      if (displayCell) displayCell.textContent = durationToHMSDisplay(updates.duration);
    }
    
    const { showToast } = await import("../shared/toast.js");
    showToast('保存しました', 'success');
    
    // Disable editing mode
    toggleEditFlight(flightId);
    
  } catch (error) {
    console.error('Error saving flight:', error);
    const { showToast } = await import("../shared/toast.js");
    showToast('保存に失敗しました', 'error');
  }
};

/* ================= SAVE ALL FLIGHT CHANGES ================= */
async function saveAllFlightChanges(flightId) {
  const dataItem = document.querySelector(`[data-flight-id="${flightId}"]`);
  if (!dataItem) return;
  
  const flight = findFlightByRecordId(flightId);
  if (!flight) return;
  
  // Collect all field values
  const editInputs = dataItem.querySelectorAll('[data-flight-id="' + flightId + '"][data-field]');
  const updates = {};
  const postLandingUpdates = {};
  
  editInputs.forEach(input => {
    const fieldPath = input.getAttribute('data-field');
    if (!fieldPath) return;
    
    let value = input.value;
    if (input.type === 'date') {
      value = value || '';
    } else {
      value = value.trim();
    }
    
    if (fieldPath.startsWith('postLanding.')) {
      const fieldName = fieldPath.split('.')[1];
      postLandingUpdates[fieldName] = value;
    } else {
      // Process special fields
      if (fieldPath === 'duration') {
        if (value && value.includes(':')) {
          const [hours, minutes] = value.split(':').map(Number);
          updates[fieldPath] = (hours * 60 + minutes) * 60;
        } else {
          updates[fieldPath] = value ? Number(value) * 60 : 0;
        }
      } else if (fieldPath === 'takeoffTime' || fieldPath === 'landTime') {
        updates[fieldPath] = fromInput(value);
      } else if (fieldPath === 'preFlightChecks' /* || fieldPath === 'postFlightChecks' */) {
        updates[fieldPath] = value.trim() 
          ? value.split('\n').map(line => line.trim()).filter(line => line.length > 0)
          : [];
      // } else if (fieldPath === 'postFlightChecks') {
      //   updates[fieldPath] = value.trim() 
      //     ? value.split('\n').map(line => line.trim()).filter(line => line.length > 0)
      //     : [];
      } else if (fieldPath === 'checklistRemarks') {
        // Parse format "item: remarks" per line
        updates[fieldPath] = value.trim() 
          ? value.split('\n').map(line => {
              const trimmed = line.trim();
              if (!trimmed) return null;
              const colonIndex = trimmed.indexOf(':');
              if (colonIndex > 0) {
                return {
                  item: trimmed.substring(0, colonIndex).trim(),
                  remarks: trimmed.substring(colonIndex + 1).trim()
                };
              } else {
                return {
                  item: trimmed,
                  remarks: ""
                };
              }
            }).filter(r => r !== null)
          : [];
      } else if (fieldPath === 'checklistNotes') {
        updates[fieldPath] = value;
      } else {
        updates[fieldPath] = value;
      }
    }
  });
  
  // Add postLanding updates if any
  if (Object.keys(postLandingUpdates).length > 0) {
    const currentPostLanding = flight.postLanding || {};
    updates.postLanding = {
      ...currentPostLanding,
      ...postLandingUpdates
    };
  }
  
  // Save all changes in one request
  try {
    const response = await fetch(`${API_URL}/api/flights/${flightId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + getToken()
      },
      body: JSON.stringify(updates)
    });
    
    if (!response.ok) {
      throw new Error('Save failed');
    }
    
    // Update local data
    Object.keys(updates).forEach(key => {
      if (key === 'postLanding') {
        flight.postLanding = updates[key];
      } else {
        flight[key] = updates[key];
      }
    });
    
    // Update displays
    editInputs.forEach(input => {
      const fieldPath = input.getAttribute('data-field');
      if (!fieldPath) return;
      
      if (fieldPath === 'purpose') {
        const displayEl = dataItem.querySelector('.flight-purpose-display');
        if (displayEl) displayEl.textContent = input.value;
      } else if (fieldPath === 'location') {
        const displayEl = dataItem.querySelector('.flight-location-display');
        if (displayEl) displayEl.textContent = input.value;
      } else if (fieldPath === 'pilot') {
        const displayEl = dataItem.querySelector('.flight-pilot-display');
        if (displayEl) displayEl.textContent = input.value;
      } else if (fieldPath === 'drone') {
        const displayEl = dataItem.querySelector('.flight-drone-display');
        if (displayEl) displayEl.textContent = input.value;
      } else if (fieldPath === 'duration') {
        const displayEl = dataItem.querySelector('.flight-duration-display');
        if (displayEl) {
          const value = input.value;
          if (value && value.includes(':')) {
            const [hours, minutes] = value.split(':').map(Number);
            const seconds = (hours * 60 + minutes) * 60;
            displayEl.textContent = durationToHMSDisplay(seconds);
          }
        }
      } else if (fieldPath === 'takeoffTime') {
        const displayEl = dataItem.querySelector('.flight-takeoff-display');
        if (displayEl) displayEl.textContent = toDisplay(fromInput(input.value));
      } else if (fieldPath === 'landTime') {
        const displayEl = dataItem.querySelector('.flight-land-display');
        if (displayEl) displayEl.textContent = toDisplay(fromInput(input.value));
      } else if (fieldPath === 'preFlightChecks' /* || fieldPath === 'postFlightChecks' */) {
        // Re-render to update checks display
        listFlights();
        return;
      // } else if (fieldPath === 'postFlightChecks') {
      //   // Re-render to update checks display
      //   listFlights();
      //   return;
      } else if (fieldPath === 'checklistRemarks') {
        // Re-render to update checklistRemarks display
        listFlights();
        return;
      } else if (fieldPath === 'checklistNotes') {
        const displayEl = dataItem.querySelector('.flight-checklist-notes-display');
        if (displayEl) {
          const value = input.value.trim();
          displayEl.textContent = value || "—";
        }
      } else if (fieldPath.startsWith('postLanding.')) {
        // Update postLanding displays
        const fieldName = fieldPath.split('.')[1];
        let displayEl = null;
        if (fieldName === 'comment') {
          displayEl = dataItem.querySelector('.flight-postlanding-comment-display');
        } else if (fieldName === 'flightSquawk') {
          displayEl = dataItem.querySelector('.flight-postlanding-squawk-display');
        } else if (fieldName === 'actionDate') {
          displayEl = dataItem.querySelector('.flight-postlanding-actiondate-display');
        } else if (fieldName === 'correctiveAction') {
          displayEl = dataItem.querySelector('.flight-postlanding-corrective-display');
        }
        if (displayEl) {
          const value = input.value.trim();
          displayEl.textContent = value || "—";
        }
      }
    });
    
    const { showToast } = await import("../shared/toast.js");
    showToast('保存しました', 'success');
    
  } catch (error) {
    console.error('Error saving flight changes:', error);
    const { showToast } = await import("../shared/toast.js");
    showToast('保存に失敗しました', 'error');
    listFlights();
  }
}

/* ================= SAVE FLIGHT FIELD ================= */
async function saveFlightField(flightId, fieldPath, value) {
  if (!flightId || !fieldPath) return;
  
  // Get current flight data
  const flight = findFlightByRecordId(flightId);
  if (!flight) return;
  
  let processedValue = value;
  
  // Process special fields
  if (fieldPath === 'duration') {
    // Convert HH:MM to seconds
    if (value && value.includes(':')) {
      const [hours, minutes] = value.split(':').map(Number);
      processedValue = (hours * 60 + minutes) * 60; // Convert to seconds
    } else {
      processedValue = value ? Number(value) * 60 : 0; // Assume minutes if no colon
    }
  } else if (fieldPath === 'takeoffTime' || fieldPath === 'landTime') {
    // Convert from datetime-local input to database format
    processedValue = fromInput(value);
  } else if (fieldPath === 'preFlightChecks' /* || fieldPath === 'postFlightChecks' */) {
    // Convert textarea (newline-separated) to array
    processedValue = value.trim() 
      ? value.split('\n').map(line => line.trim()).filter(line => line.length > 0)
      : [];
  // } else if (fieldPath === 'postFlightChecks') {
  //   // Convert textarea (newline-separated) to array
  //   processedValue = value.trim() 
  //     ? value.split('\n').map(line => line.trim()).filter(line => line.length > 0)
  //     : [];
  }
  
  const updates = {
    [fieldPath]: processedValue
  };
  
  try {
    const response = await fetch(`${API_URL}/api/flights/${flightId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + getToken()
      },
      body: JSON.stringify(updates)
    });
    
    if (!response.ok) {
      throw new Error('Save failed');
    }
    
    // Update local data
    flight[fieldPath] = processedValue;
    
    // Update display
    const dataItem = document.querySelector(`[data-flight-id="${flightId}"]`);
    if (dataItem) {
      if (fieldPath === 'purpose') {
        const displayEl = dataItem.querySelector('.flight-purpose-display');
        if (displayEl) displayEl.textContent = value;
      } else if (fieldPath === 'location') {
        const displayEl = dataItem.querySelector('.flight-location-display');
        if (displayEl) displayEl.textContent = value;
      } else if (fieldPath === 'pilot') {
        const displayEl = dataItem.querySelector('.flight-pilot-display');
        if (displayEl) displayEl.textContent = value;
      } else if (fieldPath === 'drone') {
        const displayEl = dataItem.querySelector('.flight-drone-display');
        if (displayEl) displayEl.textContent = value;
      } else if (fieldPath === 'duration') {
        const displayEl = dataItem.querySelector('.flight-duration-display');
        if (displayEl) displayEl.textContent = durationToHMSDisplay(processedValue);
      } else if (fieldPath === 'takeoffTime') {
        const displayEl = dataItem.querySelector('.flight-takeoff-display');
        if (displayEl) displayEl.textContent = toDisplay(processedValue);
      } else if (fieldPath === 'landTime') {
        const displayEl = dataItem.querySelector('.flight-land-display');
        if (displayEl) displayEl.textContent = toDisplay(processedValue);
      } else if (fieldPath === 'preFlightChecks' /* || fieldPath === 'postFlightChecks' */) {
        // Re-render checks display
        listFlights();
        return; // Early return since we're re-rendering
      // } else if (fieldPath === 'postFlightChecks') {
      //   // Re-render checks display
      //   listFlights();
      //   return; // Early return since we're re-rendering
      }
    }
    
    // Show subtle feedback
    const input = document.querySelector(`[data-flight-id="${flightId}"][data-field="${fieldPath}"]`);
    if (input) {
      const originalBorder = input.style.border;
      input.style.border = '2px solid #4CAF50';
      setTimeout(() => {
        input.style.border = originalBorder;
      }, 500);
    }
    
  } catch (error) {
    console.error('Error saving flight field:', error);
    const { showToast } = await import("../shared/toast.js");
    showToast('保存に失敗しました', 'error');
    // Reload to get correct data
    listFlights();
  }
}

/* ================= SAVE POST LANDING FIELD ================= */
async function savePostLandingField(flightId, fieldPath, value) {
  if (!flightId || !fieldPath) return;
  
  // Parse field path (e.g., "postLanding.comment" -> { postLanding: { comment: value } })
  const parts = fieldPath.split('.');
  if (parts.length !== 2 || parts[0] !== 'postLanding') {
    console.error('Invalid field path:', fieldPath);
    return;
  }
  
  const fieldName = parts[1]; // comment, flightSquawk, actionDate, correctiveAction
  
  // Get current flight data to preserve other postLanding fields
  const flight = findFlightByRecordId(flightId);
  if (!flight) return;
  
  const currentPostLanding = flight.postLanding || {};
  const updates = {
    postLanding: {
      ...currentPostLanding,
      [fieldName]: value
    }
  };
  
  try {
    const response = await fetch(`${API_URL}/api/flights/${flightId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + getToken()
      },
      body: JSON.stringify(updates)
    });
    
    if (!response.ok) {
      throw new Error('Save failed');
    }
    
    // Update local data
    if (!flight.postLanding) {
      flight.postLanding = {};
    }
    flight.postLanding[fieldName] = value;
    
    // Show subtle feedback (optional - can be removed if too intrusive)
    const input = document.querySelector(`[data-flight-id="${flightId}"][data-field="${fieldPath}"]`);
    if (input) {
      const originalBorder = input.style.border;
      input.style.border = '2px solid #4CAF50';
      setTimeout(() => {
        input.style.border = originalBorder;
      }, 500);
    }
    
  } catch (error) {
    console.error('Error saving postLanding field:', error);
    const { showToast } = await import("../shared/toast.js");
    showToast('保存に失敗しました', 'error');
    // Reload to get correct data
    listFlights();
  }
}

/* ================= RENDER FLIGHT PAGINATION ================= */
function renderFlightPagination(totalItems = null){
  const paginationContainer = document.getElementById("flightsPagination");
  if (!paginationContainer) return;

  const total = totalItems !== null ? totalItems : globalFlights.length;
  const totalPages = Math.ceil(total / ITEMS_PER_PAGE);
  
  // Always show pagination if there are items, even if only 1 page
  if (total <= 0) {
    paginationContainer.innerHTML = "";
    return;
  }
  
  // If only 1 page, still show page info
  if (totalPages <= 1) {
    paginationContainer.innerHTML = `<div class="pagination"><span class="pagination-info">全 ${total} 件</span></div>`;
    return;
  }

  let paginationHTML = '<div class="pagination">';
  
  // Previous button
  if (currentFlightPage > 1) {
    paginationHTML += `<button class="btn btn-ghost" onclick="goToFlightPage(${currentFlightPage - 1})">
      <i class="ri-arrow-left-line"></i> 前
    </button>`;
  } else {
    paginationHTML += `<button class="btn btn-ghost" disabled>
      <i class="ri-arrow-left-line"></i> 前
    </button>`;
  }

  // Page numbers
  paginationHTML += `<span class="pagination-info">ページ ${currentFlightPage} / ${totalPages} (全 ${total} 件)</span>`;

  // Next button
  if (currentFlightPage < totalPages) {
    paginationHTML += `<button class="btn btn-ghost" onclick="goToFlightPage(${currentFlightPage + 1})">
      次 <i class="ri-arrow-right-line"></i>
    </button>`;
  } else {
    paginationHTML += `<button class="btn btn-ghost" disabled>
      次 <i class="ri-arrow-right-line"></i>
    </button>`;
  }

  paginationHTML += '</div>';
  paginationContainer.innerHTML = paginationHTML;
}

/* ================= GO TO FLIGHT PAGE ================= */
window.goToFlightPage = function(page) {
  const searchTerm = document.getElementById("flightSearch")?.value.toLowerCase() || "";
  const startDate = document.getElementById("flightStartDate")?.value || "";
  const endDate = document.getElementById("flightEndDate")?.value || "";
  
  // Filter flights to get total count
  let filteredFlights = globalFlights.filter(f => {
    if (searchTerm) {
      const pilot = (f.pilot || "").toLowerCase();
      if (!pilot.includes(searchTerm)) return false;
    }
    if (startDate || endDate) {
      const to = resolveFlightTimes(f).takeoffTime;
      const takeoffDate = to ? new Date(to).toISOString().split("T")[0] : "";
      if (startDate && takeoffDate < startDate) return false;
      if (endDate && takeoffDate > endDate) return false;
    }
    return true;
  });
  
  const totalPages = Math.ceil(filteredFlights.length / ITEMS_PER_PAGE);
  if (page < 1 || page > totalPages) return;
  currentFlightPage = page;
  window.currentFlightPage = page;
  window.renderFlightsTable(searchTerm, startDate, endDate);
};

/* ================= OPEN EDIT MODAL - Disabled, using inline editing instead ================= */
window.openEditModal = function(flightId){
  // Redirect to inline editing instead of modal
  toggleEditFlight(flightId);
};

/* ================= CLOSE MODAL ================= */
window.closeEditModal = function(){
  // Set flag to prevent auto-save
  isClosingModal = true;
  
  // Restore original values before closing
  if (editingId) {
    const f = findFlightByRecordId(editingId);
    if (f) {
      const rt = resolveFlightTimes(f);
      // Restore all field values to original
      document.getElementById("editPurpose").value = f.purpose || "";
      document.getElementById("editLocation").value = f.location || "";
      document.getElementById("editDuration").value = normalizeDurationToHMS(rt.duration ?? f.duration);
      document.getElementById("editTakeoff").value = toInput(rt.takeoffTime);
      document.getElementById("editLanding").value = toInput(rt.landTime);
      
      // Pre-Flight Checks
      const preFlightChecksArray = Array.isArray(f.preFlightChecks) 
        ? f.preFlightChecks 
        : (f.pre && Array.isArray(f.pre) ? f.pre : []);
      document.getElementById("editPreFlightChecks").value = preFlightChecksArray.join("\n");
      
      // Post-Flight Checks
      // const postFlightChecksArray = Array.isArray(f.postFlightChecks) 
      //   ? f.postFlightChecks 
      //   : (f.post && Array.isArray(f.post) ? f.post : []);
      // document.getElementById("editPostFlightChecks").value = postFlightChecksArray.join("\n");
      
      // Post-Landing data
      const postLanding = f.postLanding || {};
      document.getElementById("editPostLanding").value = postLanding.comment || postLanding.landingComment || "";
      document.getElementById("editFlightSquawk").value = postLanding.flightSquawk || f.flightSquawk || "";
      document.getElementById("editActionDate").value = postLanding.actionDate || "";
      document.getElementById("editCorrectiveAction").value = postLanding.correctiveAction || "";
    }
  }
  
  const modal = document.getElementById("editFlightModal");
  if (modal) {
    modal.style.display = "none";
    editingId = null;
  } else {
    console.error("Edit flight modal not found");
  }
  
  // Reset flag after a short delay
  setTimeout(() => {
    isClosingModal = false;
  }, 100);
};

/* ================= SAVE EDIT ================= */
window.saveFlightEdit = async function(){
  // Parse Pre-Flight Checks from textarea (split by newline, filter empty lines)
  const preFlightChecksText = document.getElementById("editPreFlightChecks").value.trim();
  const preFlightChecks = preFlightChecksText 
    ? preFlightChecksText.split("\n").map(line => line.trim()).filter(line => line.length > 0)
    : [];

  // Parse Post-Flight Checks from textarea (split by newline, filter empty lines)
  // const postFlightChecksText = document.getElementById("editPostFlightChecks").value.trim();
  // const postFlightChecks = postFlightChecksText 
  //   ? postFlightChecksText.split("\n").map(line => line.trim()).filter(line => line.length > 0)
  //   : [];
  const postFlightChecks = [];

  // Post-Landing data
  const postLandingComment = document.getElementById("editPostLanding").value.trim();
  const flightSquawk = document.getElementById("editFlightSquawk").value.trim();
  const actionDate = document.getElementById("editActionDate").value;
  const correctiveAction = document.getElementById("editCorrectiveAction").value.trim();

  const updates = {
    purpose: document.getElementById("editPurpose").value,
    location: document.getElementById("editLocation").value,
    duration: normalizeDurationToHMS(document.getElementById("editDuration").value),
    takeoffTime: fromInput(document.getElementById("editTakeoff").value),
    landTime: fromInput(document.getElementById("editLanding").value),
    preFlightChecks: preFlightChecks,
    // postFlightChecks: postFlightChecks,
    postLanding: {
      comment: postLandingComment,
      flightSquawk: flightSquawk,
      actionDate: actionDate,
      correctiveAction: correctiveAction
    }
  };

  try {
    const response = await fetch(`${API_URL}/api/flights/${editingId}`, {
      method:"PATCH",
      headers:{
        "Content-Type":"application/json",
        Authorization:"Bearer "+ getToken()
      },
      body: JSON.stringify(updates)
    });

    // Handle error responses
    if (response.status === 401) {
      const { showToast } = await import("../shared/toast.js");
      showToast("認証エラー。再ログインしてください。", "error");
      window.location.href = "/login";
      return;
    }
    
    if (response.status === 403) {
      const errorData = await response.json().catch(() => ({}));
      const { showAlert } = await import("../shared/alertModal.js");
      showAlert(errorData.message || "アクセスが拒否されました。自分のフライトのみ編集できます。", "注意", "warning");
      return;
    }
    
    if (response.status === 404) {
      const errorData = await response.json().catch(() => ({}));
      const { showToast } = await import("../shared/toast.js");
      showToast(errorData.error || errorData.message || "フライトが見つかりませんでした。", "error");
      return;
    }

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.message || errorData.error || "更新失敗");
    }

    const { showToast } = await import("../shared/toast.js");
    showToast("更新しました", "success");

  } catch (error) {
    const { showToast } = await import("../shared/toast.js");
    showToast(error.message || "更新失敗", "error");
  }

  closeEditModal();
  listFlights();
};

/* ================= DELETE ================= */
window.deleteFlight = async function(id){
  const { showConfirm } = await import("../shared/alertModal.js");
  const ok = await showConfirm("この飛行記録を削除しますか？", "削除の確認");
  if (!ok) return;

  try {
    const response = await fetch(`${API_URL}/api/flights/${id}`, {
      method:"DELETE",
      headers:{ Authorization:"Bearer "+ getToken() }
    });

    if (!response.ok) {
      throw new Error("削除失敗");
    }

    const { showToast } = await import("../shared/toast.js");
    showToast("削除しました", "success");

  } catch (error) {
    const { showToast } = await import("../shared/toast.js");
    showToast("削除失敗", "error");
  }

  listFlights();
};

/* ================= LOAD MAINTENANCE RECORDS ================= */
export async function listMaintenance(){
  const token = getToken();
  if (!token) return;

  const showAll = document.getElementById("chkShowAllMaintenance")?.checked || false;
  const currentUserId = getUserIdFromToken(token);

  try {
    // Fetch all maintenance records
    const res = await fetch(`${API_URL}/api/maintenance`, {
      headers:{ Authorization:"Bearer "+ token }
    });

    if (res.status === 401) {
      const { showToast } = await import("../shared/toast.js");
      showToast("認証エラーが発生しました。再ログインしてください。", "error");
      window.location.href = "/login";
      return;
    }
    if (res.status === 403) {
      const tbody = document.getElementById("maintenanceTableBody");
      if (tbody) {
        tbody.innerHTML = `
          <tr>
            <td colspan="10" style="text-align: center; padding: 20px; color: red;">
              この操作を実行する権限がありません
            </td>
          </tr>
        `;
      }
      return;
    }
    if (!res.ok) {
      if (res.status === 404) {
        // If endpoint doesn't exist, try alternative approach
        const tbody = document.getElementById("maintenanceTableBody");
        if (tbody) {
          tbody.innerHTML = `
            <tr>
              <td colspan="9" style="text-align: center; padding: 20px;">
                <div class="empty-state">
                  <i class="ri-inbox-line"></i>
                  <p>データがありません。</p>
                </div>
              </td>
            </tr>
          `;
        }
        return;
      }
      const tbody = document.getElementById("maintenanceTableBody");
      if (tbody) {
        tbody.innerHTML = `
          <tr>
            <td colspan="9" style="text-align: center; padding: 20px; color: red;">
              サーバー接続エラー
            </td>
          </tr>
        `;
      }
      return;
    }

    const j = await res.json();
    let allMaintenance = Array.isArray(j) ? j : (j.data || j.maintenance || []);

    // Filter by userId if not showing all
    if (!showAll && currentUserId) {
      // No client-side filtering - backend already filters data based on user role
    }

    // Sort maintenance by date (newest first)
    allMaintenance.sort((a, b) => {
      const dateA = a.date ? new Date(a.date).getTime() : 0;
      const dateB = b.date ? new Date(b.date).getTime() : 0;
      return dateB - dateA; // Descending order (newest first)
    });

    globalMaintenance = allMaintenance;
    currentMaintenancePage = 1; // Reset to first page when data reloads
    window.currentMaintenancePage = 1; // Update window reference
    renderMaintenance();

  } catch (err) {
    console.error("Error loading maintenance:", err);
    const tbody = document.getElementById("maintenanceTableBody");
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="10" style="text-align: center; padding: 20px; color: red;">
            サーバー接続エラー
          </td>
        </tr>
      `;
    }
  }
}

/* ================= RENDER MAINTENANCE ================= */
function renderMaintenance(){
  // Get current filter values from input fields
  const searchTerm = document.getElementById("maintenanceSearch")?.value.toLowerCase() || "";
  const startDate = document.getElementById("maintenanceStartDate")?.value || "";
  const endDate = document.getElementById("maintenanceEndDate")?.value || "";
  // Use window function to ensure it's accessible
  if (typeof window.renderMaintenanceTable === 'function') {
    window.renderMaintenanceTable(searchTerm, startDate, endDate);
  }
}

// Make renderMaintenanceTable accessible globally
window.renderMaintenanceTable = function(searchTerm = "", startDate = "", endDate = ""){
  const tbody = document.getElementById("maintenanceTableBody");
  if (!tbody) return;

  // Use currentMaintenancePage from module scope, reset if needed
  if (typeof currentMaintenancePage !== 'undefined') {
    // Keep current page if already set, otherwise reset to 1
    if (currentMaintenancePage < 1) currentMaintenancePage = 1;
  } else {
    currentMaintenancePage = 1;
  }

  // Filter maintenance
  let filteredMaintenance = globalMaintenance.filter(m => {
    // Search filter
    if (searchTerm) {
      const engineer = (m.engineerName || m.Engineer?.fullName || m.engineer || "").toLowerCase();
      if (!engineer.includes(searchTerm)) return false;
    }
    
    // Date filter
    if (startDate || endDate) {
      const maintenanceDate = m.date ? new Date(m.date).toISOString().split('T')[0] : "";
      if (startDate && maintenanceDate < startDate) return false;
      if (endDate && maintenanceDate > endDate) return false;
    }
    
    return true;
  });

  if (!filteredMaintenance.length){
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align: center; padding: 20px;">
          <div class="empty-state">
            <i class="ri-inbox-line"></i>
            <p>データがありません。</p>
          </div>
        </td>
      </tr>
    `;
    renderMaintenancePagination(filteredMaintenance.length);
    return;
  }

  // Calculate pagination
  const totalPages = Math.ceil(filteredMaintenance.length / ITEMS_PER_PAGE);
  
  // Get current page from window if set (from filter), otherwise use module variable
  let page = window.currentMaintenancePage !== undefined ? window.currentMaintenancePage : currentMaintenancePage;
  
  // Adjust current page if it's beyond available pages
  if (page > totalPages && totalPages > 0) {
    page = totalPages;
  }
  
  // Update both references
  currentMaintenancePage = page;
  window.currentMaintenancePage = page;
  
  const startIndex = (page - 1) * ITEMS_PER_PAGE;
  const endIndex = startIndex + ITEMS_PER_PAGE;
  const currentMaintenance = filteredMaintenance.slice(startIndex, endIndex);

  // Render table rows
  tbody.innerHTML = "";
  currentMaintenance.forEach(m => {
    let date = "—";
    let dateInput = "";
    if (m.date) {
      try {
        const dateObj = new Date(m.date);
        if (!isNaN(dateObj.getTime())) {
          date = dateObj.toLocaleDateString("ja-JP");
          dateInput = dateObj.toISOString().split('T')[0];
        }
      } catch (e) {
        console.error("Error parsing date:", e);
      }
    }
    const recordId = String(m._id || m.id || "");
    
    const row = document.createElement("tr");
    row.setAttribute("data-maintenance-id", recordId);
    
    row.innerHTML = `
      <td style="display: none;">${escapeHtml(recordId || "—")}</td>
      <td>
        <span class="editable-cell" data-maintenance-id="${recordId}" data-field="engineer" data-editing="false">${escapeHtml(m.engineerName || m.Engineer?.fullName || m.engineer || "—")}</span>
      </td>
      <td>
        <span class="editable-cell" data-maintenance-id="${recordId}" data-field="drone" data-drone-id="${escapeHtml(m.Drone?.id || m.droneId || "")}" data-editing="false">${escapeHtml(m.Drone?.droneName || m.drone || "—")}</span>
      </td>
      <td>
        <span class="editable-cell" data-maintenance-id="${recordId}" data-field="regId" data-editing="false">${escapeHtml(m.regId || "—")}</span>
      </td>
      <td>
        <span class="editable-cell" data-maintenance-id="${recordId}" data-field="date" data-editing="false" style="display: none;">${date}</span>
        <input type="date" class="editable-input" data-maintenance-id="${recordId}" data-field="date" value="${dateInput}" style="display: none; width: 100%; padding: 4px 8px; border: 1px solid #ddd; border-radius: 4px;">
      </td>
      <td>
        <span class="editable-cell" data-maintenance-id="${recordId}" data-field="place" data-editing="false">${escapeHtml(m.place || "—")}</span>
      </td>
      <td>
        <span class="editable-cell" data-maintenance-id="${recordId}" data-field="total" data-editing="false">${escapeHtml(m.total || "—")}</span>
      </td>
      <td>
        <span class="editable-cell" data-maintenance-id="${recordId}" data-field="reason" data-editing="false">${escapeHtml(m.reason || "—")}</span>
      </td>
      <td>
        <span class="editable-cell" data-maintenance-id="${recordId}" data-field="remarks" data-editing="false">${escapeHtml(m.remarks || "—")}</span>
      </td>
      <td>
        <div class="action-buttons">
          <button class="btn btn-sm btn-primary" onclick="toggleEditMaintenance('${recordId}')" id="editMaintenanceBtn-${recordId}">
            <i class="ri-edit-line"></i> 編集
          </button>
          <button class="btn btn-sm btn-success" onclick="saveMaintenanceChanges('${recordId}')" id="saveMaintenanceBtn-${recordId}" style="display: none;">
            <i class="ri-save-line"></i> 保存
          </button>
          <button class="btn btn-sm btn-secondary" onclick="cancelMaintenanceChanges('${recordId}')" id="cancelMaintenanceBtn-${recordId}" style="display: none;">
            <i class="ri-close-line"></i> キャンセル
          </button>
          <button class="btn btn-sm btn-danger" onclick="deleteMaintenance('${recordId}')" id="deleteMaintenanceBtn-${recordId}">
            <i class="ri-delete-bin-line"></i> 削除
          </button>
        </div>
      </td>
    `;
    
    tbody.appendChild(row);
  });

  // Render pagination
  renderMaintenancePagination(filteredMaintenance.length);
  
  // Initialize display for date field
  currentMaintenance.forEach(m => {
    const recordId = String(m._id || m.id || "");
    const row = document.querySelector(`tr[data-maintenance-id="${recordId}"]`);
    if (row) {
      // Show display cell, hide input initially
      const displayCell = row.querySelector('.editable-cell[data-field="date"]');
      const inputCell = row.querySelector('.editable-input[data-field="date"]');
      if (displayCell) displayCell.style.display = '';
      if (inputCell) inputCell.style.display = 'none';
    }
  });
}

// Toggle edit mode for maintenance
window.toggleEditMaintenance = function(maintenanceId) {
  const row = document.querySelector(`tr[data-maintenance-id="${maintenanceId}"]`);
  if (!row) return;
  
  const cells = row.querySelectorAll('.editable-cell[data-maintenance-id="' + maintenanceId + '"]');
  const inputs = row.querySelectorAll('.editable-input[data-maintenance-id="' + maintenanceId + '"]');
  const isEditing = cells[0]?.getAttribute('data-editing') === 'true';
  
  cells.forEach(cell => {
    if (isEditing) {
      cell.setAttribute('contenteditable', 'false');
      cell.setAttribute('data-editing', 'false');
      cell.style.cursor = '';
      // Show display cell for date
      if (cell.getAttribute('data-field') === 'date') {
        cell.style.display = '';
        const input = row.querySelector('.editable-input[data-field="date"]');
        if (input) input.style.display = 'none';
      }
    } else {
      // Save original value
      cell.setAttribute('data-original-value', cell.textContent);
      cell.setAttribute('contenteditable', 'true');
      cell.setAttribute('data-editing', 'true');
      cell.style.cursor = 'text';
      // Hide display cell for date, show input
      if (cell.getAttribute('data-field') === 'date') {
        cell.style.display = 'none';
        const input = row.querySelector('.editable-input[data-field="date"]');
        if (input) {
          input.style.display = 'block';
          input.style.pointerEvents = 'auto';
          input.style.backgroundColor = '';
        }
      }
    }
  });
  
  inputs.forEach(input => {
    if (isEditing) {
      input.style.pointerEvents = 'none';
      input.style.backgroundColor = '#f5f5f5';
      input.setAttribute('data-editing', 'false');
      input.style.display = 'none';
      // Show corresponding display cell
      const displayCell = row.querySelector('.editable-cell[data-field="date"]');
      if (displayCell) displayCell.style.display = '';
    } else {
      // Save original value
      input.setAttribute('data-original-value', input.value);
      input.style.pointerEvents = 'auto';
      input.style.backgroundColor = '';
      input.setAttribute('data-editing', 'true');
      // Hide corresponding display cell
      const displayCell = row.querySelector('.editable-cell[data-field="date"]');
      if (displayCell) displayCell.style.display = 'none';
    }
  });
  
  // Highlight entire row when editing
  if (isEditing) {
    row.classList.remove('row-editing');
  } else {
    row.classList.add('row-editing');
  }
  
  // Toggle buttons
  const editBtn = document.getElementById(`editMaintenanceBtn-${maintenanceId}`);
  const saveBtn = document.getElementById(`saveMaintenanceBtn-${maintenanceId}`);
  const cancelBtn = document.getElementById(`cancelMaintenanceBtn-${maintenanceId}`);
  const deleteBtn = document.getElementById(`deleteMaintenanceBtn-${maintenanceId}`);
  
  if (isEditing) {
    if (editBtn) editBtn.style.display = 'inline-flex';
    if (saveBtn) saveBtn.style.display = 'none';
    if (cancelBtn) cancelBtn.style.display = 'none';
    if (deleteBtn) deleteBtn.style.display = 'inline-flex';
  } else {
    if (editBtn) editBtn.style.display = 'none';
    if (saveBtn) saveBtn.style.display = 'inline-flex';
    if (cancelBtn) cancelBtn.style.display = 'inline-flex';
    if (deleteBtn) deleteBtn.style.display = 'none';
  }
};

// Cancel maintenance changes
window.cancelMaintenanceChanges = function(maintenanceId) {
  const row = document.querySelector(`tr[data-maintenance-id="${maintenanceId}"]`);
  if (!row) return;
  
  // Restore original values
  const cells = row.querySelectorAll('.editable-cell[data-maintenance-id="' + maintenanceId + '"]');
  const inputs = row.querySelectorAll('.editable-input[data-maintenance-id="' + maintenanceId + '"]');
  
  cells.forEach(cell => {
    const originalValue = cell.getAttribute('data-original-value');
    if (originalValue !== null) {
      cell.textContent = originalValue;
    }
  });
  
  inputs.forEach(input => {
    const originalValue = input.getAttribute('data-original-value');
    if (originalValue !== null) {
      input.value = originalValue;
    }
  });
  
  // Disable editing mode
  toggleEditMaintenance(maintenanceId);
};

// Save maintenance changes (rename to avoid conflict)
window.saveMaintenanceChanges = async function(maintenanceId) {
  const row = document.querySelector(`tr[data-maintenance-id="${maintenanceId}"]`);
  if (!row) return;
  
  const maintenance = globalMaintenance.find(m => {
    const mId = String(m._id || m.id || "");
    return mId === maintenanceId;
  });
  if (!maintenance) return;
  
  const updates = {};
  const cells = row.querySelectorAll('.editable-cell[data-maintenance-id="' + maintenanceId + '"]');
  const inputs = row.querySelectorAll('.editable-input[data-maintenance-id="' + maintenanceId + '"]');
  
  // Collect values from editable cells
  cells.forEach(cell => {
    const field = cell.getAttribute('data-field');
    if (field && field !== 'date') {
      updates[field] = cell.textContent.trim();
    }
    if (field === 'drone' && cell.dataset?.droneId) {
      updates.droneId = cell.dataset.droneId.trim() || null;
    }
  });

  if (updates.engineer) {
    const engineerId = await resolvePilotIdByName(updates.engineer);
    if (engineerId) updates.engineerId = engineerId;
  }
  
  // Collect values from inputs (date field)
  inputs.forEach(input => {
    const field = input.getAttribute('data-field');
    if (field === 'date') {
      updates[field] = input.value;
    }
  });
  
  try {
    const response = await fetch(`${API_URL}/api/maintenance/${maintenanceId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + getToken()
      },
      body: JSON.stringify(updates)
    });
    
    if (!response.ok) {
      throw new Error('保存に失敗しました');
    }
    
    // Update local data
    Object.keys(updates).forEach(key => {
      maintenance[key] = updates[key];
    });
    
    // Update display value for date
    if (updates.date) {
      const displayCell = row.querySelector('.editable-cell[data-field="date"]');
      if (displayCell) {
        try {
          const dateObj = new Date(updates.date);
          if (!isNaN(dateObj.getTime())) {
            displayCell.textContent = dateObj.toLocaleDateString("ja-JP");
          }
        } catch (e) {
          displayCell.textContent = updates.date;
        }
      }
    }
    
    const { showToast } = await import("../shared/toast.js");
    showToast('保存しました', 'success');
    
    // Disable editing mode
    toggleEditMaintenance(maintenanceId);
    
  } catch (error) {
    console.error('Error saving maintenance:', error);
    const { showToast } = await import("../shared/toast.js");
    showToast('保存に失敗しました', 'error');
  }
};

async function resolvePilotIdByName(name) {
  const token = getToken();
  if (!token || !name) return "";
  try {
    const res = await fetch(`${API_URL}/api/pilots`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return "";
    const data = await res.json();
    const match = (Array.isArray(data) ? data : []).find(
      (p) => (p?.fullName || "").trim() === String(name).trim()
    );
    return match?.id || match?._id || "";
  } catch (e) {
    console.warn("Failed to resolve engineerId", e);
    return "";
  }
}

/* ================= RENDER MAINTENANCE PAGINATION ================= */
function renderMaintenancePagination(totalItems = null){
  const paginationContainer = document.getElementById("maintenancePagination");
  if (!paginationContainer) return;

  const total = totalItems !== null ? totalItems : globalMaintenance.length;
  const totalPages = Math.ceil(total / ITEMS_PER_PAGE);
  
  // Always show pagination if there are items, even if only 1 page
  if (total <= 0) {
    paginationContainer.innerHTML = "";
    return;
  }
  
  // If only 1 page, still show page info
  if (totalPages <= 1) {
    paginationContainer.innerHTML = `<div class="pagination"><span class="pagination-info">全 ${total} 件</span></div>`;
    return;
  }

  let paginationHTML = '<div class="pagination">';
  
  // Previous button
  if (currentMaintenancePage > 1) {
    paginationHTML += `<button class="btn btn-ghost" onclick="goToMaintenancePage(${currentMaintenancePage - 1})">
      <i class="ri-arrow-left-line"></i> 前
    </button>`;
  } else {
    paginationHTML += `<button class="btn btn-ghost" disabled>
      <i class="ri-arrow-left-line"></i> 前
    </button>`;
  }

  // Page numbers
  paginationHTML += `<span class="pagination-info">ページ ${currentMaintenancePage} / ${totalPages} (全 ${total} 件)</span>`;

  // Next button
  if (currentMaintenancePage < totalPages) {
    paginationHTML += `<button class="btn btn-ghost" onclick="goToMaintenancePage(${currentMaintenancePage + 1})">
      次 <i class="ri-arrow-right-line"></i>
    </button>`;
  } else {
    paginationHTML += `<button class="btn btn-ghost" disabled>
      次 <i class="ri-arrow-right-line"></i>
    </button>`;
  }

  paginationHTML += '</div>';
  paginationContainer.innerHTML = paginationHTML;
}

/* ================= GO TO MAINTENANCE PAGE ================= */
window.goToMaintenancePage = function(page) {
  const searchTerm = document.getElementById("maintenanceSearch")?.value.toLowerCase() || "";
  const startDate = document.getElementById("maintenanceStartDate")?.value || "";
  const endDate = document.getElementById("maintenanceEndDate")?.value || "";
  
  // Filter maintenance to get total count
  let filteredMaintenance = globalMaintenance.filter(m => {
    if (searchTerm) {
      const engineer = (m.engineer || "").toLowerCase();
      if (!engineer.includes(searchTerm)) return false;
    }
    if (startDate || endDate) {
      const maintenanceDate = m.date ? new Date(m.date).toISOString().split('T')[0] : "";
      if (startDate && maintenanceDate < startDate) return false;
      if (endDate && maintenanceDate > endDate) return false;
    }
    return true;
  });
  
  const totalPages = Math.ceil(filteredMaintenance.length / ITEMS_PER_PAGE);
  if (page < 1 || page > totalPages) return;
  currentMaintenancePage = page;
  window.currentMaintenancePage = page;
  window.renderMaintenanceTable(searchTerm, startDate, endDate);
};

/* ================= ATTACH MAINTENANCE CANCEL BUTTON LISTENERS ================= */
function attachMaintenanceCancelButtonListeners() {
  const cancelButtons = document.querySelectorAll('[data-maintenance-cancel-id]');
  
  cancelButtons.forEach(btn => {
    if (btn.hasAttribute('data-listener-attached')) return;
    btn.setAttribute('data-listener-attached', 'true');
    
    btn.addEventListener('click', function() {
      const maintenanceId = this.getAttribute('data-maintenance-cancel-id');
      if (!maintenanceId) return;
      
      cancelMaintenanceEdit(maintenanceId);
    });
  });
}

/* ================= CANCEL MAINTENANCE EDIT ================= */
function cancelMaintenanceEdit(maintenanceId) {
  const dataItem = document.querySelector(`[data-maintenance-id="${maintenanceId}"]`);
  if (!dataItem) return;
  
  // Set flag to prevent auto-save during cancel
  isCancellingMaintenance = true;
  
  // Get original maintenance data
  const maintenance = globalMaintenance.find(m => {
    const mId = String(m._id || m.id || "");
    return mId === maintenanceId;
  });
  if (!maintenance) {
    isCancellingMaintenance = false;
    return;
  }
  
  // Restore all input values to original
  const editInputs = dataItem.querySelectorAll('[data-maintenance-id][data-field]');
  
  editInputs.forEach(input => {
    const fieldPath = input.getAttribute('data-field');
    if (!fieldPath) return;
    
    let originalValue = maintenance[fieldPath] || '';
    
    if (fieldPath === 'date' && originalValue) {
      // Format date for date input
      if (typeof originalValue === 'string') {
        originalValue = originalValue.split('T')[0];
      } else if (originalValue instanceof Date) {
        originalValue = originalValue.toISOString().split('T')[0];
      }
    }
    
    input.value = originalValue;
  });
  
  // Force disable edit mode (don't toggle, just disable)
  if (dataItem.classList.contains('edit-mode')) {
    dataItem.classList.remove('edit-mode');
    
    // Hide edit inputs, show display
    const displayElements = dataItem.querySelectorAll('.maintenance-engineer-display, .maintenance-drone-display, .maintenance-regid-display, .maintenance-place-display, .maintenance-total-display, .maintenance-detail-display, .maintenance-reason-display, .maintenance-remarks-display, .maintenance-date-display');
    const editElements = dataItem.querySelectorAll('.maintenance-engineer-edit, .maintenance-drone-edit, .maintenance-regid-edit, .maintenance-place-edit, .maintenance-total-edit, .maintenance-detail-edit, .maintenance-reason-edit, .maintenance-remarks-edit, .maintenance-date-edit');
    
    displayElements.forEach(el => el.style.display = '');
    editElements.forEach(el => {
      el.style.display = 'none';
      el.disabled = true; // Disable inputs when cancelling
    });
    
    // Update buttons
    const editBtn = dataItem.querySelector('[data-maintenance-edit-id]');
    const cancelBtn = dataItem.querySelector('[data-maintenance-cancel-id]');
    if (editBtn) editBtn.textContent = '✏️ 編集';
    if (cancelBtn) cancelBtn.style.display = 'none';
  }
  
  // Reset flag after a short delay to allow blur events to complete
  setTimeout(() => {
    isCancellingMaintenance = false;
  }, 100);
}

/* ================= TOGGLE MAINTENANCE EDIT MODE ================= */
function toggleMaintenanceEditMode(maintenanceId) {
  const dataItem = document.querySelector(`[data-maintenance-id="${maintenanceId}"]`);
  if (!dataItem) return;
  
  const isEditMode = dataItem.classList.contains('edit-mode');
  
  if (isEditMode) {
    // Disable edit mode
    dataItem.classList.remove('edit-mode');
    
    // Hide edit inputs, show display
    const displayElements = dataItem.querySelectorAll('.maintenance-engineer-display, .maintenance-drone-display, .maintenance-regid-display, .maintenance-place-display, .maintenance-total-display, .maintenance-detail-display, .maintenance-reason-display, .maintenance-remarks-display, .maintenance-date-display');
    const editElements = dataItem.querySelectorAll('.maintenance-engineer-edit, .maintenance-drone-edit, .maintenance-regid-edit, .maintenance-place-edit, .maintenance-total-edit, .maintenance-detail-edit, .maintenance-reason-edit, .maintenance-remarks-edit, .maintenance-date-edit');
    
    displayElements.forEach(el => el.style.display = '');
    editElements.forEach(el => {
      el.style.display = 'none';
      el.disabled = true; // Disable inputs when exiting edit mode
    });
    
    // Update buttons
    const editBtn = dataItem.querySelector('[data-maintenance-edit-id]');
    const cancelBtn = dataItem.querySelector('[data-maintenance-cancel-id]');
    if (editBtn) editBtn.textContent = '✏️ 編集';
    if (cancelBtn) cancelBtn.style.display = 'none';
  } else {
    // Enable edit mode
    dataItem.classList.add('edit-mode');
    
    // Show edit inputs, hide display
    const displayElements = dataItem.querySelectorAll('.maintenance-engineer-display, .maintenance-drone-display, .maintenance-regid-display, .maintenance-place-display, .maintenance-total-display, .maintenance-detail-display, .maintenance-reason-display, .maintenance-remarks-display, .maintenance-date-display');
    const editElements = dataItem.querySelectorAll('.maintenance-engineer-edit, .maintenance-drone-edit, .maintenance-regid-edit, .maintenance-place-edit, .maintenance-total-edit, .maintenance-detail-edit, .maintenance-reason-edit, .maintenance-remarks-edit, .maintenance-date-edit');
    
    displayElements.forEach(el => el.style.display = 'none');
    editElements.forEach(el => {
      el.style.display = '';
      el.disabled = false; // Enable inputs when entering edit mode
    });
    
    // Update buttons
    const editBtn = dataItem.querySelector('[data-maintenance-edit-id]');
    const cancelBtn = dataItem.querySelector('[data-maintenance-cancel-id]');
    if (editBtn) editBtn.textContent = '💾 保存';
    if (cancelBtn) cancelBtn.style.display = '';
    
    // Focus first input
    const firstInput = dataItem.querySelector('.maintenance-engineer-edit, .maintenance-drone-edit, .maintenance-regid-edit');
    if (firstInput) firstInput.focus();
  }
}

/* ================= ATTACH MAINTENANCE EDIT LISTENERS ================= */
function attachMaintenanceEditListeners() {
  // No auto-save on blur - users must click save button
  // This function is kept for potential future use but currently does nothing
}

/* ================= SAVE ALL MAINTENANCE CHANGES ================= */
async function saveAllMaintenanceChanges(maintenanceId) {
  const dataItem = document.querySelector(`[data-maintenance-id="${maintenanceId}"]`);
  if (!dataItem) return;
  
  const maintenance = globalMaintenance.find(m => {
    const mId = String(m._id || m.id || "");
    return mId === maintenanceId;
  });
  if (!maintenance) return;
  
  // Collect all field values
  const editInputs = dataItem.querySelectorAll('[data-maintenance-id="' + maintenanceId + '"][data-field]');
  const updates = {};
  
  editInputs.forEach(input => {
    const fieldPath = input.getAttribute('data-field');
    if (!fieldPath) return;
    
    let value = input.value;
    if (input.type === 'date') {
      value = value || '';
    } else {
      value = value.trim();
    }
    
    updates[fieldPath] = value;
  });
  
  // Save all changes in one request
  try {
    const response = await fetch(`${API_URL}/api/maintenance/${maintenanceId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + getToken()
      },
      body: JSON.stringify(updates)
    });
    
    if (response.status === 401) {
      const { showToast } = await import("../shared/toast.js");
      showToast("認証エラーが発生しました。再ログインしてください。", "error");
      window.location.href = "/login";
      return;
    }
    if (response.status === 403) {
      const { showAlert } = await import("../shared/alertModal.js");
      showAlert("この操作を実行する権限がありません。自分のメンテナンス記録のみ編集できます。", "注意", "warning");
      listMaintenance();
      return;
    }
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ message: "保存に失敗しました" }));
      throw new Error(errorData.message || 'Save failed');
    }
    
    // Update local data
    Object.keys(updates).forEach(key => {
      maintenance[key] = updates[key];
    });
    
    // Update displays
    editInputs.forEach(input => {
      const fieldPath = input.getAttribute('data-field');
      if (!fieldPath) return;
      
      if (fieldPath === 'date') {
        const displayEl = dataItem.querySelector('.maintenance-date-display');
        if (displayEl && input.value) {
          try {
            const dateObj = new Date(input.value);
            if (!isNaN(dateObj.getTime())) {
              displayEl.textContent = dateObj.toLocaleDateString("ja-JP");
            }
          } catch (e) {
            displayEl.textContent = input.value;
          }
        }
      } else {
        const displayClass = `.maintenance-${fieldPath}-display`;
        const displayEl = dataItem.querySelector(displayClass);
        if (displayEl) {
          displayEl.textContent = input.value || "—";
        }
      }
    });
    
    const { showToast } = await import("../shared/toast.js");
    showToast('保存しました', 'success');
    
  } catch (error) {
    console.error('Error saving maintenance changes:', error);
    const { showToast } = await import("../shared/toast.js");
    showToast('保存に失敗しました', 'error');
    listMaintenance();
  }
}

/* ================= SAVE MAINTENANCE FIELD ================= */
async function saveMaintenanceField(maintenanceId, fieldPath, value) {
  if (!maintenanceId || !fieldPath) return;
  
  // Get current maintenance data
  const maintenance = globalMaintenance.find(m => {
    const mId = String(m._id || m.id || "");
    return mId === maintenanceId;
  });
  if (!maintenance) return;
  
  const updates = {
    [fieldPath]: value
  };
  
  try {
    const response = await fetch(`${API_URL}/api/maintenance/${maintenanceId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + getToken()
      },
      body: JSON.stringify(updates)
    });
    
    if (response.status === 401) {
      const { showToast } = await import("../shared/toast.js");
      showToast("認証エラーが発生しました。再ログインしてください。", "error");
      window.location.href = "/login";
      return;
    }
    if (response.status === 403) {
      const { showAlert } = await import("../shared/alertModal.js");
      showAlert("この操作を実行する権限がありません。自分のメンテナンス記録のみ編集できます。", "注意", "warning");
      listMaintenance();
      return;
    }
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ message: "保存に失敗しました" }));
      throw new Error(errorData.message || 'Save failed');
    }
    
    // Update local data
    maintenance[fieldPath] = value;
    
    // Update display
    const dataItem = document.querySelector(`[data-maintenance-id="${maintenanceId}"]`);
    if (dataItem) {
      if (fieldPath === 'date') {
        const displayEl = dataItem.querySelector('.maintenance-date-display');
        if (displayEl && value) {
          try {
            const dateObj = new Date(value);
            if (!isNaN(dateObj.getTime())) {
              displayEl.textContent = dateObj.toLocaleDateString("ja-JP");
            }
          } catch (e) {
            displayEl.textContent = value;
          }
        }
      } else {
        const displayClass = `.maintenance-${fieldPath}-display`;
        const displayEl = dataItem.querySelector(displayClass);
        if (displayEl) {
          displayEl.textContent = value || "—";
        }
      }
    }
    
    // Show subtle feedback
    const input = document.querySelector(`[data-maintenance-id="${maintenanceId}"][data-field="${fieldPath}"]`);
    if (input) {
      const originalBorder = input.style.border;
      input.style.border = '2px solid #4CAF50';
      setTimeout(() => {
        input.style.border = originalBorder;
      }, 500);
    }
    
  } catch (error) {
    console.error('Error saving maintenance field:', error);
    const { showToast } = await import("../shared/toast.js");
    showToast('保存に失敗しました', 'error');
    // Reload to get correct data
    listMaintenance();
  }
}

/* ================= OPEN EDIT MAINTENANCE MODAL - Disabled, using inline editing instead ================= */
window.openEditMaintenanceModal = function(id){
  // Redirect to inline editing instead of modal
  toggleEditMaintenance(String(id));
};

/* ================= CLOSE EDIT MAINTENANCE MODAL ================= */
window.closeEditMaintenanceModal = function(){
  // Set flag to prevent auto-save
  isClosingModal = true;
  
  // Restore original values before closing
  if (editingMaintenanceId) {
    const idStr = String(editingMaintenanceId);
    const m = globalMaintenance.find(x => {
      const xId = String(x._id || x.id || "");
      return xId === idStr;
    });
    
    if (m) {
      // Restore all field values to original
      document.getElementById("editEngineer").value = m.engineer || "";
      document.getElementById("editDrone").value = m.drone || "";
      document.getElementById("editRegId").value = m.regId || "";
      
      // Format date for date input (YYYY-MM-DD)
      if (m.date) {
        let dateStr = "";
        try {
          if (typeof m.date === "string") {
            dateStr = m.date.split("T")[0];
          } else if (m.date instanceof Date) {
            dateStr = m.date.toISOString().split("T")[0];
          } else {
            const dateObj = new Date(m.date);
            if (!isNaN(dateObj.getTime())) {
              dateStr = dateObj.toISOString().split("T")[0];
            }
          }
        } catch (e) {
          console.error("Error parsing date:", e);
        }
        document.getElementById("editMaintenanceDate").value = dateStr;
      } else {
        document.getElementById("editMaintenanceDate").value = "";
      }
      
      document.getElementById("editPlace").value = m.place || "";
      document.getElementById("editTotal").value = m.total || "";
      document.getElementById("editReason").value = m.reason || "";
      document.getElementById("editRemarks").value = m.remarks || "";
      document.getElementById("editDetail").value = m.detail || "";
    }
  }
  
  const modal = document.getElementById("editMaintenanceModal");
  if (modal) {
    modal.style.display = "none";
    editingMaintenanceId = null;
  } else {
    console.error("Edit maintenance modal not found");
  }
  
  // Reset flag after a short delay
  setTimeout(() => {
    isClosingModal = false;
  }, 100);
};

/* ================= SAVE MAINTENANCE EDIT ================= */
window.saveMaintenanceEdit = async function(){
  const updates = {
    engineer: document.getElementById("editEngineer").value.trim(),
    drone: document.getElementById("editDrone").value.trim(),
    regId: document.getElementById("editRegId").value.trim(),
    date: document.getElementById("editMaintenanceDate").value,
    place: document.getElementById("editPlace").value.trim(),
    total: document.getElementById("editTotal").value.trim(),
    reason: document.getElementById("editReason").value.trim(),
    remarks: document.getElementById("editRemarks").value.trim(),
    detail: document.getElementById("editDetail").value.trim()
  };

  // Validate required fields
  if (!updates.drone || !updates.engineer || !updates.date) {
    const { showAlert } = await import("../shared/alertModal.js");
    showAlert("ドローン・実施者・日付を入力してください。", "注意", "warning");
    return;
  }

  try {
    const res = await fetch(`${API_URL}/api/maintenance/${editingMaintenanceId}`, {
      method:"PATCH",
      headers:{
        "Content-Type":"application/json",
        Authorization:"Bearer "+ getToken()
      },
      body: JSON.stringify(updates)
    });

    if (res.status === 401) {
      const { showToast } = await import("../shared/toast.js");
      showToast("認証エラーが発生しました。再ログインしてください。", "error");
      window.location.href = "/login";
      return;
    }
    if (res.status === 403) {
      const { showAlert } = await import("../shared/alertModal.js");
      showAlert("この操作を実行する権限がありません。自分のメンテナンス記録のみ編集できます。", "注意", "warning");
      closeEditMaintenanceModal();
      listMaintenance();
      return;
    }
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({ message: "更新失敗" }));
      const { showToast } = await import("../shared/toast.js");
      showToast(errorData.message || "更新失敗", "error");
      return;
    }

    const { showToast } = await import("../shared/toast.js");
    showToast("更新しました", "success");

  } catch (err) {
    console.error("Error updating maintenance:", err);
    const { showToast } = await import("../shared/toast.js");
    showToast("更新失敗", "error");
  }

  closeEditMaintenanceModal();
  listMaintenance();
};

/* ================= DELETE MAINTENANCE ================= */
window.deleteMaintenance = async function(id){
  const { showConfirm } = await import("../shared/alertModal.js");
  const ok = await showConfirm("この点検整備記録を削除しますか？", "削除の確認");
  if (!ok) return;

  try {
    const res = await fetch(`${API_URL}/api/maintenance/${id}`, {
      method:"DELETE",
      headers:{ Authorization:"Bearer "+ getToken() }
    });

    if (res.status === 401) {
      const { showToast } = await import("../shared/toast.js");
      showToast("認証エラーが発生しました。再ログインしてください。", "error");
      window.location.href = "/login";
      return;
    }
    if (res.status === 403) {
      const { showAlert } = await import("../shared/alertModal.js");
      showAlert("この操作を実行する権限がありません。自分のメンテナンス記録のみ削除できます。", "注意", "warning");
      listMaintenance();
      return;
    }
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({ message: "削除失敗" }));
      const { showToast } = await import("../shared/toast.js");
      showToast(errorData.message || "削除失敗", "error");
      return;
    }

    const { showToast } = await import("../shared/toast.js");
    showToast("削除しました", "success");

  } catch (err) {
    console.error("Error deleting maintenance:", err);
    const { showToast } = await import("../shared/toast.js");
    showToast("削除失敗", "error");
  }

  listMaintenance();
};

/* ================= MODAL CLICK OUTSIDE TO CLOSE - Disabled, using inline editing ================= */
// Modals are disabled, using inline editing instead
// Ensure modals stay hidden
document.addEventListener('DOMContentLoaded', function() {
  const editFlightModal = document.getElementById("editFlightModal");
  const editMaintenanceModal = document.getElementById("editMaintenanceModal");
  if (editFlightModal) {
    editFlightModal.style.display = 'none';
    editFlightModal.style.visibility = 'hidden';
    editFlightModal.style.opacity = '0';
    editFlightModal.style.pointerEvents = 'none';
  }
  if (editMaintenanceModal) {
    editMaintenanceModal.style.display = 'none';
    editMaintenanceModal.style.visibility = 'hidden';
    editMaintenanceModal.style.opacity = '0';
    editMaintenanceModal.style.pointerEvents = 'none';
  }
});

/* ================= LISTENERS FOR AUTOCALC ================= */
const editTakeoff = document.getElementById("editTakeoff");
const editLanding = document.getElementById("editLanding");
if (editTakeoff) {
  editTakeoff.addEventListener("change", calcDuration);
}
if (editLanding) {
  editLanding.addEventListener("change", calcDuration);
}

/* ================= INIT ================= */
listFlights();
listMaintenance();
// Expose functions to window for HTML onclick handlers
window.listFlights = listFlights;
window.listMaintenance = listMaintenance;

const chkShowAll = document.getElementById("chkShowAll");
if (chkShowAll) {
  chkShowAll.onchange = listFlights;
}
const chkShowAllMaintenance = document.getElementById("chkShowAllMaintenance");
if (chkShowAllMaintenance) {
  chkShowAllMaintenance.onchange = listMaintenance;
}
