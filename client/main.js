import { renderChecklist, toggleAll, preFlightChecks /*, postFlightChecks */ } from "./features/checklist/checklist.js";
import { saveAndStart, takeoff, land, saveFlightRecord, openManualFlightTimeModal } from "./features/flight/flightControl.js";
import { renderSummaries } from "./features/flight/summary.js";
import { savePDF as originalSavePDF } from "./features/reports/pdfHandler.js";
import { setupExportForm1, setupExportForm1CSV, setupReportExport, getPilotDisplayName } from "./features/reports/reportExport.js";
import {
  setupPersonalRecordExport,
  setupPersonalRecordCSVExport,
} from "./features/reports/personalRecords/reportPersonalRecord.js";
import { droneRegistryGroups, formatDroneValue, parseDroneValue, normalizeDronePart } from "./features/shared/constants.js";
import { formatDuration } from "./features/shared/utils.js";
import { showToast } from "./features/shared/toast.js";
import { showAlert } from "./features/shared/alertModal.js";
import { setupRegistrationPilotSection } from "./features/registration/registrationPilot.js";
import { setupRegistrationDroneSection } from "./features/registration/registrationDrone.js";

// Expose for classic scripts (e.g. map.js)
window.showToast = showToast;
window.showAlert = showAlert;

// Cho phép gọi từ HTML inline
window.toggleAll = toggleAll;
window.saveAndStart = saveAndStart;
window.takeoff = takeoff;
window.land = land;
window.saveFlightRecord = saveFlightRecord;
window.openManualFlightTimeModal = openManualFlightTimeModal;


/* ============================================================
   LOCK / UNLOCK SECTIONS
============================================================ */


// OLD SIDEBAR CODE (HIDDEN - Now handled by sidebar.js component)
/*
document.addEventListener("DOMContentLoaded", () => {
  document.body.classList.add("sidebar-collapsed");
  const toggleBtn = document.getElementById("sidebarToggleBtn");
  if (!toggleBtn) return;

  toggleBtn.addEventListener("click", () => {
    document.body.classList.toggle("sidebar-collapsed");
  });
});
*/

// Sidebar is now handled by features/shared/sidebar.js
// This ensures sidebar toggle works correctly across all pages



function lockPostFlightChecklist() {
  // No-op: automatic locking removed to allow editing at any time
}

function unlockPostFlightChecklist() {
  // No-op: automatic locking removed to allow editing at any time
}

function lockPostLandingSection() {
  // No-op: automatic locking removed to allow editing at any time
}

function unlockPostLandingSection() {
  // No-op: automatic locking removed to allow editing at any time
}

/* ============================================================
   OVERRIDE TAKEOFF / LAND / SAVE PDF
============================================================ */

const originalTakeoff = takeoff;
window.takeoff = function (...args) {
  originalTakeoff(...args);
  unlockPostFlightChecklist();
};

const originalLand = land;
window.land = function (...args) {
  originalLand(...args);
  unlockPostLandingSection();
};

window.savePDF = async function (...args) {
  try {
    await originalSavePDF(...args);
  } catch (err) {
    console.error("PDF export error:", err);
    showToast("PDF出力中にエラーが発生しました。", "error");
  }
};

/* ============================================================
   DOM READY
============================================================ */

let summaryToggleInitialized = false;  // 🔥 FIX DOUBLE EVENT

