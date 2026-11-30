// features/reports/personalRecords/reportPersonalRecord.js

import { showToast } from "../../shared/toast.js";
import { showAlert } from "../../shared/alertModal.js";


function getToken() {
  try {
    return localStorage.getItem("token");
  } catch {
    return null;
  }
}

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

function normalize(str) {
  return String(str || "").trim();
}

function getPilotDisplayName(flight) {
  return flight?.pilotName || flight?.Pilot?.fullName || flight?.pilot || "";
}

/* ======================
   FORMATTERS
====================== */
function formatTimeToHHMM(timeStr) {
  if (!timeStr || timeStr === "-" || timeStr === "") return "-";
  const s = String(timeStr).trim();

  if (/^\d{1,2}:\d{2}$/.test(s)) {
    const [h, m] = s.split(":");
    return `${h.padStart(2, "0")}:${m}`;
  }

  if (/^\d{1,2}:\d{2}:\d{2}$/.test(s)) {
    const [h, m] = s.split(":");
    return `${h.padStart(2, "0")}:${m}`;
  }

  const match = s.match(/(\d{1,2}):(\d{2})/);
  if (match) {
    return `${match[1].padStart(2, "0")}:${match[2]}`;
  }

  try {
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      return `${String(d.getHours()).padStart(2, "0")}:${String(
        d.getMinutes()
      ).padStart(2, "0")}`;
    }
  } catch {}

  return "-";
}

