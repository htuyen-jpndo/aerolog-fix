// 📄 pdfTemplateMaintenance.js (bản FIX)
const FONT_SCALE = 1.2;
const fs = (px) => `${(px * FONT_SCALE).toFixed(1)}px`;

export function createMaintenancePDFPage({ regId = "-", rows = [], isLast = true, pageNumber = 1 }) {
  const B = "0.4px solid #000";
  const td = `
    border:${B};
    padding:3px 5px;
    font-size:${fs(10.5)};
    line-height:1.35;
    color:#000;
  `;

  const trs = rows.map(r => `
    <tr>
      <td style="${td};text-align:center;">${r.date || ""}</td>
      <td style="${td};text-align:center;">${r.total || ""}</td>
      <td style="${td};">${r.detail || ""}</td>
      <td style="${td};">${r.reason || ""}</td>
      <td style="${td};text-align:center;">${r.place || ""}</td>
      <td style="${td};text-align:center;">${r.engineer || ""}</td>
      <td style="${td};">${r.remarks || ""}</td>
    </tr>
  `).join("");

  return `
<div style="
  width: 1047px;              
  height: 794px;            
  padding: 0 38px;          
  margin: 0 auto;
  background:#fff;
  color:#000;
  font-family:'Times New Roman','Yu Gothic','Meiryo',sans-serif;
  box-sizing:border-box;
  page-break-after:${isLast ? "avoid" : "always"};
">

    <!-- Header -->
    <div style="display:flex;justify-content:space-between;align-items:center;padding:2px 0 6px;">
      <div style="font-size:${fs(11)};">（様式３）点検整備記録</div>
    </div>

    <!-- Title block -->
    <div style="display:flex;align-items:center;padding:2px 0 8px;">
      <div style="display:flex;border:${B};min-width:65mm;">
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

      <div style="width:120px;text-align:right;font-size:${fs(11)};">
        (NR.&nbsp;${pageNumber})
      </div>
    </div>

    <!-- Table -->
    <div style="padding:2px 0;">
      <table style="border-collapse:collapse;width:100%;table-layout:fixed;">
        <thead>
          <tr style="background:#f5f5f5;text-align:center;font-weight:bold;">
            <th style="${td};width:11%;">実施年月日<br><span style="font-weight:400">DATE</span></th>
            <th style="${td};width:12%;">総飛行時間<br><span style="font-weight:400">TOTAL FLIGHT TIME</span></th>
            <th style="${td};">点検、修理、改造及び整備の内容<br><span style="font-weight:400">DETAIL</span></th>
            <th style="${td};width:13%;">実施理由<br><span style="font-weight:400">REASON</span></th>
            <th style="${td};width:12%;">実施場所<br><span style="font-weight:400">PLACE</span></th>
            <th style="${td};width:12%;">実施者<br><span style="font-weight:400">ENGINEER</span></th>
            <th style="${td};width:12%;">備考<br><span style="font-weight:400">REMARKS</span></th>
          </tr>
        </thead>
        <tbody>${trs}</tbody>
      </table>

      <!-- Footnote -->
      <div style="font-size:${fs(10)};color:#000;margin-top:6px;line-height:1.45;">
        ※前回の機体認証を受検するにあたり実施した点検整備以降の総飛行時間を記入する。
        機体認証を受けていない無人航空機は、点検整備作業を実施した時点での総飛行時間を記入するものとする。
      </div>
    </div>

  </div>`;
}
