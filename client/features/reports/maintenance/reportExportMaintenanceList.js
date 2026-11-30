import { createMaintenanceListPDFPage } from "./pdfTemplateMaintenanceList.js";
import { normalizeDronePart, parseDroneValue } from "../../shared/constants.js";
import { showToast } from "../../shared/toast.js";
import { showAlert } from "../../shared/alertModal.js";


function getDroneRegId(value = "") {
  const parsed = parseDroneValue(value);
  const sym = normalizeDronePart(parsed?.symbol);
  if (sym) return sym;
  const m = String(value || "").match(/JU[0-9A-Z]{6,}/i);
  return m ? String(m[0]).toUpperCase() : "";
}

// Cố định 8 dòng mỗi trang
const RECORDS_PER_PAGE = 8;

const PDF_PAGE = {
  selector: ".maintenance-pdf-page",
  width: 1050,
  height: 730,
  marginMm: 0,
};

async function exportMaintenancePdfBlob(idoc, iwin) {
  const pages = [...idoc.querySelectorAll(PDF_PAGE.selector)];
  if (!pages.length) throw new Error("PDF page not found");

  const JsPDF = iwin.jspdf?.jsPDF || window.jspdf?.jsPDF;
  if (!JsPDF) throw new Error("jsPDF not loaded");
  if (typeof iwin.html2pdf !== "function") throw new Error("html2pdf not loaded");

  const pdf = new JsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const { width, height, marginMm } = PDF_PAGE;
  const canvasOpts = {
    scale: 2,
    useCORS: true,
    scrollX: 0,
    scrollY: 0,
    backgroundColor: "#fff",
    windowWidth: width,
    windowHeight: height,
    width,
    height,
    x: 0,
    y: 0,
  };

  for (let i = 0; i < pages.length; i++) {
    const host = idoc.createElement("div");
    host.style.cssText = `width:${width}px;height:${height}px;overflow:hidden;background:#fff;`;
    const page = pages[i].cloneNode(true);
    page.style.margin = "0";
    page.style.width = `${width}px`;
    page.style.height = `${height}px`;
    host.appendChild(page);
    idoc.body.appendChild(host);

    try {
      await new Promise((r) => requestAnimationFrame(r));
      const worker = iwin
        .html2pdf()
        .set({
          margin: 0,
          html2canvas: canvasOpts,
          jsPDF: { unit: "mm", format: "a4", orientation: "landscape" },
        })
        .from(page);
      await worker.toCanvas();
      const canvas = (await worker.get("canvas")) || worker.prop?.canvas;
      if (!canvas?.width) throw new Error("Canvas capture failed");

      if (i > 0) pdf.addPage("a4", "landscape");
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      pdf.addImage(
        canvas,
        "JPEG",
        marginMm,
        marginMm,
        pageW - marginMm * 2,
        pageH - marginMm * 2
      );
    } finally {
      host.remove();
    }
  }

  return pdf.output("bloburl");
}

function chunkByPageHeight(records) {
  const pages = [];
  
  // Chia records thành các trang, mỗi trang 8 records
  for (let i = 0; i < records.length; i += RECORDS_PER_PAGE) {
    const pageRecords = records.slice(i, i + RECORDS_PER_PAGE);
    
    // Đảm bảo mỗi trang luôn có đủ 8 dòng (thêm dòng trống nếu cần)
    while (pageRecords.length < RECORDS_PER_PAGE) {
      pageRecords.push({
        regId: "",
        date: "",
        dateOriginal: "",
        total: "",
        detail: "",
        reason: "",
        place: "",
        engineer: "",
        remarks: "",
        isEmpty: true // Đánh dấu là dòng trống
      });
    }
    
    pages.push(pageRecords);
  }
  
  return pages;
}