document.addEventListener("DOMContentLoaded", async () => {
  const base = window.location.origin + "/features";
  const [checklistHTML, postChecklistHTML, flightHTML, postLandingHTML, reportHTML] = await Promise.all([
    fetch(base + "/checklist/checklist.html").then(r => r.text()),
    fetch(base + "/checklist/postChecklist.html").then(r => r.text()),
    fetch(base + "/flight/flight.html").then(r => r.text()),
    fetch(base + "/flight/postLanding.html").then(r => r.text()),
    fetch(base + "/reports/reportExport.html").then(r => r.text()),
  ]);

  const checklistSection = document.getElementById("checklistSection");
  if (checklistSection) checklistSection.innerHTML = checklistHTML;
  
  const flightControlSection = document.getElementById("flightControlSection");
  if (flightControlSection) flightControlSection.innerHTML = flightHTML;
  
  const postChecklistHost = document.getElementById("postChecklistSection");
  if (postChecklistHost) postChecklistHost.innerHTML = postChecklistHTML;
  
  const postLandingSection = document.getElementById("postLandingSection");
  if (postLandingSection) postLandingSection.innerHTML = postLandingHTML;
  
  const reportExportSection = document.getElementById("reportExportSection");
  if (reportExportSection) reportExportSection.innerHTML = reportHTML;

  const preCheckList = document.getElementById("preCheckList");
  if (preCheckList) renderChecklist(preFlightChecks, "preCheckList");
  
  // const postCheckList = document.getElementById("postCheckList");
  // if (postCheckList) renderChecklist(postFlightChecks, "postCheckList");

  /* ============================================================
     POST-LANDING FIELDS VISIBILITY CONTROL
  ============================================================= */
  const noIssuesCheckbox = document.getElementById("noIssues");
  const postLandingFieldsContainer = document.getElementById("postLandingFieldsContainer");
  
  if (noIssuesCheckbox && postLandingFieldsContainer) {
    // Function to update visibility based on checkbox state
    const updatePostLandingFieldsVisibility = () => {
      postLandingFieldsContainer.style.display = noIssuesCheckbox.checked ? "none" : "block";
    };
    
    // Set initial visibility
    updatePostLandingFieldsVisibility();
    
    // Listen for checkbox changes
    noIssuesCheckbox.addEventListener("change", updatePostLandingFieldsVisibility);
  }



  await setupReportExport();
  setupExportForm1();
  setupExportForm1CSV();
  setupFilterPilot();
  setupPersonalRecordExport();
  setupPersonalRecordCSVExport();

  // Prepare grouped drone dropdown on Template1 (機体)
  const mainDroneHidden = document.getElementById("droneSelect");
  if (mainDroneHidden && String(mainDroneHidden.type || "").toLowerCase() === "hidden") {
    const wrapper = mainDroneHidden.closest(".form-field");
    const dropdown = wrapper?.querySelector(".dropdown");
    if (dropdown) {
      ensureDroneDropdownScaffold(dropdown, { allowAdd: true, allowDelete: true });
      // Seed default drones into the pool (so symbols are selectable even before user options load)
      droneRegistryGroups.forEach((g) => {
        (g.symbols || []).forEach((sym) => {
          upsertDroneValueIntoDropdown(dropdown, formatDroneValue(g.name, sym), null, { allowDelete: true });
        });
      });
      renderDroneNamesView(dropdown);

      // Keep UI in sync if there's an existing value
      const selected = wrapper?.querySelector(".selected");
      if (selected) {
        selected.innerText = mainDroneHidden.value
          ? getDroneDisplayText(mainDroneHidden.value)
          : "選択してください";
      }
    }
  }

  // Initialize report drone selects
  initializeReportDroneSelects();

  // load user-specific dropdown options (pilot/drone/purpose)
  await loadUserOptions();
  setupRegistrationPilotSection(API_URL);
  setupRegistrationDroneSection();

  /* ============================================================
     RECORD POST-LANDING
  ============================================================= */

  const recordBtn = document.getElementById("recordPostLandingBtn");
  if (recordBtn) {
    recordBtn.addEventListener("click", async () => {
      // Validate checklist - check if all items have been checked
      const { validateChecklist } = await import("./features/checklist/checklist.js");
      const isValid = await validateChecklist();
      if (!isValid) {
        return;
      }

        const noIssues = document.getElementById("noIssues")?.checked;
      const commentVal = document.getElementById("landingComment")?.value?.trim();
      const comment = commentVal && commentVal.length ? commentVal : "";
      const flightSquawkVal = document.getElementById("flightSquawk")?.value?.trim();
      const flightSquawk = flightSquawkVal && flightSquawkVal.length ? flightSquawkVal : "";
      const actionDate = document.getElementById("actionDate")?.value || "";
      const correctiveActionVal = document.getElementById("correctiveAction")?.value?.trim();
      const correctiveAction = correctiveActionVal && correctiveActionVal.length ? correctiveActionVal : "";

      const preChecks = (() => {
        const items = [];
        document.querySelectorAll("#preCheckList .check-item:not(.check-item-header)").forEach(row => {
          const item = row.dataset.checkItem;
          const status = row.dataset.status;
          if (item && status) {
            items.push({ item, status });
          }
        });
        return items;
      })();

      // const postChecks = [...document.querySelectorAll("#postCheckList input")].map(cb => ({
      //   item: cb.value,
      //   checked: cb.checked
      // }));
      const postChecks = [];

      // Collect remarks for each checklist item
      const checklistRemarks = [];
      document.querySelectorAll("#preCheckList .check-item").forEach(row => {
        const item = row.dataset.checkItem;
        const remarksText = row.dataset.remarks || "";
        if (item && remarksText) {
          checklistRemarks.push({ item, remarks: remarksText });
        }
      });

      const pilotHidden = document.getElementById("pilotSelect");
      const droneHidden = document.getElementById("droneSelect");
      const data = {
        pilotId: pilotHidden?.dataset?.optionId || "",
        pilot: pilotHidden?.value || "",
        droneId: droneHidden?.dataset?.optionId || undefined,
        drone: droneHidden?.value || "",
        purpose: document.getElementById("purposeSelect").value,
        location: document.getElementById("flightLocation").value,
        takeoffTime: new Date().toISOString(),
        landTime: new Date().toISOString(),
        duration: 5,
        preFlightChecks: preChecks,
        // postFlightChecks: postChecks,
        checklistRemarks: checklistRemarks,
        checklistNotes: document.getElementById("checklistNotes")?.value?.trim() || "",
        postLanding: { 
          noIssues, 
          comment,
          flightSquawk,
          actionDate,
          correctiveAction
        }
      };

      try {
        const payload = JSON.parse(JSON.stringify(data));
        
        // Sanitize checklistRemarks: filter out empty remarks, ensure array format
        if (payload.checklistRemarks) {
          payload.checklistRemarks = Array.isArray(payload.checklistRemarks)
            ? payload.checklistRemarks.filter(r => r && r.item && r.remarks && String(r.remarks).trim())
            : [];
        } else {
          payload.checklistRemarks = [];
        }
        
        // Sanitize checklistNotes: convert empty to empty string
        if (payload.checklistNotes !== undefined && payload.checklistNotes !== null) {
          payload.checklistNotes = String(payload.checklistNotes).trim();
        } else {
          payload.checklistNotes = "";
        }
        
        if (payload.postLanding) {
          const pl = payload.postLanding;
          pl.actionDate = pl.actionDate && String(pl.actionDate).trim() ? pl.actionDate : null;
          pl.flightSquawk = pl.flightSquawk && String(pl.flightSquawk).trim() ? pl.flightSquawk : null;
          pl.correctiveAction = pl.correctiveAction && String(pl.correctiveAction).trim() ? pl.correctiveAction : null;
          pl.comment = pl.comment && String(pl.comment).trim() ? pl.comment : null;

          // If user marked 'noIssues' and left comment empty, set explicit default so PDF shows '特になし'
          if (pl.noIssues === true && !pl.comment) {
            pl.comment = "特になし";
          }
        }

        const response = await fetch(`${API_URL}/api/flights`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });

        if (!response.ok) throw new Error(`Server Error: ${response.status}`);

        const result = await response.json();
        showToast("着陸後点検を記録しました。", "success");
        console.log(result);

      } catch (err) {
        console.error("❌ Error saving post landing:", err);
        showToast("データ保存中にエラーが発生しました。", "error");
      }
    });
  }

  /* ============================================================
     FLIGHT SUMMARY TOGGLE  (🔥 FIX DOUBLE RENDER)
  ============================================================= */

  const toggleBtn = document.getElementById("toggleSummaryBtn");
  const summarySection = document.getElementById("summarySection");

  if (toggleBtn && !summaryToggleInitialized) {
    summaryToggleInitialized = true;

    toggleBtn.addEventListener("click", () => {
      const isVisible = summarySection.style.display === "block";

      summarySection.style.display = isVisible ? "none" : "block";
      toggleBtn.textContent = isVisible
        ? "集計データを表示する"
        : "集計データを隠す";

      if (!isVisible) renderSummaries();
    });
  }

  /* ============================================================
     DAILY FLIGHT DATA DISPLAY
  ============================================================= */

  let dailyDataToggleInitialized = false;
  const dailyDataToggleBtn = document.getElementById("toggleDailyDataBtn");
  const dailyDataSection = document.getElementById("dailyDataSection");

  if (dailyDataToggleBtn && !dailyDataToggleInitialized) {
    dailyDataToggleInitialized = true;

    // Function to get today's date in YYYY-MM-DD format
    function getTodayDate() {
      const today = new Date();
      const year = today.getFullYear();
      const month = String(today.getMonth() + 1).padStart(2, "0");
      const day = String(today.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    }

    // Function to extract date from ISO string (e.g., "2025-12-25T10:03:00+07:00" -> "2025-12-25")
    function extractDateFromISO(isoString) {
      if (!isoString) return "";
      const match = isoString.match(/^(\d{4}-\d{2}-\d{2})/);
      return match ? match[1] : "";
    }

    // Function to format time from ISO string (handles multiple formats)
    function formatTimeFromISO(isoString) {
      if (!isoString) return "-";
      
      // Try to parse as Date first
      try {
        const date = new Date(isoString);
        if (Number.isFinite(date.getTime())) {
          // Format as HH:MM
          const hours = String(date.getHours()).padStart(2, "0");
          const minutes = String(date.getMinutes()).padStart(2, "0");
          return `${hours}:${minutes}`;
        }
      } catch (e) {
        // Ignore date parsing errors
      }
      
      // Fallback: try regex pattern matching
      // Match formats like: "2025-12-25T10:03:00" or "2025-12-25T10:03:00+07:00"
      const match = isoString.match(/T(\d{2}):(\d{2})/);
      if (match) {
        return `${match[1]}:${match[2]}`;
      }
      
      // If already in HH:MM format, return as is
      if (/^\d{2}:\d{2}$/.test(isoString)) {
        return isoString;
      }
      
      return "-";
    }

    // Function to get user ID from token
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

    // Function to clean flights data - remove flights that don't belong to current user
    function cleanFlightsData() {
      try {
        const token = localStorage.getItem("token");
        const currentUserName = localStorage.getItem("userName");
        const currentUserId = token ? getUserIdFromToken(token) : localStorage.getItem("currentUserId");

        if (!currentUserId && !currentUserName) {
          console.warn("⚠️ No user info available, skipping clean");
          return;
        }

        const flightsJson = localStorage.getItem("flights") || "[]";
        const allFlights = JSON.parse(flightsJson);
        const originalCount = allFlights.length;

        const cleanedFlights = allFlights.filter(flight => {
          const flightUserId = flight.userId || flight.user?.id;
          const flightOwner = flight._owner || "";
          const flightPilot = flight.pilot || "";

          // If we have userId, prioritize userId matching
          if (currentUserId) {
            if (flightUserId) {
              return flightUserId === currentUserId;
            }
            // If flight doesn't have userId, check owner/pilot
            if (currentUserName) {
              return flightOwner === currentUserName || flightPilot === currentUserName;
            }
            return false;
          }

          // If no userId, use userName matching
          if (currentUserName) {
            return flightOwner === currentUserName || flightPilot === currentUserName;
          }

          return false;
        });

        if (cleanedFlights.length !== originalCount) {
          localStorage.setItem("flights", JSON.stringify(cleanedFlights));
          console.log(`🧹 Cleaned flights: ${originalCount} → ${cleanedFlights.length} (removed ${originalCount - cleanedFlights.length} flights from other users)`);
        }
      } catch (e) {
        console.warn("Could not clean flights data:", e);
      }
    }

    // Function to load and display daily flight data (similar to listFlights in profile.js)
    async function renderDailyData() {
      const tbody = document.getElementById("dailyDataTableBody");
      if (!tbody) return;

      try {
        const token = localStorage.getItem("token");
        if (!token) {
          tbody.innerHTML = `
            <tr>
              <td colspan="8" style="padding:20px; color:red; text-align:center;">ログインが必要です</td>
            </tr>
          `;
          return;
        }

        const currentUserName = localStorage.getItem("userName");
        const currentUserId = getUserIdFromToken(token);

        console.log("🔍 Current user:", { currentUserName, currentUserId });

        // Get today's date
        const today = getTodayDate();
        const startDate = `${today}T00:00:00`;
        const endDate = `${today}T23:59:59`;

        // Load from server API (like listFlights does)
        let url = `${API_URL}/api/flights?start=${startDate}&end=${endDate}`;
        if (currentUserName) {
          // Add pilot filter to ensure only current user's data
          url = `${API_URL}/api/flights?pilot=${encodeURIComponent(currentUserName)}&start=${startDate}&end=${endDate}`;
        }

        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` }
        });

        if (!res.ok) {
          throw new Error("データ取得エラー");
        }

        const j = await res.json();
        let allFlights = Array.isArray(j) ? j : j.flights || [];

        console.log("📡 Loaded from server:", allFlights.length, "flights");

        // Filter client-side để đảm bảo chỉ hiển thị data của user hiện tại (like profile.js)
        if (currentUserId) {
          // Filter theo userId nếu có
          allFlights = allFlights.filter(f => f.userId === currentUserId || f.user?.id === currentUserId);
        } else if (currentUserName) {
          // Fallback: filter theo userName
          allFlights = allFlights.filter(f => f.pilot === currentUserName);
        }

        console.log("✅ After client-side filter:", allFlights.length, "flights");

        // Filter by today's date
        const todayFlights = allFlights.filter(flight => {
          // Filter by date first
          if (!flight.takeoffTime) return false;
          const flightDate = extractDateFromISO(flight.takeoffTime);
          return flightDate === today;
        });

        console.log("✅ Filtered flights for today:", todayFlights.length);

        // Clear existing rows
        tbody.innerHTML = "";

        if (todayFlights.length === 0) {
          tbody.innerHTML = `
            <tr>
              <td colspan="8" style="padding:20px; color:#999; text-align:center;">本日のデータがありません</td>
            </tr>
          `;
          return;
        }

        // Sort by takeoff time (earliest first)
        todayFlights.sort((a, b) => {
          const timeA = a.takeoffTime || "";
          const timeB = b.takeoffTime || "";
          return timeA.localeCompare(timeB);
        });

        // Render each flight as a table row
        todayFlights.forEach(flight => {
          const tr = document.createElement("tr");
          tr.style.borderBottom = "1px solid #ddd";
          
          const pilot = getPilotDisplayName(flight) || "-";
          const drone = flight.Drone?.droneName || flight.drone || "-";
          const purpose = flight.purpose || "-";
          const location = flight.location || "-";
          
          // Format times - handle both ISO strings and Date objects
          let takeoffTime = "-";
          let landTime = "-";
          if (flight.takeoffTime) {
            takeoffTime = formatTimeFromISO(flight.takeoffTime);
          }
          if (flight.landTime) {
            landTime = formatTimeFromISO(flight.landTime);
          }
          
          // Format duration - handle multiple formats (like profile.js does)
          let duration = "-";
          
          // Helper function to normalize duration (similar to profile.js)
          function normalizeDurationToHMS(value) {
            if (value == null) return "";
            const str = String(value).trim();
            if (!str) return "";

            // If already in HH:MM format
            if (str.includes(":")) {
              const parts = str.split(":");
              const hour = Number(parts[0] ?? 0);
              const minute = Number(parts[1] ?? 0);
              if (!Number.isFinite(hour) || !Number.isFinite(minute)) return "";
              return `${String(Math.max(0, Math.floor(hour))).padStart(2, "0")}:${String(Math.max(0, Math.floor(minute))).padStart(2, "0")}`;
            }

            // Try as seconds first (new format)
            const seconds = Number(str);
            if (Number.isFinite(seconds) && seconds >= 0) {
              // Convert seconds to HH:MM
              const totalMin = Math.max(0, Math.floor(seconds / 60));
              const h = String(Math.floor(totalMin / 60)).padStart(2, "0");
              const m = String(totalMin % 60).padStart(2, "0");
              return `${h}:${m}`;
            }

            // Legacy: try as minutes
            const minutes = Number(str);
            if (Number.isFinite(minutes) && minutes >= 0) {
              const totalMin = Math.max(0, Math.floor(minutes));
              const h = String(Math.floor(totalMin / 60)).padStart(2, "0");
              const m = String(totalMin % 60).padStart(2, "0");
              return `${h}:${m}`;
            }

            return "";
          }

          // Try durationFormatted first
          if (flight.durationFormatted) {
            duration = normalizeDurationToHMS(flight.durationFormatted) || flight.durationFormatted;
          } 
          // Then try duration field
          else if (flight.duration !== undefined && flight.duration !== null) {
            const normalized = normalizeDurationToHMS(flight.duration);
            duration = normalized || "-";
          }
          
          // Hiển thị "異常なし" nếu noIssues = true, "異常あり" nếu false hoặc không có
          const status = flight.postLanding?.noIssues === true ? "異常なし" : "異常あり";

          tr.innerHTML = `
            <td style="border:1px solid #999; padding:8px; text-align:center;">${pilot}</td>
            <td style="border:1px solid #999; padding:8px; text-align:center;">${drone}</td>
            <td style="border:1px solid #999; padding:8px; text-align:center;">${purpose}</td>
            <td style="border:1px solid #999; padding:8px; text-align:center;">${location}</td>
            <td style="border:1px solid #999; padding:8px; text-align:center;">${takeoffTime}</td>
            <td style="border:1px solid #999; padding:8px; text-align:center;">${landTime}</td>
            <td style="border:1px solid #999; padding:8px; text-align:center;">${duration}</td>
            <td style="border:1px solid #999; padding:8px; text-align:center; max-width:200px; word-wrap:break-word;">${status}</td>
          `;
          
          tbody.appendChild(tr);
        });
      } catch (error) {
        console.error("Error loading daily flight data:", error);
        tbody.innerHTML = `
          <tr>
            <td colspan="8" style="padding:20px; color:red; text-align:center;">サーバー接続エラー</td>
          </tr>
        `;
      }
    }

    // formatDuration is imported from utils.js

    // Toggle button event listener
    dailyDataToggleBtn.addEventListener("click", async () => {
      const isVisible = dailyDataSection.style.display === "block";

      dailyDataSection.style.display = isVisible ? "none" : "block";
      dailyDataToggleBtn.textContent = isVisible
        ? "データを表示する"
        : "データを隠す";

      if (!isVisible) {
        await renderDailyData();
      }
    });

    // Also try to load from server if available
    async function loadDailyDataFromServer() {
      try {
        const token = localStorage.getItem("token");
        if (!token) {
          // Fallback to localStorage only
          return;
        }

        const today = getTodayDate();
        const startDate = `${today}T00:00:00`;
        const endDate = `${today}T23:59:59`;
        
        // Try to fetch from server
        const url = `${API_URL}/api/flights?start=${startDate}&end=${endDate}`;
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` }
        });

        if (res.ok) {
          const data = await res.json();
          const serverFlights = Array.isArray(data) ? data : (data.flights || []);
          
          // Merge with localStorage data
          const localFlightsJson = localStorage.getItem("flights") || "[]";
          const localFlights = JSON.parse(localFlightsJson);
          
          // Combine and deduplicate by flightId
          const allFlightsMap = new Map();
          [...localFlights, ...serverFlights].forEach(flight => {
            if (flight.flightId && !allFlightsMap.has(flight.flightId)) {
              allFlightsMap.set(flight.flightId, flight);
            }
          });
          
          // Update localStorage with merged data
          localStorage.setItem("flights", JSON.stringify(Array.from(allFlightsMap.values())));
        }
      } catch (error) {
        console.warn("Could not load daily data from server, using localStorage only:", error);
      }
    }

    // Load from server when section is opened (optional enhancement)
    // loadDailyDataFromServer();
  }
});




