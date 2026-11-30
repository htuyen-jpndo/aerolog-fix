/**
 * Format time from HH:MM:SS to HH:MM
 * @param {string} timeStr - Time string in format HH:MM:SS or HH:MM
 * @returns {string} - Formatted time string in HH:MM format, or original value if invalid
 */
function formatTimeToHHMM(timeStr) {
  if (!timeStr || timeStr === "-") return "-";
  
  // If already in HH:MM format, return as is
  if (/^\d{2}:\d{2}$/.test(timeStr)) {
    return timeStr;
  }
  
  // If in HH:MM:SS format, extract HH:MM
  if (/^\d{2}:\d{2}:\d{2}$/.test(timeStr)) {
    return timeStr.substring(0, 5); // Extract first 5 characters (HH:MM)
  }
  
  // Try to parse other formats
  const parts = timeStr.split(":");
  if (parts.length >= 2) {
    const hours = parts[0].padStart(2, "0");
    const minutes = parts[1].padStart(2, "0");
    return `${hours}:${minutes}`;
  }
  
  // If can't parse, return original
  return timeStr;
}

export function createPDFTemplateListHTML({ flights, droneCode }) {
  if (!flights || !flights.length) return "";

  // Format date from YYYY-MM-DD or YYYY/MM/DD to YYYY.MM.DD
  function formatDateForDisplay(dateStr) {
    if (!dateStr || dateStr === "-" || dateStr.trim() === "") return "";
    if (/^\d{4}\.\d{2}\.\d{2}$/.test(dateStr)) return dateStr;
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return dateStr.replace(/-/g, ".");
    }
    if (/^\d{4}\/\d{2}\/\d{2}$/.test(dateStr)) {
      return dateStr.replace(/\//g, ".");
    }
    try {
      const date = new Date(dateStr);
      if (!isNaN(date.getTime())) {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        return `${year}.${month}.${day}`;
      }
    } catch (e) {
      // Ignore
    }
    return dateStr;
  }

  // Helper: check if a value is empty (treat '-' as empty)
  const _isEmptyField = (val) => {
    const s = val ?? "";
    const str = String(s).trim();
    const normalized = str.replace(/\s/g, '');
    return normalized === "" || /^-+$/.test(normalized);
  };

  // Helper: Generate flight row for TABLE 1
  const generateFlightRow = (f) => {
    const date = f.date || "-";
    const pilot = f.pilotName || f.Pilot?.fullName || f.pilot || "-";
    const purpose = f.purpose || "-";
    const loc = f.location || "-";
    const off = formatTimeToHHMM(f.off) || "-";
    const on = formatTimeToHHMM(f.on) || "-";
    const time = f.time || "-";
    const totalFlightTime = f.totalFlightTime || f.total || f.totalTime || "-";
    
    const pl = f.postLanding || {};
    const noIssuesFlag = pl.noIssues ?? f.noIssues ?? false;
    const rawComment = pl.comment ?? pl.landingComment ?? "";
    const comment = rawComment && String(rawComment).trim() ? String(rawComment).trim() : "";

    const _fieldOrDefault = (val, formatter) => {
      const s = val ?? "";
      const str = String(s).trim();
      const normalized = str.replace(/\s/g, '');
      const isEmptyLike = (v) => v === "" || /^-+$/.test(v);
      if (!isEmptyLike(normalized)) return formatter ? formatter(str) : str;
      return noIssuesFlag ? "特になし" : "-";
    };

    const safetyRaw = f.flightSafety ?? comment;
    const safety = _fieldOrDefault(safetyRaw);
    
    return `  
      <tr style="text-align:center;">
        <td style="border:0.5px solid #000;">${date}</td>
        <td style="border:0.5px solid #000;">${pilot}</td>
        <td style="border:0.5px solid #000;">${purpose}</td>
        <td style="border:0.5px solid #000;">${loc}</td>
        <td style="border:0.5px solid #000;">${loc}</td>
        <td style="border:0.5px solid #000;">${off}</td>
        <td style="border:0.5px solid #000;">${on}</td>
        <td style="border:0.5px solid #000;">${time}</td>
        <td style="border:0.5px solid #000;">${totalFlightTime}</td>
        <td style="border:0.5px solid #000;">${safety}</td>
      </tr>
    `;
  };

  // Helper: Generate report row for TABLE 2 (returns null if all fields empty)
  const generateReportRow = (f) => {
    const incidentDate = formatDateForDisplay(f.date || "");
    const pl = f.postLanding || {};
    const noIssuesFlag = pl.noIssues ?? f.noIssues ?? false;

    const rawSquawk = pl.flightSquawk ?? "";
    const rawActionDate = pl.actionDate ?? "";
    const rawCorrectiveAction = pl.correctiveAction ?? "";

    const isSquawkEmpty = _isEmptyField(rawSquawk);
    const isActionDateEmpty = _isEmptyField(rawActionDate);
    const isCorrectiveActionEmpty = _isEmptyField(rawCorrectiveAction);

    // If all three fields are empty, skip this row entirely
    if (isSquawkEmpty && isActionDateEmpty && isCorrectiveActionEmpty) {
      return null;
    }

    const _getField = (val, formatter) => {
      const s = val ?? "";
      const str = String(s).trim();
      const normalized = str.replace(/\s/g, '');
      const isEmptyLike = (v) => v === "" || /^-+$/.test(v);
      
      if (!isEmptyLike(normalized)) {
        if (formatter) {
          const formatted = formatter(str);
          if (!formatted || formatted.trim() === "") {
            return noIssuesFlag ? "特になし" : "-";
          }
          return formatted;
        }
        return str;
      }
      
      return noIssuesFlag ? "特になし" : "-";
    };

    const squawk = _getField(pl.flightSquawk);
    const actionDate = _getField(pl.actionDate, formatDateForDisplay);
    const actionTaken = _getField(pl.correctiveAction);
    const confirmer = f.pilotName || f.Pilot?.fullName || f.pilot || "-";

    const cellStyle =
      "border:0.5px solid #000; padding:4px; word-wrap:break-word; overflow-wrap:break-word; word-break:break-word;";

    return `  
      <tr style="text-align:center;">
        <td style="${cellStyle}">${incidentDate}</td>
        <td style="${cellStyle}">${squawk}</td>
        <td style="${cellStyle}">${actionDate}</td>
        <td style="${cellStyle}">${actionTaken}</td>
        <td style="${cellStyle}">${confirmer}</td>
      </tr>
    `;
  };

  // Helper: Calculate number of rows a flight will generate
  // Returns: { table1Rows: 1, table2Rows: 0 or 1, totalRows: 1 or 2 }
  const calculateFlightRows = (f) => {
    const pl = f.postLanding || {};
    const rawSquawk = pl.flightSquawk ?? "";
    const rawActionDate = pl.actionDate ?? "";
    const rawCorrectiveAction = pl.correctiveAction ?? "";

    const isSquawkEmpty = _isEmptyField(rawSquawk);
    const isActionDateEmpty = _isEmptyField(rawActionDate);
    const isCorrectiveActionEmpty = _isEmptyField(rawCorrectiveAction);

    // TABLE 1 always has 1 row per flight
    const table1Rows = 1;
    
    // TABLE 2 has 1 row if at least one field is not empty, 0 otherwise
    const table2Rows = (isSquawkEmpty && isActionDateEmpty && isCorrectiveActionEmpty) ? 0 : 1;
    
    return {
      table1Rows,
      table2Rows,
      totalRows: table1Rows + table2Rows
    };
  };

  // Helper: Generate a single page with flights chunk
  const generatePage = (flightsChunk, pageNumber, totalPages) => {
    const flightRows = flightsChunk.map(generateFlightRow).join("");
    
    const reportRowsData = flightsChunk.map(generateReportRow).filter(row => row !== null);
    const reportRows = reportRowsData.join("");

    const pageBreakStyle =
      pageNumber < totalPages ? "page-break-after:always; break-after:page;" : "";

    return `
    <div class="page-container" style="width:1050px; height:730px; max-width:1050px; box-sizing:border-box; background:#fff; margin:0; padding:8px 14px; overflow:hidden; display:flex; flex-direction:column; font-family:'Times New Roman','Yu Gothic','Meiryo',sans-serif; ${pageBreakStyle}">
      <div class="page-content" style="flex:0 0 auto;">
      <!-- Header small line -->
      <div style="font-size:11px;">（様式1）飛行記録</div>

      <!-- HEADER BLOCK -->
      <div style="display:flex; align-items:center; width:100%; position:relative; margin-top:10px;">
        <div style="width:390px; border:0.5px solid #000; display:flex;">
          <div style="width:52%; border-right:0.5px solid #000; text-align:center; padding:5px 0;">
            <div style="font-size:11px; font-weight:bold;">無人航空機の登録記号</div>
            <div style="font-size:11px;">REGISTRATION ID OF UAS</div>
          </div>
          <div style="width:48%; display:flex; justify-content:center; align-items:center; font-size:14px; font-weight:bold;">
            ${droneCode}
          </div>
        </div>

        <div style="margin-left:10%; text-align:center; font-weight:bold;">
          <div style="font-size:20px;">無人航空機の飛行記録</div>
          <div style="font-size:13px;">JOURNEY LOG OF UAS</div>
        </div>
        <div style="position:absolute; bottom:5px; right:10px; font-size:11px; color:#555;">(NR. <span class="page-number">${pageNumber}</span>)</div>
      </div>

      <!-- TABLE 1 -->
      <table style="border-collapse:collapse; width:100%; margin-top:6px; table-layout:fixed; font-size:11px;">
        <colgroup>
          <col style="width:8%">
          <col style="width:9%">
          <col style="width:9%">
          <col style="width:14%">
          <col style="width:14%">
          <col style="width:10%">
          <col style="width:10%">
          <col style="width:9%">
          <col style="width:9%">
          <col style="width:8%">
        </colgroup>
        <thead>
          <tr style="text-align:center;">
            <th style="border:0.5px solid #000; background:#f0f0f0;">飛行年月日<br><span style="font-size:11px;">FLIGHT DATE</span></th>
            <th style="border:0.5px solid #000; background:#f0f0f0;">飛行させた者の氏名<br><span style="font-size:11px;">NAME OF PILOT</span></th>
            <th style="border:0.5px solid #000; background:#f0f0f0;">飛行概要<br><span style="font-size:11px;">NATURE OF FLIGHT</span></th>
            <th style="border:0.5px solid #000; background:#f0f0f0;">離陸場所<br><span style="font-size:11px;">FROM</span></th>
            <th style="border:0.5px solid #000; background:#f0f0f0;">着陸場所<br><span style="font-size:11px;">TO</span></th>
            <th style="border:0.5px solid #000; background:#f0f0f0;">離陸時刻<br><span style="font-size:11px;">OFF TIME</span></th>
            <th style="border:0.5px solid #000; background:#f0f0f0;">着陸時刻<br><span style="font-size:11px;">ON TIME</span></th>
            <th style="border:0.5px solid #000; background:#f0f0f0;">飛行時間<br><span style="font-size:11px;">FLIGHT TIME</span></th>
            <th style="border:0.5px solid #000; background:#f0f0f0;">総飛行時間<br><span style="font-size:11px;">TOTAL FLIGHT TIME</span></th>
            <th style="border:0.5px solid #000; background:#f0f0f0;">飛行の安全に影響のあった事項<br><span style="font-size:11px;">MATTERS AFFECTED FLIGHT SAFETY</span></th>
          </tr>
        </thead>
        <tbody>
          ${flightRows}
        </tbody>
      </table>

      <div style="height:20px;"></div>

      <!-- TABLE 2 — flex layout (no rowspan; avoids html2canvas column drift) -->
      <div style="display:flex; width:100%; align-items:stretch; box-sizing:border-box;">
        <div style="flex:0 0 53px; width:53px; box-sizing:border-box; border:0.5px solid #000; background:#f0f0f0; display:flex; align-items:center; justify-content:center; text-align:center; font-size:11px;">
          <div>
            記<br>事<br><span style="font-size:9px; line-height:1.2;">R<br>E<br>P<br>O<br>R<br>T</span>
          </div>
        </div>
        <table style="border-collapse:collapse; flex:1 1 auto; width:0; min-width:0; font-size:11px; table-layout:fixed;">
          <colgroup>
            <col style="width:12%">
            <col style="width:31%">
            <col style="width:12%">
            <col style="width:31%">
            <col style="width:14%">
          </colgroup>
          <thead>
            <tr style="text-align:center;">
              <th style="border:0.5px solid #000; background:#f0f0f0;">発生年月日<br><span style="font-size:11px;">SQUAWK DATE</span></th>
              <th style="border:0.5px solid #000; background:#f0f0f0;">不具合事項<br><span style="font-size:11px;">FLIGHT SQUAWK</span></th>
              <th style="border:0.5px solid #000; background:#f0f0f0;">処置年月日<br><span style="font-size:11px;">ACTION DATE</span></th>
              <th style="border:0.5px solid #000; background:#f0f0f0;">処置その他<br><span style="font-size:11px;">CORRECTIVE ACTION</span></th>
              <th style="border:0.5px solid #000; background:#f0f0f0;">確認者<br><span style="font-size:11px;">CONFIRMER</span></th>
            </tr>
          </thead>
          <tbody>
            ${reportRows || `<tr><td colspan="5" style="border:0.5px solid #000; padding:4px;">&nbsp;</td></tr>`}
          </tbody>
        </table>
      </div>
      </div>
      <div class="page-fill" style="flex:1 1 auto;"></div>
    </div>
    `;
  };

  // Split flights into chunks based on total rows (TABLE 1 + TABLE 2) = 10 rows per page
  const MAX_ROWS_PER_PAGE = 10;
  const chunks = [];
  let currentChunk = [];
  let currentRowCount = 0;

  for (let i = 0; i < flights.length; i++) {
    const flight = flights[i];
    const rowInfo = calculateFlightRows(flight);
    
    // If adding this flight would exceed the limit, start a new chunk
    if (currentRowCount + rowInfo.totalRows > MAX_ROWS_PER_PAGE && currentChunk.length > 0) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentRowCount = 0;
    }
    
    currentChunk.push(flight);
    currentRowCount += rowInfo.totalRows;
  }

  // Don't forget the last chunk
  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  const totalPages = chunks.length;
  const pages = chunks.map((chunk, index) => generatePage(chunk, index + 1, totalPages));

  /* ============================================================
      FULL HTML TEMPLATE
  ============================================================ */
  return `
  <style>
    @page {
      size: A4 landscape;
      margin: 0;
    }
    .page-container {
      page-break-after: always;
      break-after: page;
    }
    .page-container:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    table {
      border-collapse: collapse;
    }
    th, td {
      border: 0.5px solid #000;
    }
  </style>
  <div id="journeyLog">
    ${pages.join("")}
  </div>
  `;
}
