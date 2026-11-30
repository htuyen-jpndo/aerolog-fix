export function createPDFTemplate({
  date, pilot, purpose, loc, off, on, time,
  segments = [],
  totalFlightTime = "",
  incidentDate, squawk, actionDate, actionTaken,
  confirmer, droneCode, flightSafety
}) {

  const segList = Array.isArray(segments) ? segments : [];
  const offNotes = segList.length
    ? segList
        .map((s) => `${s.index ?? ""}回目 ${s.off || ""}`)
        .join("<br>")
    : "";

  const onNotes = segList.length
    ? segList
        .map((s) => `${s.index ?? ""}回目 ${s.on || ""}`)
        .join("<br>")
    : "";

  const durNotes = segList.length
    ? segList
        .map((s) => `${s.index ?? ""}回目 ${s.duration || ""}`)
        .join("<br>")
    : "";

  const offCellHtml = offNotes
    ? `<div style="text-align:center; padding:2px 3px; line-height:1.35;">${offNotes}</div>`
    : (off || "");

  const onCellHtml = onNotes
    ? `<div style="text-align:center; padding:2px 3px; line-height:1.35;">${onNotes}</div>`
    : (on || "");

  const flightTimeCellHtml = durNotes
    ? `<div style="text-align:left; padding:2px 3px;">${durNotes}</div>`
    : (time || "");

  const totalTimeCell = (totalFlightTime || time || "");

  return `
<!-- WRAPPER TO CENTER CONTENT -->
<div style="width:100%; display:flex; justify-content:center;">
  <div id="journeyLog" style="width:1050px; font-family:'Times New Roman','Yu Gothic','Meiryo',sans-serif;">
    <div style="display:flex; justify-content:space-between; font-size:11px;">
      <div>（様式1）飛行記録</div>
    </div>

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

      <div class="header-title" style="font-weight:bold; font-size:20px; margin-left:10%;">
        <div>無人航空機の飛行記録</div>
        <div>JOURNEY LOG OF UAS</div>
      </div>

      <div class="registration-note" style="font-size:11px; color:#555; position:absolute; bottom:5px; right:0; margin-right:10px;">(NR.  )</div>
    </div>

    <!-- FLIGHT TABLE -->
    <table style="border-collapse:collapse; width:100%; margin-top:6px; table-layout:fixed; font-size:11px;">
      <tr style="text-align:center;">
        <th style="border:0.5px solid #000; background:#f0f0f0; width:6%;  padding:2px 0;">飛行年月日<br><span style="font-size:11px;">FLIGHT DATE</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:8%;  padding:2px 0;">飛行させた者の氏名<br><span style="font-size:11px;">NAME OF PILOT</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:8%;  padding:2px 0;">飛行概要<br><span style="font-size:11px;">NATURE OF FLIGHT</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:15%; padding:2px 0;">離陸場所<br><span style="font-size:11px;">FROM</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:15%; padding:2px 0;">着陸場所<br><span style="font-size:11px;">TO</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:11%; padding:2px 0;">離陸時刻<br><span style="font-size:11px;">OFF TIME</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:11%; padding:2px 0;">着陸時刻<br><span style="font-size:11px;">ON TIME</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:9%;  padding:2px 0;">飛行時間<br><span style="font-size:11px;">FLIGHT TIME</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:7%;  padding:2px 0;">総飛行時間<br><span style="font-size:11px;">TOTAL FLIGHT TIME</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:10%; padding:2px 0;">飛行の安全に影響のあった事項<br><span style="font-size:11px;">MATTERS AFFECTED FLIGHT SAFETY</span></th>
      </tr>

      <tr style="text-align:center;">
        <td style="border:0.5px solid #000;">${date}</td>
        <td style="border:0.5px solid #000;">${pilot}</td>
        <td style="border:0.5px solid #000;">${purpose}</td>
        <td style="border:0.5px solid #000;">${loc}</td>
        <td style="border:0.5px solid #000;">${loc}</td>
        <td style="border:0.5px solid #000;">${offCellHtml}</td>
        <td style="border:0.5px solid #000;">${onCellHtml}</td>
        <td style="border:0.5px solid #000;">${flightTimeCellHtml}</td>
        <td style="border:0.5px solid #000;">${totalTimeCell}</td>
        <td style="border:0.5px solid #000;">${flightSafety}</td>
      </tr>
    </table>

    <!-- REPORT TABLE -->
    <table style="border-collapse:collapse; width:100%; margin-top:6px; table-layout:fixed; font-size:11px;">
      <tr style="text-align:center;">
        <th style="border:0.5px solid #000; background:#f0f0f0; width:5%; text-align:center; vertical-align:middle;" rowspan="6">
          <div style="margin-bottom:5px;">
            記<br>事<br><span style="font-size:9px; line-height:1.2;">R<br>E<br>P<br>O<br>R<br>T</span>
          </div>
        </th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:12%;">発生年月日<br><span>SQUAWK DATE</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:30%;">不具合事項<br><span>FLIGHT SQUAWK</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:12%;">処置年月日<br><span>ACTION DATE</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:30%;">処置その他<br><span>CORRECTIVE ACTION</span></th>
        <th style="border:0.5px solid #000; background:#f0f0f0; width:18%;">確認者<br><span>CONFIRMER</span></th>
      </tr>

      <tr style="text-align:center;">
        <td style="border:0.5px solid #000; padding:4px;">${incidentDate}</td>
        <td style="border:0.5px solid #000; padding:4px;">${squawk}</td>
        <td style="border:0.5px solid #000; padding:4px;">${actionDate}</td>
        <td style="border:0.5px solid #000; padding:4px;">${actionTaken}</td>
        <td style="border:0.5px solid #000; padding:4px;">${confirmer}</td>
      </tr>
    </table>
  </div>
</div>
  `;
}