// Toggle dropdown visibility
// window.toggleDropdown = function (el) {
//   el.nextElementSibling.classList.toggle("show");
// };
// Dropdown portal support
let dropdownPortal = null;
let dropdownOriginalParent = null;
let dropdownCurrent = null;
let dropdownTriggerEl = null;
let dropdownDocClickHandler = null;
let dropdownRepositionHandler = null;

function cleanupDropdownGlobalListeners() {
  if (dropdownDocClickHandler) {
    document.removeEventListener('click', dropdownDocClickHandler);
    dropdownDocClickHandler = null;
  }
  if (dropdownRepositionHandler) {
    window.removeEventListener('scroll', dropdownRepositionHandler, true);
    window.removeEventListener('resize', dropdownRepositionHandler);
    dropdownRepositionHandler = null;
  }
}

// ============================================================
// MOBILE: LOCK PAGE SCROLL WHEN DROPDOWN OPEN
// ============================================================
let __scrollLockY = 0;
let __scrollLocked = false;
let __touchLastY = null;

function __isScrollable(el){
  if (!el) return false;
  return el.scrollHeight > el.clientHeight + 1;
}

function __shouldBlockScrollChain(container, deltaY){
  if (!container) return true;
  if (!__isScrollable(container)) return true;

  const top = container.scrollTop;
  const max = container.scrollHeight - container.clientHeight;
  const atTop = top <= 0;
  const atBottom = top >= max - 1;

  // deltaY > 0: finger moves down (trying to scroll up)
  // deltaY < 0: finger moves up (trying to scroll down)
  if (deltaY > 0 && atTop) return true;
  if (deltaY < 0 && atBottom) return true;
  return false;
}

function __preventScroll(e){
  if (!__scrollLocked) return;

  const dropdown = e?.target?.closest?.('.dropdown');
  // If interaction is inside dropdown, allow it *only* when it won't scroll-chain to the page.
  if (dropdown) {
    if (e.type === 'wheel') {
      const dy = Number(e.deltaY) || 0;
      if (__shouldBlockScrollChain(dropdown, dy)) {
        try { e.preventDefault(); } catch {}
      }
      return;
    }

    if (e.type === 'touchmove') {
      const y = e.touches?.[0]?.clientY;
      if (typeof y === 'number') {
        const last = (__touchLastY ?? y);
        const deltaY = y - last;
        __touchLastY = y;

        if (__shouldBlockScrollChain(dropdown, deltaY)) {
          try { e.preventDefault(); } catch {}
        }
      }
      return;
    }
  }

  try {
    e.preventDefault();
  } catch {}
}