function formatDateToJapanese(dateStr) {
  if (!dateStr || dateStr === "-") return "-";
  const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}年${Number(m[2])}月${Number(m[3])}日`;
  return dateStr;
}

function parseDurationToMinutes(value) {
  if (!value || value === "-" || value === "") return 0;

  // Handle number (assumed to be seconds)
  if (typeof value === "number") {
    if (value > 0) return Math.round(value / 60);
    return 0;
  }

  const s = String(value).trim();
  if (!s) return 0;

  // Try parsing as pure number (seconds)
  if (/^\d+$/.test(s)) {
    const num = Number(s);
    if (Number.isFinite(num) && num > 0) return Math.round(num / 60);
    return 0;
  }

  // Try HH:MM:SS format
  let m = s.match(/^(\d+):(\d{2}):(\d{2})$/);
  if (m) {
    const hours = Number(m[1]);
    const minutes = Number(m[2]);
    if (Number.isFinite(hours) && Number.isFinite(minutes)) {
      return hours * 60 + minutes;
    }
  }

  // Try HH:MM format
  m = s.match(/^(\d+):(\d{2})$/);
  if (m) {
    const hours = Number(m[1]);
    const minutes = Number(m[2]);
    if (Number.isFinite(hours) && Number.isFinite(minutes)) {
      return hours * 60 + minutes;
    }
  }

  return 0;
}

// Calculate duration from takeoff and landing times if duration is missing
function calculateDurationFromTimes(takeoffTime, landTime) {
  if (!takeoffTime || !landTime) return 0;
  
  try {
    const takeoff = new Date(takeoffTime);
    const landing = new Date(landTime);
    
    if (!Number.isFinite(takeoff.getTime()) || !Number.isFinite(landing.getTime())) {
      return 0;
    }
    
    const diffMs = landing.getTime() - takeoff.getTime();
    if (diffMs < 0) return 0;
    
    return Math.round(diffMs / 60000); // Convert to minutes
  } catch {
    return 0;
  }
}

function formatMinutesAsHMM(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function getDroneRegId(value = "") {
  const m = String(value).match(/JU[0-9A-Z]{6,}/i);
  return m ? m[0].toUpperCase() : "-";
}

function extractDroneName(value = "") {
  if (!value) return "-";
  return String(value)
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s*（[^）]*）/g, "")
    .replace(/\s*JU[0-9A-Z]{6,}/gi, "")
    .trim() || "-";
}

/* ======================
   PDF HTML
====================== */
function createPageHTML({ flights, pageNumber, startCumulativeMinutes, isLastPage }) {
  const ROWS_PER_PAGE = 8;
  
  let totalMinutes = startCumulativeMinutes || 0;

  const rows = flights.map((f) => {
    // Try multiple sources for duration
    let flightMinutes = 0;
    let hasDurationData = false;
    
    // Priority 1: Check duration fields (duration, durationSec, time, durationFormatted)
    const durationValue = f.duration ?? f.durationSec ?? f.time ?? f.durationFormatted;
    if (durationValue !== null && durationValue !== undefined && durationValue !== "") {
      hasDurationData = true;
      flightMinutes = parseDurationToMinutes(durationValue);
    }
    
    // Priority 2: Calculate from takeoffTime and landTime if duration is missing
    if (!hasDurationData) {
      const takeoff = f.takeoffTime || f.off;
      const landing = f.landTime || f.landingTime || f.on || f.land;
      if (takeoff && landing) {
        flightMinutes = calculateDurationFromTimes(takeoff, landing);
        hasDurationData = flightMinutes > 0; // Only mark as having data if calculated > 0
      }
    }
    

    
    totalMinutes += flightMinutes;

    const pl = f.postLanding || {};
    const noIssuesFlag = pl.noIssues ?? f.noIssues ?? false;
    const rawComment = pl.comment ?? pl.landingComment ?? f.flightSafety ?? "";
    const comment = rawComment && String(rawComment).trim() ? String(rawComment).trim() : "";
    const safety = (comment && comment !== "-") ? comment : (noIssuesFlag ? "特になし" : "-");

    return `
      <tr>
        <td style="white-space:nowrap;">${formatDateToJapanese(f.date || f.takeoffTime || "-")}</td>
        <td>${getPilotDisplayName(f) || "-"}</td>
        <td>${f.purpose || "-"}</td>
        <td>${extractDroneName(f.drone || "-")}</td>
        <td>${getDroneRegId(f.drone || f.regId || "")}</td>
        <td>${f.takeoffLocation || f.location || "-"}</td>
        <td>${formatTimeToHHMM(f.takeoffTime || f.off || "")}</td>
        <td>${f.landingLocation || f.location || "-"}</td>
        <td>${formatTimeToHHMM(f.landTime || f.landingTime || f.on || f.land || "")}</td>
        <td>${hasDurationData ? formatMinutesAsHMM(flightMinutes) : "-"}</td>
        <td>${formatMinutesAsHMM(totalMinutes)}</td>
        <td>${safety}</td>
      </tr>
    `;
  }).join("");

  // Fill remaining rows to make exactly 8 rows per page
  const remainingRows = ROWS_PER_PAGE - flights.length;
  const emptyRows = remainingRows > 0 ? Array.from({ length: remainingRows }).map(() => `
    <tr>${"<td></td>".repeat(12)}</tr>
  `).join("") : "";

  const pageBreakStyle = isLastPage ? "" : "page-break-after:always;";

  return `
<div style="width:1050px;font-family:'Times New Roman','Yu Gothic','Meiryo',sans-serif;padding:20px;${pageBreakStyle}">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px;">
    <div style="font-size:16px;font-weight:bold;">個人記録</div>
    <div style="border:0.5px solid #000;padding:2px 8px;font-size:12px;">別紙${pageNumber}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:9%;">年月日</th>
        <th style="width:10%;">
          <div>飛行させる者の</div>
          <div>氏名</div>
        </th>
        <th style="width:10%;">
          <div>飛行概要</div>
          <div>(注)</div>
        </th>
        <th style="width:9%;">飛行させた無人航空機</th>
        <th style="width:8%;">無人航空機の登録記号</th>
        <th style="width:10%;">離陸場所</th>
        <th style="width:6%;">離陸時刻</th>
        <th style="width:10%;">着陸場所</th>
        <th style="width:6%;">着陸時刻</th>
        <th style="width:6%;">飛行時間</th>
        <th style="width:6%;">総飛行時間</th>
        <th style="width:8%;">
          <div>飛行の安全に影響のあった</div>
          <div>事項</div>
        </th>
      </tr>
    </thead>
    <tbody>
      ${rows}
      ${emptyRows}
    </tbody>
  </table>

  <div style="margin-top:10px;font-size:10px;font-style:italic;color:#555;">
    ※この飛行、夜間飛行、目視外飛行、物件投下などの飛行形態を併記すること
  </div>
