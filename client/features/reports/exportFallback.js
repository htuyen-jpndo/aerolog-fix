// features/reports/exportFallback.js
import { fillMissingItems } from "./checklistUtils.js";

export async function exportInspectionWithJSPDFMulti({ filename, regId, flights }) {
  const { jsPDF } = window.jspdf || {};
  if (!jsPDF || !window.jspdf?.jsPDF?.API?.autoTable) throw new Error("jsPDF or autoTable not loaded");

  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const marginL = 12, marginT = 12;

  flights.forEach((f, i) => {
    if (i > 0) doc.addPage();

    const date = f.date || new Date().toLocaleDateString("ja-JP");
    const inspector = f.inspector || "未入力";
    // Ưu tiên: dùng checklistRemarks từ API response (từ checklist.js)
    // KHÔNG extract từ pre array vì pre.remarks là data cũ/test data
    const checklistRemarks = Array.isArray(f.checklistRemarks) ? f.checklistRemarks : [];
    
    // Extract raw checks với status (format mới: {item, status} hoặc format cũ: string)
    const rawChecks = [];
    // Format mới: preFlightChecks là array of {item, status}
    if (Array.isArray(f.preFlightChecks)) {
      f.preFlightChecks.forEach(c => {
        if (typeof c === "object" && c.item) {
          rawChecks.push({ item: c.item, status: c.status || "normal" });
        } else if (typeof c === "string") {
          // Format cũ: backward compatibility
          rawChecks.push(c);
        }
      });
    }
    // Format cũ: pre array
    if (Array.isArray(f.pre)) {
      f.pre.forEach(p => {
        if (typeof p === "string") {
          rawChecks.push(p);
        } else if (p?.item) {
          rawChecks.push({ item: p.item, status: p.status || "abnormal" });
        }
      });
    }
    
    const checks = fillMissingItems(rawChecks, checklistRemarks);

    // Header
    doc.setFont("Times", "normal"); doc.setFontSize(10);
    doc.text("（様式２）日常点検記録", marginL, marginT);

    const headerY = marginT + 6; const regBoxW = 80; const regBoxH = 22;
    doc.setLineWidth(0.2);
    doc.rect(marginL, headerY, regBoxW, regBoxH);
    doc.setFontSize(11);
    doc.text("無人航空機の登録記号", marginL + regBoxW/2, headerY + 7, { align: "center" });
    doc.setFontSize(10);
    doc.text("REGISTRATION ID OF UAS", marginL + regBoxW/2, headerY + 13, { align: "center" });
    doc.setFont("Times", "bold");
    doc.setFontSize(12);
    doc.text(String(regId || "-"), marginL + regBoxW/2, headerY + 19, { align: "center" });

    doc.setFont("Times", "bold");
    doc.setFontSize(16);
    doc.text("無人航空機の日常点検記録", pageW/2, headerY + 10, { align: "center" });
    doc.text("DAILY INSPECTION RECORD OF UAS", pageW/2, headerY + 18, { align: "center" });

    doc.setFont("Times", "normal");
    doc.setFontSize(10);
    doc.text("(NR.    )", pageW - marginL, headerY + 6, { align: "right" });

    // Meta
    const metaStartY = headerY + regBoxH + 6;
    doc.autoTable({
      startY: metaStartY,
      styles: { fontSize: 10, cellPadding: 3 },
      headStyles: { fillColor: [247, 247, 247] },
      tableWidth: pageW - marginL*2,
      head: [[ "Date", "", "Inspector", "" ]],
      body: [[ String(date || ""), "", String(inspector || "未入力"), "" ]],
      columnStyles: { 0: { cellWidth: 30 }, 1: { cellWidth: 80 }, 2: { cellWidth: 30 }, 3: { cellWidth: 'auto' } },
      margin: { left: marginL, right: marginL }
    });

    // Helper function to convert status to Japanese format
    function formatStatus(status) {
      if (!status || status === "-") {
        return "正常";
      }
      const statusStr = String(status).trim().toUpperCase();
      if (statusStr === "OK" || statusStr === "正常") {
        return "正常";
      }
      return "異常";
    }

    // Lấy checklistNotes cho NOTES (từ checklist.html)
    const checklistNotes = (f.checklistNotes !== null && f.checklistNotes !== undefined && String(f.checklistNotes).trim()) 
      ? String(f.checklistNotes).trim() 
      : "";

    // Tạo map để tra cứu remarks nhanh
    const remarksMap = new Map();
    if (Array.isArray(checklistRemarks)) {
      checklistRemarks.forEach(({ item, remarks }) => {
        if (item && remarks && String(remarks).trim()) {
          const normalizedItem = String(item).replace(/　+/g, " ").replace(/\s+/g, " ").trim();
          if (normalizedItem) {
            remarksMap.set(normalizedItem, String(remarks).trim());
          }
        }
      });
    }

    // Table checks
    const body = checks.map(c => {
      const statusFormatted = formatStatus(c.status);
      
      // Helper function to normalize item for matching
      const normalize = (item) => String(item || "")
        .replace(/　+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      
      const normalizedItem = normalize(c.item);
      const checklistRemark = remarksMap.get(normalizedItem);
      
      // Cột REMARKS chỉ hiển thị checklistRemarks từ checklist.js
      // KHÔNG dùng flightSquawk từ postLanding.html
      let remarksValue = "";
      if (checklistRemark) {
        remarksValue = checklistRemark;
      }
      // Nếu không có checklist remark, để trống (không dùng flightSquawk)
      
      return [
        String(c.item || ""),
        statusFormatted,
        remarksValue,
      ];
    });

    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 6,
      styles: { fontSize: 10, cellPadding: 3 },
      headStyles: { fillColor: [247, 247, 247] },
      tableWidth: pageW - marginL*2,
      head: [[ "点検項目 / INSPECTION ITEMS", "結果 / RESULT", "備考 / REMARKS" ]],
      body,
      columnStyles: { 0: { cellWidth: 'auto' }, 1: { cellWidth: 40, halign: 'center' }, 2: { cellWidth: 90 } },
      margin: { left: marginL, right: marginL }
    });

    // Notes - chỉ hiển thị checklistNotes từ checklist.html
    // KHÔNG dùng landingComment từ postLanding.html
    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 6,
      styles: { fontSize: 10, cellPadding: 3 },
      headStyles: { fillColor: [247, 247, 247] },
      tableWidth: pageW - marginL*2,
      head: [[ "特記事項 / NOTES", "" ]],
      body: [[ checklistNotes || "", "" ]],
      columnStyles: { 0: { cellWidth: 40 }, 1: { cellWidth: 'auto' } },
      margin: { left: marginL, right: marginL }
    });

    // Footer
    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 6,
      styles: { fontSize: 10, cellPadding: 3 },
      headStyles: { fillColor: [247, 247, 247] },
      tableWidth: pageW - marginL*2,
      head: [[ "実施場所 / PLACE", "", "実施年月日 / DATE", String(date || ""), "実施者 / INSPECTOR", String(inspector || "未入力") ]],
      body: [],
      columnStyles: {
        0: { cellWidth: 35 },
        1: { cellWidth: 80 },
        2: { cellWidth: 38 },
        3: { cellWidth: 35 },
        4: { cellWidth: 42 },
        5: { cellWidth: 'auto' },
      },
      margin: { left: marginL, right: marginL }
    });
  });

  doc.save(filename || "inspection.pdf");
}