function lockPageScrollIfMobile(){
  const isMobile = window.innerWidth <= 600;
  if (!isMobile || __scrollLocked) return;

  __scrollLocked = true;
  __scrollLockY = window.scrollY || window.pageYOffset || 0;

  // Freeze page position
  document.body.style.position = 'fixed';
  document.body.style.top = `-${__scrollLockY}px`;
  document.body.style.left = '0';
  document.body.style.right = '0';
  document.body.style.width = '100%';

  // Block touch/wheel scrolling
  __touchLastY = null;
  document.addEventListener('touchstart', (e) => {
    if (!__scrollLocked) return;
    const y = e.touches?.[0]?.clientY;
    __touchLastY = (typeof y === 'number') ? y : null;
  }, { passive: true });
  document.addEventListener('touchmove', __preventScroll, { passive: false });
  document.addEventListener('wheel', __preventScroll, { passive: false });
}

function unlockPageScroll(){
  if (!__scrollLocked) return;
  __scrollLocked = false;

  document.body.style.position = '';
  document.body.style.top = '';
  document.body.style.left = '';
  document.body.style.right = '';
  document.body.style.width = '';

  document.removeEventListener('touchmove', __preventScroll, { passive: false });
  document.removeEventListener('wheel', __preventScroll, { passive: false });
  __touchLastY = null;

  // Restore scroll position
  window.scrollTo(0, __scrollLockY);
}

// ============================================================
// USER OPTIONS (pilot / drone / purpose) – BE INTEGRATION
// ============================================================

const optionTypeByHiddenId = {
  pilotSelect: "pilot",
  filterPilot: "pilot",
  droneSelect: "drone",
  purposeSelect: "purpose",
};

// Import auth utilities
let getToken, clearTokenAndRedirect, isAuthenticated;
(async () => {
  try {
    const authUtils = await import("./features/shared/authUtils.js");
    getToken = authUtils.getToken;
    clearTokenAndRedirect = () => {
      authUtils.clearAuthData();
      window.location.href = "/login";
    };
    isAuthenticated = authUtils.isAuthenticated;
  } catch (e) {
    console.warn("Failed to load authUtils, using fallback:", e);
    // Fallback functions
    getToken = () => localStorage.getItem("token");
    clearTokenAndRedirect = () => {
      try {
        localStorage.removeItem("token");
        localStorage.removeItem("userName");
        localStorage.removeItem("userEmail");
        localStorage.removeItem("currentUserId");
      } catch (e) {
        console.warn("Could not clear token", e);
      }
      window.location.href = "/login";
    };
    isAuthenticated = () => !!getToken();
  }
})();

function buildOptionNode(value, id) {
  const option = document.createElement("div");
  option.className = "option";
  if (id) option.dataset.optionId = id;
  option.innerHTML = `
    <span class="option-text">${value}</span>
    <button class="delete-btn" type="button" onclick="deleteOption(this, event)">✕</button>
  `;
  option.querySelector(".option-text").onclick = () => {
    window.selectOption(option);
  };
  return option;
}

function buildFilterOptionNode(value, id) {
  const option = document.createElement("div");
  option.className = "option";
  if (id) option.dataset.optionId = String(id);
  option.innerHTML = `<span class="option-text">${value}</span>`;
  option.onclick = () => {
    window.selectOption(option);
  };
  return option;
}

async function loadUserOptions() {
  const token = getToken();
  if (!token) return; // không đăng nhập thì bỏ qua

  // Cache user options để load nhanh hơn
  const CACHE_KEY = "userOptionsCache";
  const CACHE_TIME_KEY = "userOptionsCacheTime";
  const CACHE_DURATION = 5 * 60 * 1000; // 5 phút
  
  // Kiểm tra cache
  const cacheTime = localStorage.getItem(CACHE_TIME_KEY);
  const now = Date.now();
  let cachedData = null;
  
  if (cacheTime && (now - Number(cacheTime)) < CACHE_DURATION) {
    try {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        cachedData = JSON.parse(cached);
        console.log("📦 Using cached user options");
      }
    } catch (e) {
      console.warn("Failed to read cache:", e);
    }
  }

  const selects = [
    { hiddenId: "pilotSelect", selector: "#pilotSelect" },
    { hiddenId: "filterPilot", selector: "#filterPilot" },
    { hiddenId: "droneSelect", selector: "#droneSelect" },
    { hiddenId: "purposeSelect", selector: "#purposeSelect" },
  ];

  // Prepare all select configurations and validate DOM elements
  const selectConfigs = [];
  for (const s of selects) {
    const element = document.getElementById(s.hiddenId);
    if (!element) continue;
    
    const wrapper = element.closest(".form-field");
    if (!wrapper) continue;

    const type = optionTypeByHiddenId[s.hiddenId];
    if (!type) continue;

    // Check if it's a native <select> or custom dropdown
    const isNativeSelect = element.tagName === "SELECT";
    const dropdown = isNativeSelect ? null : wrapper?.querySelector(".dropdown");
    
    if (!isNativeSelect && !dropdown) continue;

    // For custom dropdowns, check additional requirements
    if (!isNativeSelect) {
      // Drone is a grouped dropdown (name -> symbol) and uses a dedicated pool.
      if (s.hiddenId === "droneSelect") {
        ensureDroneDropdownScaffold(dropdown, { allowAdd: true, allowDelete: true });
      }

      const addInline = dropdown?.querySelector(".add-inline");
      // For pilot/purpose we require add-inline to insert before; for drone grouped, we don't.
      // Exception: filterPilot can work without add-inline (read-only filter, similar to pilotSelect but no add-inline)
      if (s.hiddenId !== "droneSelect" && !addInline && s.hiddenId !== "filterPilot") continue;

      selectConfigs.push({
        hiddenId: s.hiddenId,
        type,
        isNativeSelect: false,
        element,
        wrapper,
        dropdown,
        addInline,
      });
    } else {
      // Native <select> element
      selectConfigs.push({
        hiddenId: s.hiddenId,
        type,
        isNativeSelect: true,
        element,
        wrapper,
        select: element,
      });
    }
  }

  const normalizePilotOption = (item) => {
    const name = item?.fullName || item?.name || item?.pilotName || item?.value || "";
    if (!name) return null;
    return {
      id: item?.id || item?._id || item?.pilotId || null,
      value: name,
    };
  };

  // Make all API calls in parallel instead of sequentially
  const fetchPromises = selectConfigs.map(async (config) => {
    try {
      // Nếu có cache và chưa hết hạn, sử dụng cache trước, sau đó sync với server
      const cachedOptions = cachedData?.[config.type];
      if (cachedOptions && Array.isArray(cachedOptions) && cachedOptions.length > 0) {
        // Return cache ngay để render nhanh, nhưng vẫn fetch từ server để sync
        // (Server fetch sẽ chạy song song và update sau)
      }

      const url = config.type === "pilot"
        ? `${API_URL}/api/pilots`
        : config.type === "drone"
          ? `${API_URL}/api/drones`
          : `${API_URL}/api/user-options?type=${config.type}`;

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        clearTokenAndRedirect();
        return { config, error: "unauthorized" };
      }
      if (!res.ok) throw new Error("load options failed");
      const data = await res.json();
      if (config.type === "pilot") {
        const normalized = (Array.isArray(data) ? data : [])
          .map(normalizePilotOption)
          .filter(Boolean);
        return { config, data: normalized };
      }
      if (config.type === "drone") {
        const drones = Array.isArray(data) ? data : (data.data || data.drones || []);
        const normalized = drones
          .map((d) => {
            const id = d?.id || d?._id;
            const name = d?.droneName || "";
            const reg = d?.registrationCode || "";
            const value = name && reg ? formatDroneValue(name, reg) : name || reg || "";
            return value ? { id, value } : null;
          })
          .filter(Boolean);
        return { config, data: normalized };
      }
      return { config, data };
    } catch (err) {
      console.error(`Load options error for ${config.hiddenId}:`, err);
      // Nếu có cache, sử dụng cache thay vì báo lỗi
      const cachedOptions = cachedData?.[config.type];
      if (cachedOptions && Array.isArray(cachedOptions)) {
        console.log(`📦 Using cached options for ${config.type} due to error`);
        return { config, data: cachedOptions, fromCache: true };
      }
      return { config, error: err.message };
    }
  });

  // Wait for all API calls to complete
  const results = await Promise.all(fetchPromises);

  // Lưu cache sau khi load xong từ server
  const newCacheData = {};
  for (const { config, data } of results) {
    if (data && Array.isArray(data) && data.length > 0) {
      newCacheData[config.type] = data;
    }
  }
  if (Object.keys(newCacheData).length > 0) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(newCacheData));
      localStorage.setItem(CACHE_TIME_KEY, Date.now().toString());
    } catch (e) {
      console.warn("Failed to save cache:", e);
    }
  }

  // Process all results (DOM updates are fast, so sequential is fine here)
  for (const { config, data, error } of results) {
    if (error) continue;
    if (!data) continue;

    if (config.isNativeSelect) {
      // Handle native <select> elements - batch insert for performance
      const select = config.select;
      const currentValue = select.value;
      
      // Cache existing option values (skip placeholder)
      const existingValues = new Set(
        [...select.options].map((opt) => opt.value).filter((v) => v !== "")
      );
      
      // Build all new options in a document fragment (batch operation)
      const fragment = document.createDocumentFragment();
      const newOptions = [];
      
      (Array.isArray(data) ? data : []).forEach((opt) => {
        if (!opt?.value) return;
        if (existingValues.has(opt.value)) return;
        
        const option = document.createElement("option");
        option.value = opt.value;
        option.textContent = opt.value;
        if (opt.id) option.dataset.optionId = String(opt.id);
        
        newOptions.push(option);
        fragment.appendChild(option);
      });
      
      // Insert all options at once (single DOM operation)
      if (newOptions.length > 0) {
        // Insert before the last option (usually placeholder) or append
        const placeholderOpt = select.querySelector('option[value=""]');
        if (placeholderOpt) {
          select.insertBefore(fragment, placeholderOpt.nextSibling);
        } else {
          select.appendChild(fragment);
        }
      }
      
      // Restore selected value if it still exists
      if (currentValue && [...select.options].some((opt) => opt.value === currentValue)) {
        select.value = currentValue;
      }
      } else {
        // Handle custom dropdowns
        const returnedIds = new Set(
          (Array.isArray(data) ? data : [])
            .map((opt) => (opt?.id != null ? String(opt.id) : ""))
            .filter(Boolean)
        );

        if (config.hiddenId === "droneSelect") {
          // Drone select uses specialized handling
          const pool = config.dropdown.querySelector(":scope > .drone-symbol-pool");
          if (pool) {
            // Batch remove stale options
            const staleNodes = [];
            pool.querySelectorAll(".drone-symbol-option").forEach((node) => {
              const id = node?.dataset?.optionId;
              if (id && !returnedIds.has(String(id))) {
                staleNodes.push(node);
              }
            });
            staleNodes.forEach((node) => node.remove());
          }
          
          // Add/update drone options
          (Array.isArray(data) ? data : []).forEach((opt) => {
            if (!opt?.value) return;
            upsertDroneValueIntoDropdown(config.dropdown, opt.value, opt.id, { allowDelete: true });
          });
        } else {
          // For pilot/purpose/filterPilot: cache all existing options once
          const allOptions = [...config.dropdown.querySelectorAll(".option")];
          const existingTexts = new Set(
            allOptions.map((opt) => opt.querySelector(".option-text")?.innerText).filter(Boolean)
          );
          
          // Batch remove stale user-added options (sync deletions across tabs/pages)
          const staleNodes = [];
          allOptions.forEach((node) => {
            const id = node?.dataset?.optionId;
            if (id && !returnedIds.has(String(id))) {
              staleNodes.push(node);
            }
          });
          staleNodes.forEach((node) => node.remove());
          
          // Build all new nodes in a document fragment (batch operation)
          const fragment = document.createDocumentFragment();
          const newNodes = [];
          
          (Array.isArray(data) ? data : []).forEach((opt) => {
            if (!opt?.value) return;
            if (existingTexts.has(opt.value)) return;
            
            // For filterPilot, use simpler option node without delete button
            const node = (config.hiddenId === "filterPilot" && !config.addInline) 
              ? buildFilterOptionNode(opt.value, opt.id)
              : buildOptionNode(opt.value, opt.id);
            
            newNodes.push(node);
            fragment.appendChild(node);
          });
          
          // Insert all nodes at once (single DOM operation)
          if (newNodes.length > 0) {
            if (config.hiddenId === "filterPilot" && !config.addInline) {
              config.dropdown.appendChild(fragment);
            } else {
              config.dropdown.insertBefore(fragment, config.addInline);
            }
          }
        }

      if (config.hiddenId === "droneSelect") {
        // Ensure names view is in sync after updates.
        renderDroneNamesView(config.dropdown);
      }
    }
  }
}