// 🧩 HÀM CHÍNH XUẤT PDF
export function setupMaintenanceListExport() {
  const btn = document.getElementById("exportPDFRange");
  if (!btn) return;

  const normalize = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

  btn.addEventListener("click", (event) => {
    event.preventDefault();

    const droneSelect = document.getElementById("filterDrone");
    const drone = (droneSelect?.value || "").trim();
    const regId = getDroneRegId(drone) || "-";
    const start = document.getElementById("filterStart")?.value;
    const end = document.getElementById("filterEnd")?.value;

    if (!drone || !start || !end) {
      showAlert("ドローンと期間を指定してください。", "注意", "warning");
      return;
    }

    const originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "PDF作成中…";

    (async () => {
      let iframe;
      try {
        // Get token for authentication
        const token = (() => {
          try {
            return localStorage.getItem("token");
          } catch {
            return null;
          }
        })();

        if (!token) {
          showAlert("ログインしてください。", "注意", "warning");
          window.location.href = "/login";
          return;
        }

        const res = await fetch(
          `${API_URL}/api/maintenance/filter?drone=${encodeURIComponent(drone)}&start=${start}&end=${end}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );

        if (res.status === 401) {
          showToast("認証エラーが発生しました。再ログインしてください。", "error");
          window.location.href = "/login";
          return;
        }
        if (res.status === 403) {
          showAlert("この操作を実行する権限がありません", "注意", "warning");
          return;
        }
        if (!res.ok) {
          const errorText = await res.text();
          throw new Error(errorText || "データの取得に失敗しました");
        }
        const data = await res.json();
        const results = data.data || data; // ✅ hỗ trợ cả 2 format

        const needle = normalize(drone);
        const filtered = Array.isArray(results)
          ? results.filter((r) => normalize(r?.drone).includes(needle))
          : [];

        if (!Array.isArray(filtered) || !filtered.length) {
          showAlert("該当データがありません。", "注意", "warning");
          return;
        }

        const records = filtered.map((r) => ({
          regId: getDroneRegId(r.regId || r.drone || drone) || "-",
          date: new Date(r.date).toLocaleDateString("ja-JP"),
          dateOriginal: r.date, // Keep original date for sorting
          total: r.total || "",
          detail: r.detail || "",
          reason: r.reason || "",
          place: r.place || "",
          engineer: r.engineerName || r.Engineer?.fullName || r.engineer || "",
          remarks: r.remarks || "",
        }));

        // Sort records by date from oldest to newest (from past to present)
        records.sort((a, b) => {
          const dateA = new Date(a.dateOriginal || a.date).getTime();
          const dateB = new Date(b.dateOriginal || b.date).getTime();
          return dateA - dateB; // Ascending order: oldest first
        });

        const pages = chunkByPageHeight(records);
        const html = pages
          .map((rows, idx) =>
            createMaintenanceListPDFPage({
              regId,
              rows,
              isLast: idx === pages.length - 1,
              pageNumber: idx + 1,
            })
          )
          .join("");

        iframe = document.createElement("iframe");
        Object.assign(iframe.style, {
          position: "fixed",
          left: "-9999px",
          top: "0",
          width: "1200px",
          height: "800px",
          border: "0",
          opacity: "0",
        });
        document.body.appendChild(iframe);

        iframe.srcdoc = `
          <!DOCTYPE html>
          <html><head><meta charset="utf-8">
          <script src="https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js"></script>
          <style>
            @media print { * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
            html, body { background: #fff; color: #000; margin: 0; padding: 0;
              font-family: 'Times New Roman','Yu Gothic','Meiryo',sans-serif; }
            .maintenance-pdf-page { margin: 0 !important; page-break-after: auto !important; }
          </style>
          </head><body>${html}</body></html>
        `;

        await new Promise((resolve) => iframe.addEventListener("load", resolve, { once: true }));
        const iwin = iframe.contentWindow;
        const idoc = iframe.contentDocument;

        await new Promise((resolve) => {
          const check = () => (iwin?.html2pdf ? resolve() : setTimeout(check, 100));
          check();
        });

        const blobUrl = await exportMaintenancePdfBlob(idoc, iwin);

        // Try new tab first (desktop). If blocked (common on iOS after async), fall back to same-tab navigation.
        const win = window.open(blobUrl, "_blank");
        if (!win) window.location.href = blobUrl;
      } catch (err) {
        console.error("❌ Export list error:", err);
        showToast("PDF出力中にエラーが発生しました。", "error");
      } finally {
        if (iframe) iframe.remove();
        btn.disabled = false;
        btn.textContent = originalText;
      }
    })();
  });
}

// 🧩 HÀM XUẤT CSV
export function setupMaintenanceListCSVExport() {
  const btn = document.getElementById("exportCSVRange");
  if (!btn) return;

  const normalize = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

  // Helper function to escape CSV values
  function escapeCSV(value) {
    if (value == null || value === undefined) return "";
    const str = String(value);
    // If contains comma, newline, or quote, wrap in quotes and escape quotes
    if (str.includes(",") || str.includes("\n") || str.includes('"')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  // Helper to add padding to headers for wider columns in Excel
  const padHeader = (text, minLength = 20) => {
    const padding = " ".repeat(Math.max(0, minLength - text.length));
    return text + padding;
  };

  btn.addEventListener("click", async (event) => {
    event.preventDefault();

    const droneSelect = document.getElementById("filterDrone");
    const drone = (droneSelect?.value || "").trim();
    const regId = getDroneRegId(drone) || "-";
    const start = document.getElementById("filterStart")?.value;
    const end = document.getElementById("filterEnd")?.value;

    if (!drone || !start || !end) {
      showAlert("ドローンと期間を指定してください。", "注意", "warning");
      return;
    }

    const originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "CSV作成中…";

    try {
      // Get token for authentication
      const token = (() => {
        try {
          return localStorage.getItem("token");
        } catch {
          return null;
        }
      })();

      if (!token) {
        showAlert("ログインしてください。", "注意", "warning");
        window.location.href = "/login";
        return;
      }

      const res = await fetch(
        `${API_URL}/api/maintenance/filter?drone=${encodeURIComponent(drone)}&start=${start}&end=${end}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (res.status === 401) {
        showToast("認証エラーが発生しました。再ログインしてください。", "error");
        window.location.href = "/login";
        return;
      }
      if (res.status === 403) {
        showAlert("この操作を実行する権限がありません", "注意", "warning");
        return;
      }
      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(errorText || "データの取得に失敗しました");
      }
      const data = await res.json();
      const results = data.data || data; // ✅ hỗ trợ cả 2 format

      const needle = normalize(drone);
      const filtered = Array.isArray(results)
        ? results.filter((r) => normalize(r?.drone).includes(needle))
        : [];

      if (!Array.isArray(filtered) || !filtered.length) {
        showAlert("該当データがありません。", "注意", "warning");
        return;
      }

      const records = filtered.map((r) => ({
        regId: getDroneRegId(r.regId || r.drone || drone) || "-",
        date: new Date(r.date).toLocaleDateString("ja-JP"),
        dateOriginal: r.date, // Keep original date for sorting
        total: r.total || "",
        detail: r.detail || "",
        reason: r.reason || "",
        place: r.place || "",
        engineer: r.engineerName || r.Engineer?.fullName || r.engineer || "",
        remarks: r.remarks || "",
      }));

      // Sort records by date from oldest to newest (from past to present)
      records.sort((a, b) => {
        const dateA = new Date(a.dateOriginal || a.date).getTime();
        const dateB = new Date(b.dateOriginal || b.date).getTime();
        return dateA - dateB; // Ascending order: oldest first
      });

      // Build CSV content
      const csvRows = [];

      // CSV Header (Japanese and English) with padding for wider columns
      csvRows.push([
        padHeader("実施年月日 / DATE", 65),
        padHeader("総飛行時間 / TOTAL FLIGHT TIME", 70),
        padHeader("点検、修理、改造及び整備の内容 / DETAIL", 80),
        padHeader("実施理由 / REASON", 65),
        padHeader("実施場所 / PLACE", 65),
        padHeader("実施者 / ENGINEER", 65),
        padHeader("備考 / REMARKS", 70)
      ].map(escapeCSV).join(","));

      // CSV Data rows
      records.forEach((r) => {
        csvRows.push([
          r.date || "",
          r.total || "",
          r.detail || "",
          r.reason || "",
          r.place || "",
          r.engineer || "",
          r.remarks || ""
        ].map(escapeCSV).join(","));
      });

      const csvContent = csvRows.join("\n");
      
      // Add BOM for Excel UTF-8 support
      const BOM = "\uFEFF";
      const blob = new Blob([BOM + csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `UAS_Maintenance_${regId}_${start}_${end}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

    } catch (err) {
      console.error("❌ CSV export error:", err);
      showToast("CSV出力中にエラーが発生しました。", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  });
}
