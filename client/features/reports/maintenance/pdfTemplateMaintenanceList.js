// 📄 pdfTemplateMaintenanceList.js
const FONT_SCALE = 1.2;
const fs = (px) => `${(px * FONT_SCALE).toFixed(1)}px`;

export function createMaintenanceListPDFPage({ regId = "-", rows = [], isLast = true, pageNumber = 1 }) {
  const B = "0.4px solid #000";
  const td = `
    border:${B};
    padding:3px 5px;
    font-size:${fs(10.5)};
    line-height:1.35;
    color:#000;
  `;
  const trs = rows.map(r => {
    // Mỗi dòng có chiều cao cố định, cho phép wrap nhưng giới hạn chiều cao
    const rowStyle = `height:14mm;min-height:14mm;max-height:14mm;${r.isEmpty ? "background:#fafafa;" : ""}`;
    const cellStyle = `${td}height:14mm;min-height:14mm;max-height:14mm;vertical-align:middle;overflow:hidden;line-height:1.15;padding:1px 3px;text-align:center;`;
    return `
    <tr style="${rowStyle}">
      <td style="${cellStyle}">${r.date || ""}</td>
      <td style="${cellStyle}">${r.total || ""}</td>
      <td style="${cellStyle}">${r.detail || ""}</td>
      <td style="${cellStyle}">${r.reason || ""}</td>
      <td style="${cellStyle}">${r.place || ""}</td>
      <td style="${cellStyle}">${r.engineer || ""}</td>
      <td style="${cellStyle}">${r.remarks || ""}</td>
    </tr>
  `;
  }).join("");

  return `
  <div class="maintenance-pdf-page" style="
    width:1050px;
    height:730px;
    max-width:1050px;
    max-height:730px;
    margin:0;
    padding:8px 14px;
    background:#fff;
    color:#000;
    font-family:'Times New Roman','Yu Gothic','Meiryo',sans-serif;
    box-sizing:border-box;
    overflow:hidden;
    display:flex;
    flex-direction:column;
  ">
    <div style="display:flex;justify-content:space-between;align-items:center;padding:4px 10px;">
      <div style="font-size:${fs(11)};">（様式３）点検整備記録</div>
    </div>

    <div style="display:flex;align-items:center;padding:4px 10px;">
      <div style="display:flex;border:${B};min-width:320px;">
        <div style="width:62%;border-right:${B};text-align:center;padding:4px;">
          <div style="font-size:${fs(11)};font-weight:bold;">無人航空機の登録記号</div>
          <div style="font-size:${fs(10)};">REGISTRATION ID OF UAS</div>
        </div>
        <div style="width:38%;display:flex;align-items:center;justify-content:center;font-size:${fs(13)};font-weight:bold;">
          ${regId}
        </div>
      </div>
      <div style="text-align:center;flex:1;">
        <div style="font-size:${fs(15)};font-weight:bold;">無人航空機の点検整備記録</div>
        <div style="font-size:${fs(14)};font-weight:bold;">INSPECTION AND MAINTENANCE RECORD OF UAS</div>
      </div>
      <div style="width:120px;text-align:right;font-size:${fs(11)};">(NR.&nbsp;${pageNumber})</div>
    </div>

    <div style="padding:2px 0;flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden;">
      <table style="border-collapse:collapse;width:100%;table-layout:fixed;">
        <thead>
          <tr style="background:#f5f5f5;text-align:center;font-weight:bold;height:12mm;min-height:12mm;max-height:12mm;">
            <th style="${td}width:11%;height:12mm;min-height:12mm;max-height:12mm;vertical-align:middle;">実施年月日<br><span style="font-weight:400">DATE</span></th>
            <th style="${td}width:12%;height:12mm;min-height:12mm;max-height:12mm;vertical-align:middle;">総飛行時間<br><span style="font-weight:400">TOTAL FLIGHT TIME</span></th>
            <th style="${td}height:12mm;min-height:12mm;max-height:12mm;vertical-align:middle;">点検、修理、改造及び整備の内容<br><span style="font-weight:400">DETAIL</span></th>
            <th style="${td}width:13%;height:12mm;min-height:12mm;max-height:12mm;vertical-align:middle;">実施理由<br><span style="font-weight:400">REASON</span></th>
            <th style="${td}width:12%;height:12mm;min-height:12mm;max-height:12mm;vertical-align:middle;">実施場所<br><span style="font-weight:400">PLACE</span></th>
            <th style="${td}width:12%;height:12mm;min-height:12mm;max-height:12mm;vertical-align:middle;">実施者<br><span style="font-weight:400">ENGINEER</span></th>
            <th style="${td}width:12%;height:12mm;min-height:12mm;max-height:12mm;vertical-align:middle;">備考<br><span style="font-weight:400">REMARKS</span></th>
          </tr>
        </thead>
        <tbody>${trs}</tbody>
      </table>

      <div style="font-size:${fs(10)};color:#000;margin-top:6px;line-height:1.45;flex-shrink:0;">
        ※前回の機体認証を受検するにあたり実施した点検整備以降の総飛行時間を記入する。
        機体認証を受けていない無人航空機は、点検整備作業を実施した時点での総飛行時間を記入するものとする。
      </div>
    </div>
  </div>`;
}