// ============================================================
// DRONE GROUPED DROPDOWN (name -> symbol)
// ============================================================

function ensureDroneDropdownScaffold(dropdown, { allowAdd = false, allowDelete = false } = {}) {
  if (!dropdown) return;
  if (dropdown.dataset.droneGrouped === "1") {
    if (allowAdd) {
      const addInline = dropdown.querySelector(":scope > .add-inline");
      if (addInline) addInline.classList.add("drone-add-inline");
    }
    return;
  }

  dropdown.dataset.droneGrouped = "1";
  dropdown.dataset.droneMode = "names";
  dropdown.dataset.droneActiveName = "";
  dropdown.dataset.droneAllowDelete = allowDelete ? "1" : "0";

  // Preserve existing add-inline (if any)
  const existingAdd = dropdown.querySelector(":scope > .add-inline");

  // Create hidden pool for all symbol values
  const pool = document.createElement("div");
  pool.className = "drone-symbol-pool";
  pool.style.display = "none";

  // Clear dropdown and rebuild scaffold
  dropdown.innerHTML = "";
  dropdown.appendChild(pool);

  const names = document.createElement("div");
  names.className = "drone-names";

  const symbols = document.createElement("div");
  symbols.className = "drone-symbols";
  symbols.style.display = "none";
  symbols.innerHTML = `
    <div class="drone-subheader">
      <button type="button" class="drone-back">&lt;</button>
      <div class="drone-title"></div>
    </div>
    <div class="drone-symbol-list"></div>
  `;

  dropdown.appendChild(names);
  dropdown.appendChild(symbols);

  if (allowAdd) {
    let addInline = existingAdd;
    if (!addInline) {
      addInline = document.createElement("div");
      addInline.className = "add-inline";
      addInline.innerHTML = `
        <input type="text" class="drone-add-name" placeholder="機体名を入力">
        <input type="text" class="drone-add-symbol" placeholder="機体記号を入力">
        <button type="button">追加</button>
      `;
    } else {
      const inputs = addInline.querySelectorAll("input");
      if (inputs.length === 1) {
        inputs[0].placeholder = "機体名を入力";
        inputs[0].classList.add("drone-add-name");
        const sym = document.createElement("input");
        sym.type = "text";
        sym.className = "drone-add-symbol";
        sym.placeholder = "機体記号を入力";
        addInline.insertBefore(sym, addInline.querySelector("button"));
      } else if (inputs.length >= 2) {
        inputs[0].classList.add("drone-add-name");
        inputs[1].classList.add("drone-add-symbol");
      }
      /* When inputs.length === 0 (e.g. add-inline-link with only button), skip input setup */
    }

    addInline.classList.add("drone-add-inline");

    const addBtn = addInline.querySelector("button");
    if (addBtn) {
      const existingOnclick = addBtn.getAttribute("onclick") || "";
      if (!existingOnclick.includes("location.href") && !existingOnclick.includes("registration")) {
        addBtn.onclick = (e) => window.addInlineOption(addBtn, e);
      }
    }
    dropdown.appendChild(addInline);
  }

  dropdown.addEventListener("click", (e) => {
    const back = e.target.closest(".drone-back");
    if (back) {
      e.preventDefault();
      e.stopPropagation();
      setDroneDropdownMode(dropdown, "names");
      return;
    }

    const nameOpt = e.target.closest(".drone-name-option");
    if (nameOpt) {
      e.preventDefault();
      e.stopPropagation();
      const name = nameOpt.dataset.droneName || "";
      if (!name) return;
      dropdown.dataset.droneActiveName = name;
      setDroneDropdownMode(dropdown, "symbols");
      renderDroneSymbolsView(dropdown);
      return;
    }

    const symbolOpt = e.target.closest(".drone-symbol-option");
    if (symbolOpt) {
      if (e.target.closest(".delete-btn")) return;
      window.selectOption(symbolOpt);
    }
  });
}

function setDroneDropdownMode(dropdown, mode) {
  dropdown.dataset.droneMode = mode;
  const names = dropdown.querySelector(":scope > .drone-names");
  const symbols = dropdown.querySelector(":scope > .drone-symbols");
  const addInline = dropdown.querySelector(":scope > .add-inline.drone-add-inline");
  if (!names || !symbols) return;
  if (mode === "symbols") {
    names.style.display = "none";
    symbols.style.display = "block";
    if (addInline) addInline.style.display = "none";
  } else {
    names.style.display = "block";
    symbols.style.display = "none";
    if (addInline) addInline.style.display = "";
  }
}

function buildDroneNameNode(name) {
  const option = document.createElement("div");
  option.className = "option drone-name-option";
  option.dataset.droneName = name;
  option.innerHTML = `
    <span class="option-text">${name}</span>
    <span class="drone-chevron">›</span>
  `;
  return option;
}

