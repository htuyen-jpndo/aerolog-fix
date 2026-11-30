// MAX_ROWS: 15 pre-flight checks + 5 post-flight checks = 20 items
const MAX_ROWS = 20;

/**
 * Tạo HTML template PDF (single hoặc aggregated)
 * @param {Object} params
 * @param {string} params.date - ngày thực hiện
 * @param {string} params.droneCode - mã drone
 * @param {string} params.inspector - tên người kiểm tra
 * @param {Array}  params.checks - danh sách kiểm tra (item, status, remarks) bao gồm:
 *   - Danh sách checklist từ template1.html (dòng 196-199) - チェックリスト
 *   - Danh sách checklist từ postChecklist.html (dòng 1-12) - 離陸後点検
 * @param {string} [params.place] - địa điểm
 * @param {string} [params.landingComment] - comment từ postLanding.html (dòng 17-19) cho NOTES (fallback)
 * @param {string} [params.flightSquawk] - comment từ postLanding.html (dòng 22-24) cho REMARKS (fallback)
 * @param {Array} [params.checklistRemarks] - remarks cho từng checklist item [{item, remarks}]
 * @param {string} [params.checklistNotes] - notes tổng thể từ checklist
 * @param {number} [params.pageNumber] - số thứ tự trang
 * @param {number} [params.totalPages] - tổng số trang
 */