</div>
`;
}

export function createPersonalRecordPDFHTML({ flights }) {
  if (!flights?.length) return "";

  const ROWS_PER_PAGE = 8;
  const pages = [];
  let cumulativeMinutes = 0;

  // Split flights into pages
  for (let i = 0; i < flights.length; i += ROWS_PER_PAGE) {
    const pageFlights = flights.slice(i, i + ROWS_PER_PAGE);
    const pageNumber = Math.floor(i / ROWS_PER_PAGE) + 1; // Start from 別紙1 (page 1 = 別紙1)
    const isLastPage = i + ROWS_PER_PAGE >= flights.length;
    
    pages.push(createPageHTML({ 
      flights: pageFlights, 
      pageNumber, 
      startCumulativeMinutes: cumulativeMinutes,
      isLastPage
    }));
    
    // Update cumulative for next page
    pageFlights.forEach(f => {
      const flightMinutes = parseDurationToMinutes(
        f.duration ?? f.durationSec ?? f.time
      );
      cumulativeMinutes += flightMinutes;
    });
  }

  return `
<style>
  table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 11px;
    border: 0.5px solid #000;
  }

  th, td {
    padding: 4px 6px;
    text-align: center;
    vertical-align: middle;
    word-break: break-word;
    border: 0.5px solid #000;
    height: 32px;
    min-height: 32px;
  }

  th {
    background: #f0f0f0;
    font-weight: normal;
    padding: 6px 4px;
  }

  @media print {
    thead {
      display: table-header-group;
    }
    tr {
      page-break-inside: avoid;
    }
    div[style*="page-break-after:always"]:last-child {
      page-break-after: auto;
    }
  }
</style>