function getDroneDisplayText(value = "") {
  const parsed = parseDroneValue(value);
  const symbol = normalizeDronePart(parsed?.symbol);
  return symbol || value;
}

function buildDroneSymbolNode(value, optionId, { allowDelete } = {}) {
  const node = document.createElement("div");
  node.className = "option drone-symbol-option";
  if (optionId) node.dataset.optionId = String(optionId);
  node.dataset.droneValue = String(value);

  const deleteBtn = allowDelete
    ? `<button class="delete-btn" type="button" onclick="deleteOption(this, event)">✕</button>`
    : "";

  const display = getDroneDisplayText(value);

  node.innerHTML = `
    <span class="option-text">${display}</span>
    ${deleteBtn}
  `;
  return node;
}

function renderDroneNamesView(dropdown) {
  const pool = dropdown.querySelector(":scope > .drone-symbol-pool");
  const host = dropdown.querySelector(":scope > .drone-names");
  if (!host) return;
  host.innerHTML = "";

  const names = new Set();
  const values = pool
    ? [...pool.querySelectorAll(".drone-symbol-option")]
        .map((opt) => opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText || "")
        .filter(Boolean)
    : [];

  if (!values.length) {
    droneRegistryGroups.forEach((g) => names.add(normalizeDronePart(g.name)));
  } else {
    values.forEach((v) => {
      const parsed = parseDroneValue(v);
      if (parsed?.name) names.add(normalizeDronePart(parsed.name));
    });
  }

  [...names]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "ja"))
    .forEach((name) => host.appendChild(buildDroneNameNode(name)));
}

function renderDroneSymbolsView(dropdown) {
  const activeName = normalizeDronePart(dropdown.dataset.droneActiveName || "");
  const title = dropdown.querySelector(".drone-title");
  if (title) title.innerText = activeName;
  const list = dropdown.querySelector(".drone-symbol-list");
  if (!list) return;
  list.innerHTML = "";

  const allowDelete = dropdown.dataset.droneAllowDelete === "1";
  const pool = dropdown.querySelector(":scope > .drone-symbol-pool");

  const fromPool = pool
    ? [...pool.querySelectorAll(".drone-symbol-option")]
        .map((opt) => {
          const full = opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText || "";
          const { name } = parseDroneValue(full);
          return { text: full, optionId: opt.dataset.optionId || null, name: normalizeDronePart(name) };
        })
        .filter((x) => x.name === activeName)
    : [];

  const items = fromPool.length
    ? fromPool
    : (droneRegistryGroups
        .find((g) => normalizeDronePart(g.name) === activeName)
        ?.symbols || [])
        .map((sym) => ({ text: formatDroneValue(activeName, sym), optionId: null }));

  items
    .sort((a, b) => String(a.text).localeCompare(String(b.text), "ja"))
    .forEach((it) => list.appendChild(buildDroneSymbolNode(it.text, it.optionId, { allowDelete })));
}

function upsertDroneValueIntoDropdown(dropdown, value, optionId, { allowDelete } = {}) {
  if (!dropdown) return;
  if (dropdown.dataset.droneGrouped !== "1") {
    const allowAdd = Boolean(dropdown.querySelector(":scope > .add-inline"));
    ensureDroneDropdownScaffold(dropdown, { allowAdd, allowDelete });
  }

  const pool = dropdown.querySelector(":scope > .drone-symbol-pool");
  if (!pool) return;

  const exists = [...pool.querySelectorAll(".drone-symbol-option")].some(
    (opt) => (opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText) === value
  );
  if (exists) return;

  pool.appendChild(buildDroneSymbolNode(value, optionId, { allowDelete }));
}

// Live sync for option changes (same tab + cross-tab)
window.addEventListener("user-options-changed", () => {
  loadUserOptions();
});
window.addEventListener("user-drones-changed", () => {
  loadUserOptions();
  initializeReportDroneSelects();
});
window.addEventListener("storage", (e) => {
  if (e.key === "user-options-changed") {
    loadUserOptions();
  }
});

function ensurePortal(){
  if (!dropdownPortal){
    dropdownPortal = document.createElement('div');
    dropdownPortal.id = 'dropdown-portal';
    dropdownPortal.style.position = 'fixed';
    dropdownPortal.style.top = '0';
    dropdownPortal.style.left = '0';
    dropdownPortal.style.pointerEvents = 'none';
    dropdownPortal.style.zIndex = '2147483647';
    document.body.appendChild(dropdownPortal);
  }
}

function positionDropdown(){
  if (!dropdownCurrent || !dropdownTriggerEl) return;
  const rect = dropdownTriggerEl.getBoundingClientRect();
  const isMobile = window.innerWidth <= 600;
  
  // Use 'absolute' on mobile to avoid keyboard issues
  if (isMobile) {
    dropdownCurrent.style.position = 'absolute';
    // NOTE: dropdown is rendered inside a fixed portal, so top/left should be viewport-based
    dropdownCurrent.style.top = `${Math.round(rect.bottom + 8)}px`;
    dropdownCurrent.style.left = `${Math.round(rect.left)}px`;
  } else {
    dropdownCurrent.style.position = 'fixed';
    dropdownCurrent.style.top = `${Math.round(rect.bottom + 8)}px`;
    dropdownCurrent.style.left = `${Math.round(rect.left)}px`;
  }
  
  dropdownCurrent.style.width = `${Math.round(rect.width)}px`;
  dropdownCurrent.style.pointerEvents = 'auto';
}

function closeAllDropdowns(exceptField){
  cleanupDropdownGlobalListeners();
  document.querySelectorAll('.form-field.open').forEach(f => {
    if (f !== exceptField){
      f.classList.remove('open');
      const dd = f.querySelector('.dropdown');
      if (dd){
        dd.classList.remove('show');
      }
    }
  });
  // restore portalized dropdown if any
  if (dropdownCurrent){
    dropdownCurrent.classList.remove('show');
    dropdownCurrent.style.position = '';
    dropdownCurrent.style.top = '';
    dropdownCurrent.style.left = '';
    dropdownCurrent.style.width = '';
    dropdownCurrent.style.pointerEvents = '';
    dropdownCurrent.style.maxHeight = '';
    if (dropdownOriginalParent){
      dropdownOriginalParent.appendChild(dropdownCurrent);
    }
    dropdownOriginalParent = null;
    dropdownCurrent = null;
    dropdownTriggerEl = null;
  }

  // Always unlock after closing dropdowns
  unlockPageScroll();
}

window.toggleDropdown = function (el) {
  ensurePortal();

  const field = el?.closest?.('.form-field');
  if (!field) return;

  const customSelect = el.closest('.custom-select');
  const siblingDropdown = el.nextElementSibling;
  if (!field.id) field.id = 'field-' + Date.now();
  const currentFieldId = field.id;

  const dropdown =
    (siblingDropdown && siblingDropdown.classList?.contains('dropdown') ? siblingDropdown : null) ||
    customSelect?.querySelector('.dropdown') ||
    field.querySelector('.custom-select .dropdown') ||
    (dropdownCurrent?.dataset?.fieldId === currentFieldId ? dropdownCurrent : null);
  if (!dropdown) {
    console.warn('toggleDropdown: dropdown element not found for trigger', el);
    closeAllDropdowns(null);
    return;
  }

  const isOpen = field.classList.contains('open');

  if (isOpen) {
    closeAllDropdowns(null);
    return;
  }

  closeAllDropdowns(null);
  field.classList.add('open');
  dropdown.classList.add('show');

  // On mobile, prevent background scroll while dropdown is open
  lockPageScrollIfMobile();

  dropdownOriginalParent = dropdown.parentElement;
  dropdownTriggerEl = el;
  dropdownCurrent = dropdown;

  // Drone dropdown: always start from the model-name list.
  if (dropdown?.dataset?.droneGrouped === "1") {
    try {
      setDroneDropdownMode(dropdown, "names");
      renderDroneNamesView(dropdown);
    } catch (e) {
      console.warn("Failed to reset drone dropdown", e);
    }
  }
  
  dropdown.dataset.fieldId = field.id;
  
  dropdownPortal.appendChild(dropdownCurrent);
  positionDropdown();

  const reposition = () => positionDropdown();
  dropdownRepositionHandler = reposition;
  window.addEventListener('scroll', reposition, { capture: true, passive: true });
  window.addEventListener('resize', reposition, { passive: true });

  const onDocClick = (e) => {
    if (
      !e.target.closest('.custom-select') &&
      !e.target.closest('.dropdown')
    ) {
      closeAllDropdowns(null);
    }
  };

  dropdownDocClickHandler = onDocClick;
  document.addEventListener('click', onDocClick);
};