export function createInspectionPDFTemplate({ date, droneCode, inspector, checks, place = "", landingComment = "", flightSquawk = "", checklistRemarks = [], checklistNotes = "", pageNumber = 1, totalPages = 1 }) {

  const list = Array.isArray(checks) ? checks : [];
  const shown = list.slice(0, MAX_ROWS);
  const blanks = Math.max(0, MAX_ROWS - shown.length);

  const border = "0.35px solid #000";
  const tdBase = `
    border:${border};
    padding:4px 5px;
    font-size:11.5px;
    line-height:1.3;
    color:#000;
  `;
  const lightBorder = "0.2px solid #000";
  const tdLight = `
    border:${lightBorder};
    padding:4px 5px;
    font-size:11.5px;
    line-height:1.3;
    color:#000;
  `;
  const tdLightNotes = `
    border:${lightBorder};
    padding:12px 5px;
    font-size:11.5px;
    line-height:1.4;
    color:#000;
  `;

  // Helper function to normalize item for matching
  function normalize(item) {
    return String(item || "")
      .replace(/　+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Helper function to convert status to Japanese format
  function formatStatus(status) {
    if (!status || status === "-") {
      return "正常";
    }
    const statusStr = String(status).trim().toUpperCase();
    // Convert "OK" to "正常", other values to "異常"
    if (statusStr === "OK" || statusStr === "正常") {
      return "正常";
    }
    return "異常";
  }

  // Create a map of remarks by item for quick lookup
  const remarksMap = new Map();
  if (Array.isArray(checklistRemarks)) {
    checklistRemarks.forEach(({ item, remarks }) => {
      if (item && remarks && String(remarks).trim()) {
        const normalizedItem = normalize(item);
        if (normalizedItem) {
          remarksMap.set(normalizedItem, String(remarks).trim());
        }
      }
    });
  }

  // Debug: log để kiểm tra
  console.log("🔍 PDF Template Debug:", {
    checklistRemarks: checklistRemarks,
    remarksMapSize: remarksMap.size,
    remarksMapKeys: Array.from(remarksMap.keys()),
    checksSample: shown.slice(0, 3).map(c => ({
      item: c.item,
      status: c.status,
      remarks: c.remarks
    }))
  });

  const rows = shown.map(c => {
    const statusFormatted = formatStatus(c.status);
    let remarksValue = "";
    
    // Cột "備考 / REMARKS" (173-174) chỉ hiển thị checklistRemarks từ checklist.js (158-160)
    // KHÔNG dùng flightSquawk từ postLanding.html (22-24)
    if (statusFormatted === "異常") {
      // Ưu tiên: dùng remarks từ fillMissingItems (đã match chính xác từ checklistRemarks)
      if (c.remarks && String(c.remarks).trim()) {
        remarksValue = String(c.remarks).trim();
      } else {
        // Fallback: thử match lại từ checklistRemarks (nếu fillMissingItems chưa set)
        const normalizedItem = normalize(c.item);
        const checklistRemark = remarksMap.get(normalizedItem);
        if (checklistRemark) {
          remarksValue = String(checklistRemark).trim();
        }
        // Không dùng flightSquawk làm fallback
      }
      
      // Debug cho từng item 異常
      if (!remarksValue) {
        console.warn(`⚠️ Item "${c.item}" (normalized: "${normalize(c.item)}") là 異常 nhưng không có remarks`, {
          cRemarks: c.remarks,
          remarksMapHas: remarksMap.has(normalize(c.item)),
          remarksMapKeys: Array.from(remarksMap.keys())
        });
      }
    }
    // When normal, leave remarks empty
    
    return `
    <tr>
      <td style="${tdBase}">${c.item || ""}</td>
      <td style="${tdBase}; text-align:center;">${statusFormatted}</td>
      <td style="${tdBase}">${remarksValue || ""}</td>
    </tr>
  `;
  }).join("");

  const blankRows = new Array(blanks).fill(0).map(() => `
    <tr>
      <td style="${tdBase}">&nbsp;</td>
      <td style="${tdBase}; text-align:center;">&nbsp;</td>
      <td style="${tdBase}">&nbsp;</td>
    </tr>
  `).join("");

  const pageBreakStyle =
    pageNumber < totalPages ? "page-break-after:always; break-after:page;" : "";

  return `
  <div class="pdf-page"
       style="
         width:980px;
         height:730px;
         max-width:980px;
         max-height:730px;
         box-sizing:border-box;
         font-family:'Times New Roman','Yu Gothic','Meiryo',sans-serif;
         background:#fff;
         margin:0;
         padding:10px 14px 20px;
         overflow:hidden;
         color:#000;
         ${pageBreakStyle}
       ">

    <div style="font-size:11.5px; margin-bottom:3px;">（様式２）日常点検記録</div>

    <!-- Header -->
    <table style="border-collapse:collapse; border:none; border-spacing:0; width:100%; table-layout:fixed;">
        <tr>
          <td style="width:35%; vertical-align:top; border:none;">
            <div style="display:flex; justify-content:flex-start; margin-top:12px; width:100%; max-width:390px; border:0.5px solid #000;">
              <div style="display:flex; flex-direction:column; width:52%; border-right:0.5px solid #000; text-align:center;">
                <div style="display:flex; flex-direction:column; margin-bottom:4px;">
                  <span style="font-size:10.5px; font-weight:bold;">無人航空機の登録記号</span>
                  <span style="font-size:10.5px;">REGISTRATION ID OF UAS</span>
                </div>
              </div>
              <div style="display:flex; flex-direction:column; width:40%; text-align:center; justify-content:center; align-items:center;">
                <div style="font-size:13.5px; font-weight:bold;">${droneCode || ""}</div>
              </div>
            </div>
          </td>
          <td style="text-align:center; border:none; vertical-align:bottom;">
            <div style="font-weight:bold; font-size:15px;">無人航空機の日常点検記録</div>
            <div style="font-weight:bold; font-size:15px; margin-top:1px;">DAILY INSPECTION RECORD OF UAS</div>
          </td>
          <td style="width:14%; text-align:right; vertical-align:bottom; font-size:11.5px; border:none;">
            (NR.&nbsp;${pageNumber}&nbsp;)
          </td>
        </tr>
      </table>

    <!-- Main Table -->
    <table style="border-collapse:collapse; border-spacing:0; width:100%; font-size:11.5px; margin-top:8px; table-layout:fixed;">
      <tr style="background:#f5f5f5; text-align:center; font-weight:bold;">
        <th style="${tdBase}">点検項目 / INSPECTION ITEMS</th>
        <th style="${tdBase}; width:16%;">結果 / RESULT</th>
        <th style="${tdBase}; width:28%;">備考 / REMARKS</th>
      </tr>
      ${rows}
      ${blankRows}
    </table>

    <table style="border-collapse:collapse; border-spacing:0; width:100%; font-size:11.5px; margin-top:5px; margin-bottom:6px; table-layout:fixed;">
      <tr>
        <th style="${tdLightNotes}; background:#f5f5f5; width:14%; text-align:center; vertical-align:top; min-height:56px;">特記事項 / NOTES</th>
        <td style="${tdLightNotes}; width:86%; vertical-align:top; white-space:pre-wrap; word-wrap:break-word; min-height:56px;" colspan="5">${(() => {
          // Cột "特記事項 / NOTES" (182-183) chỉ hiển thị checklistNotes từ checklist.html (15-18)
          // KHÔNG dùng landingComment từ postLanding.html (17-19)
          const notesText = (checklistNotes !== null && checklistNotes !== undefined && String(checklistNotes).trim()) 
            ? String(checklistNotes).trim() 
            : "";
          
          // Debug
          console.log("🔍 NOTES Debug:", { checklistNotes, notesText, hasNotes: !!notesText });
          
          return notesText || "&nbsp;";
        })()}</td>
      </tr>
      <tr style="height:22px;">
        <th style="${tdLight}; background:#f5f5f5; width:14%; text-align:center;">実施場所 / PLACE</th>
        <td style="${tdLight}; width:30%;">${place || "&nbsp;"}</td>
        <th style="${tdLight}; background:#f5f5f5; width:14%; text-align:center;">実施年月日 / DATE</th>
        <td style="${tdLight}; width:14%;">${date || ""}</td>
        <th style="${tdLight}; background:#f5f5f5; width:14%; text-align:center;">実施者 / INSPECTOR</th>
        <td style="${tdLight}; width:14%;">${inspector || ""}</td>
      </tr>
    </table>
  </div>
  `;
}