${pages.join("")}
`;
}

function escapeCSV(value) {
  if (value == null || value === undefined) return "";
  const str = String(value);
  if (str.includes(",") || str.includes("\n") || str.includes('"')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function padHeader(text, minLength = 20) {
  const padding = " ".repeat(Math.max(0, minLength - text.length));
  return text + padding;
}

function getFlightMinutes(f) {
  let flightMinutes = 0;
  let hasDurationData = false;

  const durationValue = f.duration ?? f.durationSec ?? f.time ?? f.durationFormatted;
  if (durationValue !== null && durationValue !== undefined && durationValue !== "") {
    hasDurationData = true;
    flightMinutes = parseDurationToMinutes(durationValue);
  }

  if (!hasDurationData) {
    const takeoff = f.takeoffTime || f.off;
    const landing = f.landTime || f.landingTime || f.on || f.land;
    if (takeoff && landing) {
      flightMinutes = calculateDurationFromTimes(takeoff, landing);
      hasDurationData = flightMinutes > 0;
    }
  }

  return { flightMinutes, hasDurationData };
}

function getFlightSafetyComment(f) {
  const pl = f.postLanding || {};
  const noIssuesFlag = pl.noIssues ?? f.noIssues ?? false;
  const rawComment = pl.comment ?? pl.landingComment ?? f.flightSafety ?? "";
  const comment = rawComment && String(rawComment).trim() ? String(rawComment).trim() : "";
  return (comment && comment !== "-") ? comment : (noIssuesFlag ? "特になし" : "-");
}

async function fetchPersonalRecordFlightsFromForm() {
  const pilotHidden = document.getElementById("filterPilot");
  const pilot = pilotHidden?.value;
  const pilotId = pilotHidden?.dataset?.optionId || "";
  const start = document.getElementById("startDate1")?.value;
  const end = document.getElementById("endDate1")?.value;

  if (!pilot || !start || !end) {
    showAlert("操縦者と期間を指定してください。", "注意", "warning");
    return null;
  }
  if (!pilotId) {
    showAlert("操縦者を選択してください。", "注意", "warning");
    return null;
  }

  const startFormatted = start.replace(/\//g, "-");
  const endFormatted = end.replace(/\//g, "-");
  const startForApi = `${startFormatted}T00:00:00`;
  const endForApi = `${endFormatted}T23:59:59`;

  const token = getToken();
  if (!token) {
    showAlert("ログインが必要です。", "注意", "warning");
    window.location.href = "/login";
    return null;
  }

  const currentUserId = getUserIdFromToken(token);
  const currentUserName = localStorage.getItem("userName");

  const absoluteUrl = `${API_URL}/api/flights/by-pilot/${encodeURIComponent(pilotId)}?start=${encodeURIComponent(startForApi)}&end=${encodeURIComponent(endForApi)}`;
  const addCacheBust = (url) => {
    const cacheBust = `_ts=${Date.now()}`;
    return `${url}${url.includes("?") ? "&" : "?"}${cacheBust}`;
  };

  let res = null;
  let lastFetchError = null;

  for (const url of [addCacheBust(absoluteUrl)]) {
    try {
      res = await fetch(url, {
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.ok) break;
      if (res.status === 401 || res.status === 403) {
        showToast("認証エラーが発生しました。再ログインしてください。", "error");
        window.location.href = "/login";
        return null;
      }
    } catch (err) {
      lastFetchError = err;
    }
  }

  if (!res || !res.ok) {
    console.error("Personal record fetch failed:", lastFetchError);
    throw new Error("データ取得エラー");
  }

  const data = res.status === 204 ? [] : await res.json();
  let flights = Array.isArray(data)
    ? data
    : data?.flights || data?.data || data?.items || data?.rows || [];

  if (currentUserId) {
    flights = flights.filter(
      (f) => f.userId === currentUserId || f.user?.id === currentUserId
    );
  } else if (currentUserName) {
    flights = flights.filter((f) => getPilotDisplayName(f) === currentUserName);
  }

  flights = flights.filter(
    (f) => normalize(getPilotDisplayName(f)) === normalize(pilot)
  );

  const startDate = new Date(startForApi);
  const endDate = new Date(endForApi);

  flights = flights.filter((f) => {
    const flightDate = f.date || f.takeoffTime;
    if (!flightDate) return false;
    const flightDateObj = new Date(flightDate);
    return flightDateObj >= startDate && flightDateObj <= endDate;
  });

  flights.sort((a, b) => {
    const dateA = new Date(a.date || a.takeoffTime || 0);
    const dateB = new Date(b.date || b.takeoffTime || 0);
    return dateA - dateB;
  });

  if (flights.length === 0) {
    showAlert("指定した条件に該当するデータがありません。", "注意", "warning");
    return null;
  }

  return { flights, pilot, startFormatted, endFormatted };
}

export function setupPersonalRecordExport() {
  const btn = document.getElementById("exportPDFRange");
  if (!btn) return;

  btn.addEventListener("click", async () => {
    const originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "PDF作成中…";

    try {
      const result = await fetchPersonalRecordFlightsFromForm();
      if (!result) return;

      const { flights, pilot, startFormatted, endFormatted } = result;

      // Create PDF
      if (typeof html2pdf !== "function") {
        showAlert("PDFライブラリの読み込みに失敗しました。", "注意", "warning");
        return;
      }
      const html = createPersonalRecordPDFHTML({ flights });
      const el = document.createElement("div");
      el.innerHTML = html;
      el.style.width = "1050px";
      el.style.background = "#fff";
      document.body.appendChild(el);

      if (document.fonts?.ready) await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(r));

      const pilotNameForFile = normalize(pilot).replace(/\s+/g, "_");
      const filename = `個人記録_${pilotNameForFile}_${startFormatted}_${endFormatted}.pdf`;

      const pdfOutput = await html2pdf()
        .set({
          margin: 5,
          image: { type: "jpeg", quality: 1 },
          html2canvas: { scale: 1.5, useCORS: true, scrollY: 0 },
          jsPDF: { unit: "mm", format: "a4", orientation: "landscape" }
        })
        .from(el)
        .outputPdf("blob");

      const pdfBlob = pdfOutput instanceof Blob ? pdfOutput : null;
      const blobUrl = pdfBlob ? URL.createObjectURL(pdfBlob) : String(pdfOutput || "");
      if (!blobUrl) {
        showAlert("PDF生成に失敗しました。", "注意", "warning");
        return;
      }

      // Try direct download (may be blocked after async on some browsers)
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();

      el.remove();
      if (pdfBlob) {
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      }
    } catch (err) {
      console.error("PDF export error:", err);
      showToast("PDF出力中にエラーが発生しました。", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  });
}

export function setupPersonalRecordCSVExport() {
  const btn = document.getElementById("exportCSVRange");
  if (!btn) return;

  btn.addEventListener("click", async (event) => {
    event.preventDefault();

    const originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "CSV作成中…";

    try {
      const result = await fetchPersonalRecordFlightsFromForm();
      if (!result) return;

      const { flights, pilot, startFormatted, endFormatted } = result;
      const csvRows = [];

      csvRows.push(
        [
          padHeader("年月日 / DATE", 65),
          padHeader("飛行させる者の氏名 / PILOT NAME", 70),
          padHeader("飛行概要 / PURPOSE", 65),
          padHeader("飛行させた無人航空機 / UAS", 70),
          padHeader("無人航空機の登録記号 / REG ID", 70),
          padHeader("離陸場所 / FROM", 65),
          padHeader("離陸時刻 / OFF TIME", 60),
          padHeader("着陸場所 / TO", 65),
          padHeader("着陸時刻 / ON TIME", 60),
          padHeader("飛行時間 / FLIGHT TIME", 60),
          padHeader("総飛行時間 / TOTAL FLIGHT TIME", 65),
          padHeader("飛行の安全に影響のあった事項 / SAFETY", 90),
        ]
          .map(escapeCSV)
          .join(",")
      );

      let totalMinutes = 0;
      flights.forEach((f) => {
        const { flightMinutes, hasDurationData } = getFlightMinutes(f);
        totalMinutes += flightMinutes;

        csvRows.push(
          [
            formatDateToJapanese(f.date || f.takeoffTime || "-"),
            getPilotDisplayName(f) || "-",
            f.purpose || "-",
            extractDroneName(f.drone || "-"),
            getDroneRegId(f.drone || f.regId || ""),
            f.takeoffLocation || f.location || "-",
            formatTimeToHHMM(f.takeoffTime || f.off || ""),
            f.landingLocation || f.location || "-",
            formatTimeToHHMM(f.landTime || f.landingTime || f.on || f.land || ""),
            hasDurationData ? formatMinutesAsHMM(flightMinutes) : "-",
            formatMinutesAsHMM(totalMinutes),
            getFlightSafetyComment(f),
          ]
            .map(escapeCSV)
            .join(",")
        );
      });

      const BOM = "\uFEFF";
      const blob = new Blob([BOM + csvRows.join("\n")], {
        type: "text/csv;charset=utf-8;",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const pilotNameForFile = normalize(pilot).replace(/\s+/g, "_");
      link.href = url;
      link.download = `個人記録_${pilotNameForFile}_${startFormatted}_${endFormatted}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("CSV export error:", err);
      showToast("CSV出力中にエラーが発生しました。", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  });
}