window.selectOption = function (el, event) {
  // Prevent selection if click was on delete button
  if (event) {
    const clickedDeleteBtn = event.target.closest?.(".delete-btn") || event.target.classList?.contains("delete-btn");
    if (clickedDeleteBtn) {
      return;
    }
  }
  
  // Also check if el is being deleted (safety check)
  if (el === optionToDelete) {
    return;
  }
  
  // Additional safety: if option contains a delete button that was just clicked, don't select
  // This handles cases where event might not be passed but we can still detect delete button clicks
  if (!event && el.querySelector(".delete-btn")) {
    // Check if there's a recent delete action by checking if optionToDelete is set
    // This is a fallback for cases where event is not passed
    if (optionToDelete && el.contains(optionToDelete)) {
      return;
    }
  }
  
  const dropdown = el.closest(".dropdown");
  const fieldId = dropdown?.dataset?.fieldId;
  const wrapper = fieldId ? document.getElementById(fieldId) : el.closest(".form-field");
  
  if (!wrapper) {
    console.error("Cannot find form-field");
    return;
  }
  
  const hiddenInput = wrapper.querySelector("input[type='hidden']");
  const selected = wrapper.querySelector(".selected");

  const rawText = el.querySelector(".option-text")?.innerText || "";
  const fullValue = el.dataset.droneValue || rawText;
  const isDroneGrouped = dropdown?.dataset?.droneGrouped === "1";

  selected.innerText = isDroneGrouped ? getDroneDisplayText(fullValue) : rawText;
  hiddenInput.value = fullValue;
  hiddenInput.dataset.optionId = el.dataset.optionId || "";

  closeAllDropdowns(null);
};

window.addInlineOption = async function (btn, e) {
  if (e && e.preventDefault) {
    e.preventDefault();
    e.stopPropagation();
  }

  const dropdown = btn.closest(".dropdown");
  const fieldId = dropdown?.dataset?.fieldId;
  const wrapper = fieldId ? document.getElementById(fieldId) : btn.closest(".form-field");
  
  if (!wrapper) {
    console.error("Cannot find form-field");
    return;
  }

  // xác định type theo hidden id
  const hidden = wrapper.querySelector("input[type='hidden']");
  const type = optionTypeByHiddenId[hidden?.id];
  const token = getToken();

  // Drone (機体) requires 2 fields: name + symbol
  if (hidden?.id === "droneSelect") {
    const addInline = btn.closest(".add-inline");
    const inputs = addInline ? [...addInline.querySelectorAll("input")] : [];
    const name = normalizeDronePart(inputs?.[0]?.value);
    const symbol = normalizeDronePart(inputs?.[1]?.value);
    if (!name || !symbol) return;

    const value = formatDroneValue(name, symbol);
    const pool = dropdown.querySelector(":scope > .drone-symbol-pool");
    const exists = pool
      ? [...pool.querySelectorAll(".drone-symbol-option")].some(
          (opt) => (opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText) === value
        )
      : [...dropdown.querySelectorAll(".option-text")].some((el) => el.innerText === value);
    if (exists) {
      showAlert("既に存在します", "注意", "warning");
      return;
    }

    let optionId = null;
    if (token && type) {
      try {
        const res = await fetch(`${API_URL}/api/user-options`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ type, value }),
        });
        if (!res.ok) throw new Error("create option failed");
        const created = await res.json();
        optionId = created.id;
      } catch (err) {
        console.error("Create option failed", err);
        showToast("追加に失敗しました", "error");
        return;
      }
    }

    ensureDroneDropdownScaffold(dropdown, { allowAdd: true, allowDelete: true });
    upsertDroneValueIntoDropdown(dropdown, value, optionId, { allowDelete: true });
    renderDroneNamesView(dropdown);

    // auto select
    wrapper.querySelector(".selected").innerText = getDroneDisplayText(value);
    hidden.value = value;

    // clear inputs
    if (inputs?.[0]) inputs[0].value = "";
    if (inputs?.[1]) inputs[1].value = "";

    try {
      window.dispatchEvent(
        new CustomEvent("user-options-changed", {
          detail: { type: "drone", action: "add", value },
        })
      );
    } catch (e) {
      console.warn("Failed to dispatch user-options-changed", e);
    }

    syncDroneToReportSelects(value);
    try {
      window.dispatchEvent(
        new CustomEvent("user-drones-changed", {
          detail: { action: "add", value },
        })
      );
    } catch (e) {
      console.warn("Failed to dispatch user-drones-changed", e);
    }

    closeAllDropdowns(null);
    return;
  }

  const input = btn.previousElementSibling;
  const value = input.value.trim();

  if (!value) return;

  const exists = [...dropdown.querySelectorAll(".option-text")]
    .some(el => el.innerText === value);

  if (exists) {
    showAlert("既に存在します", "注意", "warning");
    return;
  }

  let optionId = null;
  if (token && type) {
    try {
      const res = await fetch(`${API_URL}/api/user-options`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ type, value }),
      });
      if (!res.ok) throw new Error("create option failed");
      const created = await res.json();
      optionId = created.id;
    } catch (err) {
      console.error("Create option failed", err);
      showToast("追加に失敗しました", "error");
      return;
    }
  }

  const option = buildOptionNode(value, optionId);
  dropdown.insertBefore(option, dropdown.querySelector(".add-inline"));

  // auto select
  wrapper.querySelector(".selected").innerText = value;
  wrapper.querySelector("input[type='hidden']").value = value;

  // clear input
  input.value = "";
  const changedType = optionTypeByHiddenId[hidden?.id];
  if (changedType) {
    try {
      window.dispatchEvent(
        new CustomEvent("user-options-changed", {
          detail: { type: changedType, action: "add", value },
        })
      );
    } catch (e) {
      console.warn("Failed to dispatch user-options-changed", e);
    }
  }

  if (hidden?.id === "droneSelect") {
    syncDroneToReportSelects(value);
    try {
      window.dispatchEvent(
        new CustomEvent("user-drones-changed", {
          detail: { action: "add", value },
        })
      );
    } catch (e) {
      console.warn("Failed to dispatch user-drones-changed", e);
    }
  }

  closeAllDropdowns(null);
};



let optionToDelete = null;

window.deleteOption = function (btn, e) {
  if (e && e.preventDefault) {
    e.preventDefault();
    e.stopPropagation();
  }

  optionToDelete = btn.closest(".option");
  if (!optionToDelete) {
    console.error("Cannot find option element");
    return;
  }
  
  const textEl = optionToDelete.querySelector(".option-text");
  if (!textEl) {
    console.error("Cannot find option-text");
    return;
  }

  const displayText = textEl.innerText;

  // Đóng dropdown trước khi hiện modal
  closeAllDropdowns(null);

  // Kiểm tra xem đang xóa pilot hay drone
  const dropdown = optionToDelete.closest(".dropdown");
  const wrapper = optionToDelete.closest(".form-field");
  const hiddenInput = wrapper ? wrapper.querySelector("input[type='hidden']") : null;
  const isDrone = hiddenInput && hiddenInput.id === "droneSelect";

  if (isDrone) {
    // Hiển thị modal xóa drone
    document.getElementById("deleteDroneTargetText").innerText = displayText;
    document.getElementById("confirmDeleteDroneModal").classList.add("show");
  } else {
    // Hiển thị modal xóa pilot (hoặc các option khác)
    document.getElementById("deleteTargetText").innerText = displayText;
    document.getElementById("confirmDeleteModal").classList.add("show");
  }
};


window.closeConfirm = function () {
  optionToDelete = null;
  document.getElementById("confirmDeleteModal").classList.remove("show");
};

window.closeConfirmDrone = function () {
  optionToDelete = null;
  document.getElementById("confirmDeleteDroneModal").classList.remove("show");
};

window.confirmDelete = async function () {
  if (!optionToDelete) return;

  const dropdown = optionToDelete.closest(".dropdown");
  const fieldId = dropdown?.dataset?.fieldId;
  const wrapper = fieldId ? document.getElementById(fieldId) : optionToDelete.closest(".form-field");
  
  if (!wrapper) {
    console.error("Cannot find form-field");
    return;
  }
  
  const selected = wrapper.querySelector(".selected");
  const hidden = wrapper.querySelector("input[type='hidden']");
  const displayText = optionToDelete.querySelector(".option-text")?.innerText || "";
  const fullValue = optionToDelete.dataset.droneValue || displayText;

  const optionId = optionToDelete.dataset.optionId;
  const token = getToken();

  if (optionId && token) {
    try {
      const res = await fetch(`${API_URL}/api/user-options/${optionId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("delete failed");
    } catch (err) {
      console.error("Delete option failed", err);
      showToast("削除に失敗しました", "error");
      return;
    }
  }

  if (hidden.value === fullValue) {
    selected.innerText = "選択してください";
    hidden.value = "";
  }

  // Sync: remove drone from report selects if deleting a drone
  const deletedType = optionTypeByHiddenId[hidden?.id];
  if (deletedType) {
    try {
      window.dispatchEvent(
        new CustomEvent("user-options-changed", {
          detail: {
            type: deletedType,
            action: "delete",
            value: hidden?.id === "droneSelect" ? fullValue : displayText,
          },
        })
      );
    } catch (e) {
      console.warn("Failed to dispatch user-options-changed", e);
    }
  }

  if (hidden?.id === "droneSelect") {
    // Keep grouped dropdown pool in sync
    const dd = wrapper.querySelector(".dropdown");
    const pool = dd?.querySelector(":scope > .drone-symbol-pool");
    if (pool) {
      pool.querySelectorAll(".drone-symbol-option").forEach((opt) => {
        const t = opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText;
        const id = opt.dataset.optionId;
        if ((optionId && id === String(optionId)) || t === fullValue) {
          opt.remove();
        }
      });
    }
    if (dd?.dataset?.droneGrouped === "1") {
      renderDroneNamesView(dd);
      if (dd.dataset.droneMode === "symbols") {
        renderDroneSymbolsView(dd);
      }
    }

    removeDroneFromReportSelects(fullValue);
    try {
      window.dispatchEvent(
        new CustomEvent("user-drones-changed", {
          detail: { action: "delete", value: fullValue },
        })
      );
    } catch (e) {
      console.warn("Failed to dispatch user-drones-changed", e);
    }
  }

  optionToDelete.remove();
  optionToDelete = null;
  document.getElementById("confirmDeleteModal").classList.remove("show");
};

window.confirmDeleteDrone = async function () {
  if (!optionToDelete) return;

  const dropdown = optionToDelete.closest(".dropdown");
  const fieldId = dropdown?.dataset?.fieldId;
  const wrapper = fieldId ? document.getElementById(fieldId) : optionToDelete.closest(".form-field");
  
  if (!wrapper) {
    console.error("Cannot find form-field");
    return;
  }
  
  const selected = wrapper.querySelector(".selected");
  const hidden = wrapper.querySelector("input[type='hidden']");
  const displayText = optionToDelete.querySelector(".option-text")?.innerText || "";
  const fullValue = optionToDelete.dataset.droneValue || displayText;

  const optionId = optionToDelete.dataset.optionId;
  const token = getToken();

  if (optionId && token) {
    try {
      const res = await fetch(`${API_URL}/api/user-options/${optionId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("delete failed");
    } catch (err) {
      console.error("Delete option failed", err);
      showToast("削除に失敗しました", "error");
      return;
    }
  }

  if (hidden.value === fullValue) {
    selected.innerText = "選択してください";
    hidden.value = "";
  }

  // Sync: remove drone from report selects if deleting a drone
  const deletedType = optionTypeByHiddenId[hidden?.id];
  if (deletedType) {
    try {
      window.dispatchEvent(
        new CustomEvent("user-options-changed", {
          detail: {
            type: deletedType,
            action: "delete",
            value: hidden?.id === "droneSelect" ? fullValue : displayText,
          },
        })
      );
    } catch (e) {
      console.warn("Failed to dispatch user-options-changed", e);
    }
  }

  if (hidden?.id === "droneSelect") {
    // Keep grouped dropdown pool in sync
    const dd = wrapper.querySelector(".dropdown");
    const pool = dd?.querySelector(":scope > .drone-symbol-pool");
    if (pool) {
      pool.querySelectorAll(".drone-symbol-option").forEach((opt) => {
        const t = opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText;
        const id = opt.dataset.optionId;
        if ((optionId && id === String(optionId)) || t === fullValue) {
          opt.remove();
        }
      });
    }
    if (dd?.dataset?.droneGrouped === "1") {
      renderDroneNamesView(dd);
      if (dd.dataset.droneMode === "symbols") {
        renderDroneSymbolsView(dd);
      }
    }

    removeDroneFromReportSelects(fullValue);
    try {
      window.dispatchEvent(
        new CustomEvent("user-drones-changed", {
          detail: { action: "delete", value: fullValue },
        })
      );
    } catch (e) {
      console.warn("Failed to dispatch user-drones-changed", e);
    }
  }

  optionToDelete.remove();
  optionToDelete = null;
  document.getElementById("confirmDeleteDroneModal").classList.remove("show");
};



// ============================================================
const REPORT_DRONE_SELECT_IDS = [
  "reportDrone1",
  "reportDrone2"
];

function getReportFieldElements(id) {
  const hidden = document.getElementById(id);
  if (!hidden) return {};
  const wrapper = hidden.closest(".form-field");
  const dropdown = wrapper?.querySelector(".dropdown");
  const selected = wrapper?.querySelector(".selected");
  return { hidden, wrapper, dropdown, selected };
}

// Initialize report drone selects (grouped: name -> symbol)
function initializeReportDroneSelects() {
  const token = getToken();

  const seedValues = [];
  droneRegistryGroups.forEach((g) => {
    (g.symbols || []).forEach((sym) => seedValues.push(formatDroneValue(g.name, sym)));
  });

  const populateSelects = (allDroneValues, optionIdByValue = new Map()) => {
    REPORT_DRONE_SELECT_IDS.forEach((id) => {
      const { hidden, dropdown, selected } = getReportFieldElements(id);
      if (!hidden || !dropdown || !selected) return;

      ensureDroneDropdownScaffold(dropdown, { allowAdd: false, allowDelete: false });
      const pool = dropdown.querySelector(":scope > .drone-symbol-pool");
      if (pool) pool.innerHTML = "";

      (Array.isArray(allDroneValues) ? allDroneValues : []).forEach((v) => {
        // Report dropdowns are read-only (no delete)
        const poolNow = dropdown.querySelector(":scope > .drone-symbol-pool");
        if (!poolNow) return;
        const exists = [...poolNow.querySelectorAll(".drone-symbol-option")].some(
          (opt) => (opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText) === v
        );
        if (exists) return;
        const optionId = optionIdByValue?.get?.(v) || null;
        poolNow.appendChild(buildDroneSymbolNode(v, optionId, { allowDelete: false }));
      });

      renderDroneNamesView(dropdown);
      setDroneDropdownMode(dropdown, "names");

      const current = hidden.value;
      selected.innerText = current ? getDroneDisplayText(current) : "選択してください";
    });
  };

  if (token) {
    fetch(`${API_URL}/api/drones`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => {
        if (res.status === 401 || res.status === 403) {
          clearTokenAndRedirect();
          return [];
        }
        return res.json();
      })
      .then((droneData) => {
        const drones = Array.isArray(droneData) ? droneData : (droneData?.data || droneData?.drones || []);
        const all = [...seedValues];
        const optionIdByValue = new Map();
        drones.forEach((d) => {
          const id = d?.id || d?._id;
          const name = d?.droneName || "";
          const reg = d?.registrationCode || "";
          const v = name && reg ? formatDroneValue(name, reg) : name || reg || "";
          if (v && !all.includes(v)) {
            all.push(v);
            if (id) optionIdByValue.set(v, id);
          }
        });
        populateSelects(all, optionIdByValue);
      })
      .catch((err) => {
        console.error("Failed to load drones:", err);
        populateSelects(seedValues);
      });
  } else {
    populateSelects(seedValues);
  }
}

function syncDroneToReportSelects(droneValue) {
  REPORT_DRONE_SELECT_IDS.forEach((id) => {
    const { hidden, dropdown, selected } = getReportFieldElements(id);
    if (!hidden || !dropdown || !selected) return;

    ensureDroneDropdownScaffold(dropdown, { allowAdd: false, allowDelete: false });
    const pool = dropdown.querySelector(":scope > .drone-symbol-pool");
    if (!pool) return;

    const exists = [...pool.querySelectorAll(".drone-symbol-option")].some(
      (opt) => (opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText) === droneValue
    );
    if (exists) return;

    pool.appendChild(buildDroneSymbolNode(droneValue, null, { allowDelete: false }));
    renderDroneNamesView(dropdown);

    // Don't auto-select - only sync the list. User should manually select if needed.
  });
}

function removeDroneFromReportSelects(droneValue) {
  REPORT_DRONE_SELECT_IDS.forEach((id) => {
    const { hidden, dropdown, selected } = getReportFieldElements(id);
    if (!hidden || !dropdown || !selected) return;

    const pool = dropdown.querySelector(":scope > .drone-symbol-pool");
    if (pool) {
      pool.querySelectorAll(".drone-symbol-option").forEach((opt) => {
        const full = opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText;
        if (full === droneValue) opt.remove();
      });
    }

    renderDroneNamesView(dropdown);
    setDroneDropdownMode(dropdown, "names");

    if (hidden.value === droneValue) {
      hidden.value = "";
      selected.innerText = "選択してください";
    }
  });
}

// ============================================================
// SETUP FILTER PILOT FOR TEMPLATE4 (個人記録)
// ============================================================
function setupFilterPilot() {
  console.log("🔍 [FilterPilot] Setup - managed by loadUserOptions()");
}