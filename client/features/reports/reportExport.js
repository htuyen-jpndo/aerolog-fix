// features/reports/reportExport.js
import { normalizeDronePart, parseDroneValue } from "../shared/constants.js";
import { createInspectionPDFTemplate } from "./flightReport/template2/pdfTemplateInspection.js";
import { exportInspectionWithJSPDFMulti } from "./exportFallback.js";
import { createPDFTemplateListHTML } from "./flightReport/template1/pdfTemplateList.js";
import { fillMissingItems, ALL_ITEMS, normalize } from "./checklistUtils.js";
import { showToast } from "../shared/toast.js";
import { showAlert } from "../shared/alertModal.js";

function getDroneRegId(value = "") {
  const parsed = parseDroneValue(value);
  const sym = normalizeDronePart(parsed?.symbol);
  if (sym) return sym;
  const m = String(value || "").match(/JU[0-9A-Z]{6,}/i);
  return m ? String(m[0]).toUpperCase() : "";
}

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

export function getPilotDisplayName(flight) {
  return flight?.pilotName || flight?.Pilot?.fullName || flight?.pilot || flight?.User?.name || flight?.user?.name || "";
}

function normalizeInspectorName(value) {
  if (!value) return "";
  const parts = String(value)
    .split(/[、,]/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts[0] || String(value).trim();
}

function resolveInspectorName(flight, aggregatedInspector) {
  if (flight) {
    return normalizeInspectorName(getPilotDisplayName(flight) || flight?.inspector || "");
  }
  return normalizeInspectorName(aggregatedInspector || "");
}

/* ---------------------------------------------------
   MOBILE CHECK
--------------------------------------------------- */
function isMobileDevice() {
  return (
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent
    ) || window.innerWidth < 900
  );
}

/* ---------------------------------------------------
   MULTIPAGE PDF — per-page canvas + jsPDF merge (様式1 & 様式2)
--------------------------------------------------- */
const PDF_EXPORT_CONFIG = {
  flightList: {
    pageSelector: ".page-container",
    width: 1050,
    height: 730,
    marginMm: 5,
  },
  inspection: {
    pageSelector: ".pdf-page",
    width: 980,
    height: 730,
    marginMm: 5,
  },
};

const PDF_EXPORT_SANDBOX_ID = "pdf-export-sandbox";
const PDF_EXPORT_HOST_CLASS = "pdf-export-page-host";

function getJsPDFConstructor() {
  return window.jspdf?.jsPDF || window.jsPDF || null;
}

function getHtml2Canvas() {
  return typeof html2canvas === "function"
    ? html2canvas
    : typeof window.html2canvas === "function"
      ? window.html2canvas
      : null;
}

function getPdfHtml2CanvasOpts(config) {
  return {
    scale: 2,
    useCORS: true,
    scrollX: 0,
    scrollY: 0,
    backgroundColor: "#ffffff",
    windowWidth: config.width,
    windowHeight: config.height,
  };
}

function setExportButtonState(button, isExporting, loadingText = "") {
  if (!button) return;
  if (!button.dataset.originalText) {
    button.dataset.originalText = button.textContent || "";
  }
  if (isExporting) {
    button.disabled = true;
    if (loadingText) button.textContent = loadingText;
    return;
  }
  button.disabled = false;
  button.textContent = button.dataset.originalText || button.textContent || "";
}

function cleanupPdfExportSandbox() {
  document.getElementById(PDF_EXPORT_SANDBOX_ID)?.remove();
  document.querySelectorAll(`.${PDF_EXPORT_HOST_CLASS}`).forEach((el) => el.remove());
}

function getPdfExportSandbox(config) {
  let sandbox = document.getElementById(PDF_EXPORT_SANDBOX_ID);
  if (!sandbox) {
    sandbox = document.createElement("div");
    sandbox.id = PDF_EXPORT_SANDBOX_ID;
    sandbox.setAttribute("aria-hidden", "true");
    sandbox.style.cssText = `position:fixed;left:-20000px;top:0;width:${config.width}px;pointer-events:none;z-index:-1;overflow:hidden;`;
    document.body.appendChild(sandbox);
  }
  return sandbox;
}

function mountPdfPageHost(pageNode, config) {
  const host = document.createElement("div");
  host.className = PDF_EXPORT_HOST_CLASS;
  host.style.cssText = `width:${config.width}px;height:${config.height}px;max-width:${config.width}px;background:#fff;overflow:hidden;`;
  const page = pageNode.cloneNode(true);
  page.style.margin = "0";
  page.style.width = `${config.width}px`;
  page.style.height = `${config.height}px`;
  page.style.pageBreakAfter = "auto";
  page.style.breakAfter = "auto";
  host.appendChild(page);
  getPdfExportSandbox(config).appendChild(host);
  return host;
}

async function capturePdfPageCanvas(hostEl, config) {
  window.scrollTo(0, 0);
  const baseOpts = getPdfHtml2CanvasOpts(config);
  const captureOpts = {
    ...baseOpts,
    width: config.width,
    height: config.height,
    x: 0,
    y: 0,
  };

  const h2c = getHtml2Canvas();
  if (h2c) {
    return h2c(hostEl, captureOpts);
  }

  const worker = html2pdf()
    .set({
      margin: 0,
      html2canvas: captureOpts,
      jsPDF: { unit: "mm", format: "a4", orientation: "landscape" },
    })
    .from(hostEl.firstElementChild || hostEl);
  await worker.toCanvas();
  const canvas = (await worker.get("canvas")) || worker.prop?.canvas;
  if (!canvas) throw new Error("Canvas capture failed");
  return canvas;
}

function addCanvasToPdf(pdf, canvas, marginMm) {
  if (!canvas?.width || !canvas?.height) {
    throw new Error("Empty page canvas");
  }

  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const x = marginMm;
  const y = marginMm;
  const w = pageW - marginMm * 2;
  const h = pageH - marginMm * 2;
  pdf.addImage(canvas, "JPEG", x, y, w, h);
}

async function exportMultipagePdf(element, filename, configKey) {
  const config = PDF_EXPORT_CONFIG[configKey];
  if (!config) throw new Error(`Unknown PDF config: ${configKey}`);

  const pages = [...element.querySelectorAll(config.pageSelector)];
  const targets = pages.length > 0 ? pages : [element];
  const JsPDF = getJsPDFConstructor();

  if (!JsPDF || typeof html2pdf !== "function") {
    throw new Error("PDF libraries not loaded");
  }

  if (targets.length === 1 && !getHtml2Canvas()) {
    await html2pdf()
      .set({
        margin: config.marginMm,
        filename,
        html2canvas: getPdfHtml2CanvasOpts(config),
        jsPDF: { unit: "mm", format: "a4", orientation: "landscape" },
      })
      .from(targets[0])
      .save();
    return;
  }

  cleanupPdfExportSandbox();
  const pdf = new JsPDF({ unit: "mm", format: "a4", orientation: "landscape" });

  try {
    for (let i = 0; i < targets.length; i++) {
      const host = mountPdfPageHost(targets[i], config);
      try {
        if (document.fonts?.ready) await document.fonts.ready;
        await new Promise((r) => requestAnimationFrame(r));

        if (!host.firstElementChild) throw new Error("Page element missing");

        const canvas = await capturePdfPageCanvas(host, config);
        if (i > 0) pdf.addPage("a4", "landscape");
        addCanvasToPdf(pdf, canvas, config.marginMm);
      } finally {
        host.remove();
      }
    }

    pdf.save(filename);
  } finally {
    cleanupPdfExportSandbox();
  }
}

/**
 * PDF merge inside iframe — shared by 様式1 & 様式2 (same as maintenance list export).
 */
async function exportPdfPagesInIframe(idoc, iwin, filename, config) {
  const pages = [...idoc.querySelectorAll(config.pageSelector)];
  if (!pages.length) throw new Error("PDF page not found");

  const JsPDF = iwin.jspdf?.jsPDF || window.jspdf?.jsPDF;
  if (!JsPDF) throw new Error("jsPDF not loaded");
  if (typeof iwin.html2pdf !== "function") throw new Error("html2pdf not loaded");

  const pdf = new JsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const { width, height, marginMm } = config;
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

  pdf.save(filename);
}

async function exportPdfViaIframe(element, filename, configKey, pageCss = "") {
  const config = PDF_EXPORT_CONFIG[configKey];
  if (!config) throw new Error(`Unknown PDF config: ${configKey}`);

  const html = element?.innerHTML || "";
  if (!html.trim()) throw new Error("PDF template is empty");
  if (!element.querySelector(config.pageSelector)) throw new Error("PDF page not found");

  const iframe = document.createElement("iframe");
  Object.assign(iframe.style, {
    position: "fixed",
    left: "-9999px",
    top: "0",
    width: `${config.width + 150}px`,
    height: `${config.height + 100}px`,
    border: "0",
    opacity: "0",
    pointerEvents: "none",
  });
  document.body.appendChild(iframe);

  try {
    iframe.srcdoc = `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8">
<script src="https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js"></script>
<style>
  @media print { * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
    color: #000;
    font-family: 'Times New Roman','Yu Gothic','Meiryo',sans-serif;
  }
  ${pageCss}
  table { border-collapse: collapse; }
  th, td { border: 0.5px solid #000; }
</style>
</head><body></body></html>`;

    await new Promise((resolve, reject) => {
      iframe.addEventListener("load", resolve, { once: true });
      iframe.addEventListener("error", reject, { once: true });
    });

    const iwin = iframe.contentWindow;
    const idoc = iframe.contentDocument;
    if (!iwin || !idoc) throw new Error("PDF iframe not ready");

    idoc.body.innerHTML = html;

    await new Promise((resolve, reject) => {
      const start = Date.now();
      const check = () => {
        if (iwin.html2pdf) return resolve();
        if (Date.now() - start > 12000) {
          return reject(new Error("html2pdf not loaded"));
        }
        setTimeout(check, 100);
      };
      check();
    });

    await exportPdfPagesInIframe(idoc, iwin, filename, config);
  } finally {
    iframe.remove();
    cleanupPdfExportSandbox();
  }
}

async function exportFlightListPdf(element, filename) {
  const config = PDF_EXPORT_CONFIG.flightList;
  return exportPdfViaIframe(
    element,
    filename,
    "flightList",
    `#journeyLog { width: ${config.width}px; }
     .page-container { margin: 0 !important; page-break-after: auto !important; }`
  );
}

async function exportInspectionPdf(element, filename) {
  const config = PDF_EXPORT_CONFIG.inspection;
  return exportPdfViaIframe(
    element,
    filename,
    "inspection",
    `.pdf-page { margin: 0 !important; page-break-after: auto !important; }`
  );
}

/* ---------------------------------------------------
   MOBILE EXPORT — FLIGHT LIST WITH html2pdf
--------------------------------------------------- */
async function exportFlightListMobileHTML({ flights, droneCode, start, end }) {
  const html = createPDFTemplateListHTML({ flights, droneCode });

  const el = document.createElement("div");
  el.innerHTML = html;
  el.style.width = "1050px";
  el.style.background = "#fff";

  if (document.fonts?.ready) await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(r));

  try {
    await exportFlightListPdf(
      el,
      `UAS_FlightRecords_${droneCode}_${start}_${end}.pdf`
    );
  } finally {
    cleanupPdfExportSandbox();
  }
}


/* ---------------------------------------------------
   EXPORT 様式2 — 日常点検記録
--------------------------------------------------- */
export async function setupReportExport() {
  const btn = document.getElementById("exportForm2");
  if (!btn) return;

  // Admin: show user selector and load users
  const { isAdmin } = await import("../shared/adminUtils.js");
  const userRow = document.getElementById("reportUser2Row");
  const userSelect = document.getElementById("reportUser2");
  if (userRow && userSelect && (await isAdmin())) {
    userRow.style.display = "";
    try {
      const token = getToken();
      if (token) {
        const res = await fetch(`${API_URL}/api/user/users`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok) {
          const users = await res.json();
          (Array.isArray(users) ? users : []).forEach((u) => {
            const id = u.id || u._id;
            const name = u.name || u.email || id || "";
            if (id) {
              const opt = document.createElement("option");
              opt.value = id;
              opt.textContent = name;
              userSelect.appendChild(opt);
            }
          });
        }
      }
    } catch (e) {
      console.warn("Failed to load users for admin:", e);
    }
  }

  btn.addEventListener("click", async () => {
    const drone = document.getElementById("reportDrone2").value;
    const start = document.getElementById("startDate2").value;
    const end = document.getElementById("endDate2").value;

    if (!drone || !start || !end) {
      showAlert("機体と期間を指定してください。", "注意", "warning");
      return;
    }

    let container;
    let data;
    setExportButtonState(btn, true, "PDF出力中…");

    try {
      const token = getToken();
      const userId = (document.getElementById("reportUser2")?.value || "").trim();

      let url = `${API_URL}/api/inspections?drone=${encodeURIComponent(
        drone
      )}&start=${start}&end=${end}`;
      if (userId) {
        url += `&userId=${encodeURIComponent(userId)}`;
      }

      // Thêm Authorization header để tránh lỗi 401 Unauthorized
      const headers = {};
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch(url, { headers });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          showToast("認証エラーが発生しました。再ログインしてください。", "error");
          window.location.href = "/login";
          return;
        }
        throw new Error("サーバーからデータを取得できません。");
      }

      data = await res.json();
      let flights = Array.isArray(data?.flights) ? data.flights : [];
      
      
      const regId = getDroneRegId(drone) || "-";
      
      // ---------------------
      // Mobile: use the same multipage PDF logic as PC.
      // iOS/Safari may truncate to only the first page if we force a single-page template.
      // ---------------------
      if (false && isMobileDevice()) {
        // Lấy landingComment (dòng 17-19) và flightSquawk (dòng 22-24) từ flight đầu tiên - fallback
        let landingComment = "";
        let flightSquawk = "";
        let checklistRemarks = [];
        let checklistNotes = "";
        
        if (flights.length > 0) {
          const rawLandingComment = flights[0].postLanding?.comment ?? flights[0].postLanding?.landingComment ?? null;
          landingComment = (rawLandingComment !== null && rawLandingComment !== undefined && String(rawLandingComment).trim()) 
            ? String(rawLandingComment).trim() 
            : "";
          
          const rawFlightSquawk = flights[0].postLanding?.flightSquawk ?? flights[0].flightSquawk ?? null;
          flightSquawk = (rawFlightSquawk !== null && rawFlightSquawk !== undefined && String(rawFlightSquawk).trim()) 
            ? String(rawFlightSquawk).trim() 
            : "";
          
          // Lấy checklistRemarks và checklistNotes từ flight đầu tiên
          checklistRemarks = Array.isArray(flights[0].checklistRemarks) ? flights[0].checklistRemarks : [];
          checklistNotes = (flights[0].checklistNotes !== null && flights[0].checklistNotes !== undefined && String(flights[0].checklistNotes).trim()) 
            ? String(flights[0].checklistNotes).trim() 
            : "";
        }
        
        const html = createInspectionPDFTemplate({
          date: new Date().toLocaleDateString("ja-JP"),
          droneCode: regId,
          inspector: resolveInspectorName(null, data?.aggregated?.inspector) || "未入力",
          place: "",
          checks: (() => {
            let allChecklistRemarks = Array.isArray(checklistRemarks) ? checklistRemarks : [];
            if (flights.length) {
              // Merge checklistRemarks từ tất cả flights
              flights.forEach(f => {
                if (Array.isArray(f.checklistRemarks)) {
                  allChecklistRemarks = [...allChecklistRemarks, ...f.checklistRemarks];
                }
              });
            }
            
            // Extract raw checks với status (format mới: {item, status} hoặc format cũ: string)
            const rawChecks = flights.length
              ? flights.flatMap(f => {
                  const checks = [];
                  // Format mới: preFlightChecks là array of {item, status}
                  if (Array.isArray(f.preFlightChecks)) {
                    f.preFlightChecks.forEach(c => {
                      if (typeof c === "object" && c.item) {
                        checks.push({ item: c.item, status: c.status || "normal" });
                      } else if (typeof c === "string") {
                        // Format cũ: backward compatibility
                        checks.push(c);
                      }
                    });
                  }
                  // Format cũ: pre array
                  if (Array.isArray(f.pre)) {
                    f.pre.forEach(p => {
                      if (typeof p === "string") {
                        checks.push(p);
                      } else if (p?.item) {
                        checks.push({ item: p.item, status: p.status || "abnormal" });
                      }
                    });
                  }
                  return checks;
                }).filter(Boolean)
              : data?.aggregated?.records || [];
            
            return fillMissingItems(rawChecks, allChecklistRemarks);
          })(),
          landingComment: landingComment,
          flightSquawk: flightSquawk,
          checklistRemarks: checklistRemarks,
          checklistNotes: checklistNotes,
          pageNumber: 1,
          totalPages: 1,
        });

        const el = document.createElement("div");
        el.innerHTML = html;

        if (document.fonts?.ready) await document.fonts.ready;
        await new Promise((r) => requestAnimationFrame(r));

        try {
          await exportInspectionPdf(
            el,
            `UAS_DailyInspection_${regId}_${start}_${end}.pdf`
          );
        } finally {
          cleanupPdfExportSandbox();
        }
        return;
      }

      // ---------------------
      // PC logic unchanged
      // ---------------------
      container = document.createElement("div");
      container.id = "pdf-multipage";
      container.style.background = "#fff";
      container.style.width = "980px";

      if (flights.length > 0) {
        const totalPages = flights.length;
        flights.forEach((f, index) => {
    
          let checklistRemarks = Array.isArray(f.checklistRemarks) ? f.checklistRemarks : [];
        
          if (checklistRemarks.length === 0 && Array.isArray(f.pre)) {
            f.pre.forEach(p => {
              if (p && typeof p === "object" && p.item && p.remarks && String(p.remarks).trim()) {
                // Chỉ lấy nếu remarks không phải là "Pre-flight check" (test data)
                const remarksText = String(p.remarks).trim();
                if (remarksText !== "Pre-flight check") {
                  checklistRemarks.push({ item: p.item, remarks: remarksText });
                }
              }
            });
          }

          // Extract raw checks (strings hoặc items) để xác định item nào được check
          const rawChecks = [
            ...(Array.isArray(f.preFlightChecks) ? f.preFlightChecks : []),
            ...(Array.isArray(f.pre) ? f.pre.map(p => typeof p === "string" ? p : (p?.item || "")) : []),
            // ...(Array.isArray(f.postFlightChecks) ? f.postFlightChecks : []),
            // ...(Array.isArray(f.post) ? f.post : []),
          ].filter(Boolean); // Remove empty strings
          
          const checksFull = fillMissingItems(rawChecks, checklistRemarks);
          
          // Lấy landingComment (dòng 17-19) cho NOTES
          const rawLandingComment = f.postLanding?.comment 
            ?? f.postLanding?.landingComment 
            ?? f.comment 
            ?? f.landingComment 
            ?? null;
          const landingComment = (rawLandingComment !== null && rawLandingComment !== undefined && String(rawLandingComment).trim()) 
            ? String(rawLandingComment).trim() 
            : "";
          
          // Lấy flightSquawk (dòng 22-24) cho REMARKS (fallback)
          const rawFlightSquawk = f.postLanding?.flightSquawk 
            ?? f.flightSquawk 
            ?? null;
          const flightSquawk = (rawFlightSquawk !== null && rawFlightSquawk !== undefined && String(rawFlightSquawk).trim()) 
            ? String(rawFlightSquawk).trim() 
            : "";
          
          // Lấy checklistNotes từ API response (từ checklist.html)
          const checklistNotes = (f.checklistNotes !== null && f.checklistNotes !== undefined && String(f.checklistNotes).trim()) 
            ? String(f.checklistNotes).trim() 
            : "";
          
          // Debug: log để kiểm tra

          const htmlPage = createInspectionPDFTemplate({
            date: f.date || new Date().toLocaleDateString("ja-JP"),
            droneCode: regId,
            inspector: resolveInspectorName(f, data?.aggregated?.inspector) || "未入力",
            place: f.place || f.location || "",
            checks: checksFull,
            landingComment: landingComment,
            flightSquawk: flightSquawk,
            checklistRemarks: checklistRemarks,
            checklistNotes: checklistNotes, // Hiển thị trong "特記事項 / NOTES" (dòng 199-200)
            pageNumber: index + 1,
            totalPages: totalPages,
          });
          container.insertAdjacentHTML("beforeend", htmlPage);
        });
      } else if (data?.aggregated?.records?.length) {
        // Ưu tiên: dùng checklistRemarks từ API response (từ checklist.js)
        // Fallback: nếu không có, extract từ pre array
        let checklistRemarks = [];
        if (flights.length > 0) {
          // Merge checklistRemarks từ tất cả flights
          flights.forEach(f => {
            if (Array.isArray(f.checklistRemarks) && f.checklistRemarks.length > 0) {
              checklistRemarks = [...checklistRemarks, ...f.checklistRemarks];
            } else if (Array.isArray(f.pre)) {
              // Fallback: extract từ pre array nếu không có checklistRemarks
              f.pre.forEach(p => {
                if (p && typeof p === "object" && p.item && p.remarks && String(p.remarks).trim()) {
                  const remarksText = String(p.remarks).trim();
                  if (remarksText !== "Pre-flight check") {
                    checklistRemarks.push({ item: p.item, remarks: remarksText });
                  }
                }
              });
            }
          });
        }
        
        const checksFull = fillMissingItems(data.aggregated.records, checklistRemarks);
        
        // Lấy landingComment (dòng 17-19) và flightSquawk (dòng 22-24) - fallback
        let landingComment = "";
        let flightSquawk = "";
        let checklistNotes = "";
        
        if (flights.length > 0) {
          const rawLandingComment = flights[0].postLanding?.comment ?? flights[0].postLanding?.landingComment ?? null;
          landingComment = (rawLandingComment !== null && rawLandingComment !== undefined && String(rawLandingComment).trim()) 
            ? String(rawLandingComment).trim() 
            : "";
          
          const rawFlightSquawk = flights[0].postLanding?.flightSquawk ?? flights[0].flightSquawk ?? null;
          flightSquawk = (rawFlightSquawk !== null && rawFlightSquawk !== undefined && String(rawFlightSquawk).trim()) 
            ? String(rawFlightSquawk).trim() 
            : "";
          
          // Lấy checklistNotes từ flight đầu tiên (hoặc merge từ tất cả)
          checklistNotes = (flights[0].checklistNotes !== null && flights[0].checklistNotes !== undefined && String(flights[0].checklistNotes).trim()) 
            ? String(flights[0].checklistNotes).trim() 
            : "";
        }

        const htmlPage = createInspectionPDFTemplate({
          date: new Date().toLocaleDateString("ja-JP"),
          droneCode: regId,
          inspector: resolveInspectorName(null, data?.aggregated?.inspector) || "未入力",
          place: "",
          checks: checksFull,
          landingComment: landingComment,
          flightSquawk: flightSquawk,
          checklistRemarks: checklistRemarks,
          checklistNotes: checklistNotes,
          pageNumber: 1,
          totalPages: 1,
        });

        container.insertAdjacentHTML("beforeend", htmlPage);
      } else {
        showAlert("点検データが見つかりません。", "注意", "warning");
        return;
      }

      if (document.fonts?.ready) await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(r));

      try {
        await exportInspectionPdf(
          container,
          `UAS_DailyInspection_${regId}_${start}_${end}.pdf`
        );
      } finally {
        cleanupPdfExportSandbox();
      }

    } catch (err) {
      console.error("❌ PDF export error:", err);
      showToast("PDF出力中にエラーが発生しました。", "error");
    } finally {
      container?.remove();
      setExportButtonState(btn, false);
    }
  });
}

/* ---------------------------------------------------
   EXPORT 様式1 (Flight List)
--------------------------------------------------- */
export function setupExportForm1() {
  const btn = document.getElementById("exportForm1");
  if (!btn) return;
  function getTokenSafe() {
    try {
      return localStorage.getItem("token");
    } catch {
      return null;
    }
  }

  const pilotHidden = document.getElementById("reportPilot1");
  const pilotWrapper = pilotHidden?.closest?.(".form-field");
  const pilotDropdown = pilotWrapper?.querySelector?.(".dropdown");
  const pilotSelected = pilotWrapper?.querySelector?.(".selected");

  function uniqueSorted(values) {
    return Array.from(new Set((values || []).map(normalize).filter(Boolean))).sort(
      (a, b) => a.localeCompare(b, "ja")
    );
  }

  function buildReportOptionNode(value, optionId = "") {
    const option = document.createElement("div");
    option.className = "option";
    option.innerHTML = `<span class="option-text">${value}</span>`;
    if (optionId) option.dataset.optionId = String(optionId);
    option.onclick = () => window.selectOption(option);
    return option;
  }

  function setPilotDropdownOptions(pilots, pilotIdByName, preserveCurrentValue = false) {
    if (!pilotHidden || !pilotDropdown || !pilotSelected) return;

    // Preserve current value and text before clearing options
    const currentValue = pilotHidden.value;
    const currentText = pilotSelected.innerText;

    pilotDropdown.querySelectorAll(".option").forEach((opt) => opt.remove());

    // special option to mean "no filter"
    pilots.forEach((p) => {
      const optionId = pilotIdByName?.get?.(p) || "";
      pilotDropdown.appendChild(buildReportOptionNode(p, optionId));
    });
    pilotDropdown.appendChild(buildReportOptionNode("全て"));

    if (preserveCurrentValue) {
      // When preserving (initial update), keep the current value and text as-is
      // Don't validate yet, wait for final update with full list
      if (currentValue) {
        pilotHidden.value = currentValue;
        // Keep the current text if it exists, otherwise use the value
        if (currentText && currentText !== "選択してください") {
          pilotSelected.innerText = currentText;
        } else {
          pilotSelected.innerText = currentValue;
        }
      }
    } else {
      // Final update: validate the current value against the full list
      const current = normalize(currentValue);
      const valid = current && (current === "全て" || pilots.includes(current));
      if (currentValue && !valid) {
        // Value exists but is not in the list, reset it
        pilotHidden.value = "";
        pilotSelected.innerText = "選択してください";
      } else if (currentValue && valid) {
        // Value is valid, ensure it's set correctly
        pilotHidden.value = currentValue;
        // Update text to match the value if needed
        if (current === "全て") {
          pilotSelected.innerText = "全て";
        } else {
          pilotSelected.innerText = currentText && currentText !== "選択してください" ? currentText : currentValue;
        }
      }
    }
  }

  // Cache with token tracking to prevent showing wrong user's pilots
  let cachedUserPilotOptions = null;
  let cachedToken = null;
  let userOptionsAbortController = null;

  function clearPilotCache() {
    cachedUserPilotOptions = null;
    cachedToken = null;
    if (userOptionsAbortController) {
      userOptionsAbortController.abort();
      userOptionsAbortController = null;
    }
  }

  async function fetchUserPilotOptions() {
    const token = getTokenSafe();
    
    // Clear cache if token changed (different user logged in)
    if (cachedToken !== token) {
      clearPilotCache();
    }
    
    if (cachedUserPilotOptions !== null) return cachedUserPilotOptions;

    if (!token) {
      cachedUserPilotOptions = [];
      cachedToken = null;
      return cachedUserPilotOptions;
    }

    // Cancel previous request if still pending
    if (userOptionsAbortController) {
      userOptionsAbortController.abort();
    }
    userOptionsAbortController = new AbortController();

    try {
      const res = await fetch(
        `${API_URL}/api/pilots`,
        { 
          headers: { Authorization: `Bearer ${token}` },
          signal: userOptionsAbortController.signal
        }
      );

      if (res.status === 401 || res.status === 403) {
        cachedUserPilotOptions = [];
        cachedToken = token;
        return cachedUserPilotOptions;
      }
      if (!res.ok) throw new Error("Failed to load pilot options");

      const data = await res.json();
      cachedUserPilotOptions = (Array.isArray(data) ? data : [])
        .map((opt) => ({
          id: opt?.id || opt?._id || null,
          name: opt?.fullName || opt?.name || opt?.pilotName || opt?.value || "",
        }))
        .filter((opt) => opt.name);
      cachedToken = token;

      return cachedUserPilotOptions;
    } catch (e) {
      if (e.name === 'AbortError') {
        // Request was cancelled, return empty array
        return [];
      }
      console.warn("Failed to load pilot user-options", e);
      cachedUserPilotOptions = [];
      cachedToken = token;
      return cachedUserPilotOptions;
    } finally {
      userOptionsAbortController = null;
    }
  }

  async function refreshPilotOptionsForForm1() {
    if (!pilotHidden || !pilotDropdown || !pilotSelected) return;

    const pilotIdByName = new Map();

    // Registered pilots from API only (no names merged from past flights)
    let pilots = uniqueSorted([]);
    setPilotDropdownOptions(pilots, pilotIdByName, true);

    const fromUserOptions = await fetchUserPilotOptions();
    (fromUserOptions || []).forEach((p) => {
      if (p?.name && p?.id) pilotIdByName.set(p.name, p.id);
    });
    const apiPilotNames = uniqueSorted((fromUserOptions || []).map((p) => p.name));
    pilots = uniqueSorted([...apiPilotNames]);

    setPilotDropdownOptions(pilots, pilotIdByName, false);
  }

  // Listen for pilot options changes from other parts of the app (e.g., template1)
  window.addEventListener("user-options-changed", (e) => {
    const { type, action } = e.detail || {};
    if (type === "pilot") {
      clearPilotCache();
      refreshPilotOptionsForForm1();
    }
  });

  refreshPilotOptionsForForm1();

  btn.addEventListener("click", async () => {
    const drone = document.getElementById("reportDrone1").value;
    const start = document.getElementById("startDate1").value;
    const end = document.getElementById("endDate1").value;
    const pilotHidden = document.getElementById("reportPilot1");
    const pilotFilter = normalize(pilotHidden?.value);
    const pilotId = pilotHidden?.dataset?.optionId || "";

    if (!drone || !start || !end) {
      showAlert("機体と期間を選択してください。", "注意", "warning");
      return;
    }
    if (!pilotFilter) {
      showAlert("操縦者を選択してください。全ても選択できます。", "注意", "warning");
      return;
    }

    const startFormatted = start.replace(/\//g, "-");
    const endFormatted = end.replace(/\//g, "-");

    const regId = getDroneRegId(drone) || "-";

    const addDaysYmd = (ymd, days) => {
      const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return "";
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      if (!Number.isFinite(d.getTime())) return "";
      d.setDate(d.getDate() + Number(days || 0));
      const y = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, "0");
      const da = String(d.getDate()).padStart(2, "0");
      return `${y}-${mo}-${da}`;
    };

    const startForApi = addDaysYmd(startFormatted, -1) || startFormatted;
    const endForApi = addDaysYmd(endFormatted, 1) || endFormatted;

    const pilotQuery = pilotFilter && pilotFilter !== "全て" && pilotId
      ? `&pilotId=${encodeURIComponent(pilotId)}`
      : "";
    const url = `${API_URL}/api/flights/filter-by-pilot?drone=${encodeURIComponent(
      drone
    )}&start=${startForApi}&end=${endForApi}${pilotQuery}`;

    const TIME_FMT = { hour12: false, hour: "2-digit", minute: "2-digit" };

    const safeParseJson = (v, fallback) => {
      if (v == null) return fallback;
      if (typeof v === "object") return v;
      if (typeof v !== "string") return fallback;
      try {
        return JSON.parse(v);
      } catch {
        return fallback;
      }
    };

    const extractYmd = (v) => {
      if (!v) return "";
      if (v instanceof Date && Number.isFinite(v.getTime())) {
        const y = v.getFullYear();
        const m = String(v.getMonth() + 1).padStart(2, "0");
        const d = String(v.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
      }
      const s = String(v).trim();
      const m1 = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (m1) return `${m1[1]}-${m1[2]}-${m1[3]}`;
      const m2 = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
      if (m2) {
        return `${m2[1]}-${String(m2[2]).padStart(2, "0")}-${String(m2[3]).padStart(2, "0")}`;
      }
      const d = toDateOrNull(s);
      if (!d) return "";
      const y = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, "0");
      const da = String(d.getDate()).padStart(2, "0");
      return `${y}-${mo}-${da}`;
    };

    const formatYmdJa = (ymd) => {
      const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return "-";
      return `${m[1]}/${m[2]}/${m[3]}`;
    };

    const extractHm = (v) => {
      if (!v) return "";
      if (v instanceof Date && Number.isFinite(v.getTime())) {
        return v.toLocaleTimeString("ja-JP", TIME_FMT);
      }
      const s = String(v).trim();

      // Legacy: sometimes time is stored without a date as "MM:SS" (e.g. "41:19").
      // For a HH:MM-only UI, normalize this to "00:MM" to avoid invalid hours (>23).
      const mmss = s.match(/^([0-9０-９]{1,2})[:：]([0-9０-９]{2})$/);
      if (mmss) {
        const a = Number(String(mmss[1]).replaceAll("０", "0").replaceAll("１", "1").replaceAll("２", "2").replaceAll("３", "3").replaceAll("４", "4").replaceAll("５", "5").replaceAll("６", "6").replaceAll("７", "7").replaceAll("８", "8").replaceAll("９", "9"));
        const b = Number(String(mmss[2]).replaceAll("０", "0").replaceAll("１", "1").replaceAll("２", "2").replaceAll("３", "3").replaceAll("４", "4").replaceAll("５", "5").replaceAll("６", "6").replaceAll("７", "7").replaceAll("８", "8").replaceAll("９", "9"));
        if (Number.isFinite(a) && Number.isFinite(b) && b >= 0 && b <= 59) {
          const pad = (n) => String(n).padStart(2, "0");
          if (a > 23) return `00:${pad(a)}`;
          return `${pad(a)}:${pad(b)}`;
        }
      }

      // ISO: YYYY-MM-DDTHH:mm:ss+.. or legacy: YYYY-MM-DD HH:mm:ss
      const m = s.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\b/);
      if (!m) return "";
      return `${String(m[1]).padStart(2, "0")}:${m[2]}`;
    };

    const toDateOrNull = (v) => {
      if (!v) return null;
      const direct = new Date(v);
      if (Number.isFinite(direct.getTime())) return direct;

      // Safari/iOS often fails on "YYYY-MM-DD HH:mm:ss" (space separator).
      // Also tolerate slash-separated legacy values.
      const s = String(v);
      const normalized = s
        .trim()
        .replace(/^([0-9]{4})\/[0-9]{1,2}\/[0-9]{1,2}/, (m) => m.replaceAll("/", "-"))
        .replace(" ", "T");
      const fallback = new Date(normalized);
      return Number.isFinite(fallback.getTime()) ? fallback : null;
    };

    const parseDurationToSeconds = (value) => {
      if (value == null) return null;
      if (typeof value === "number") return Number.isFinite(value) ? value : null;

      const s = String(value).trim();
      if (!s) return null;
      if (/^\d+(?:\.\d+)?$/.test(s)) {
        const n = Number(s);
        return Number.isFinite(n) ? n : null;
      }

      // HH:MM:SS
      let m = s.match(/^(\d+):(\d{2}):(\d{2})$/);
      if (m) {
        const hh = Number(m[1]);
        const mm = Number(m[2]);
        const ss = Number(m[3]);
        if (![hh, mm, ss].every(Number.isFinite)) return null;
        if (hh < 0 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;
        return hh * 3600 + mm * 60 + ss;
      }

      // HH:MM (or legacy MM:SS when older UIs dropped leading "00:")
      m = s.match(/^(\d+):(\d{2})$/);
      if (m) {
        const a = Number(m[1]);
        const b = Number(m[2]);
        if (![a, b].every(Number.isFinite)) return null;
        if (a < 0 || b < 0 || b > 59) return null;

        // Heuristic: if first part is very large, it is more likely MM:SS than HH:MM.
        // This avoids turning "54:00" (meaning 54 minutes) into 54 hours.
        if (a >= 24) return a * 60 + b;
        return a * 3600 + b * 60;
      }

      return null;
    };

    // Round seconds → minutes for log output.
    const secondsToRoundedMinutes = (sec) => {
      const nSec = parseDurationToSeconds(sec);
      if (!Number.isFinite(nSec) || nSec <= 0) return 0;
      // nearest-minute rounding keeps totals stable while still representing short flights.
      return Math.max(1, Math.round(nSec / 60));
    };

    const formatMinutesAsHMM = (mins) => {
      const safe = Number.isFinite(mins) ? Math.max(0, Math.floor(mins)) : 0;
      const h = Math.floor(safe / 60);
      const m = safe % 60;
      const pad = (n) => String(n).padStart(2, "0");
      return `${pad(h)}:${pad(m)}`;
    };

    const computeDurationMinutes = ({ offAt, onAt, durationSec } = {}) => {
      // Prefer explicit duration if present.
      const durMinFromSec = secondsToRoundedMinutes(durationSec);
      if (durMinFromSec > 0) return durMinFromSec;
      const off = toDateOrNull(offAt);
      const on = toDateOrNull(onAt);
      if (!off || !on) return 0;
      const diffSec = (on.getTime() - off.getTime()) / 1000;
      return secondsToRoundedMinutes(diffSec);
    };

    const normalizeSegments = (flight) => {
      const raw = safeParseJson(flight?.segments, []);
      return Array.isArray(raw) ? raw : [];
    };

    const buildRowsFromFlight = (flight) => {
      const segments = normalizeSegments(flight);
      if (segments.length) {
        return segments.map((s) => {
          const offAt = s?.takeoffTime || s?.off || s?.takeoff || flight?.takeoffTime;
          const onAt = s?.landTime || s?.on || s?.land || flight?.landTime;
          const durationSec = s?.duration;
          return { offAt, onAt, durationSec };
        });
      }
      return [
        {
          offAt: flight?.takeoffTime,
          onAt: flight?.landTime,
          durationSec: flight?.duration,
        },
      ];
    };

    const fetchFlights = async ({ start, end }) => {
      const pilotQuery = pilotFilter && pilotFilter !== "全て" && pilotId
        ? `&pilotId=${encodeURIComponent(pilotId)}`
        : "";
      const u = `${API_URL}/api/flights/filter-by-pilot?drone=${encodeURIComponent(
        drone
      )}&start=${start}&end=${end}${pilotQuery}`;
      
      // Lấy token để filter data theo user hiện tại
      const token = getTokenSafe();
      const headers = {};
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      
      const res = await fetch(u, { headers });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          showToast("認証エラーが発生しました。再ログインしてください。", "error");
          window.location.href = "/login";
          throw new Error("認証エラー");
        }
        throw new Error("データ取得エラー");
      }
      const data = await res.json();
      return Array.isArray(data)
        ? data
        : Array.isArray(data?.flights)
        ? data.flights
        : [];
    };

    setExportButtonState(btn, true, "PDF出力中…");
    try {
      // Lấy userId của user hiện tại từ token để filter data
      const token = getTokenSafe();
      const currentUserId = token ? getUserIdFromToken(token) : null;
      
      // 1) Main range
      const flightsData = await fetchFlights({ start: startForApi, end: endForApi });
      
      // Filter client-side để đảm bảo chỉ lấy data của user hiện tại
      let userFilteredFlights = flightsData;
      if (currentUserId) {
        userFilteredFlights = flightsData.filter(f => 
          f.userId === currentUserId || f.user?.id === currentUserId
        );
      } else {
        const currentUserName = localStorage.getItem("userName");
        if (currentUserName) {
          userFilteredFlights = flightsData.filter(
            f => getPilotDisplayName(f) === currentUserName
          );
        }
      }

      const isAllPilots = pilotFilter === "全て";
      const shouldFilterByPilot = pilotFilter && !isAllPilots;
      const shouldFilterByPilotName = shouldFilterByPilot && !pilotId;
      const filteredFlightsData = shouldFilterByPilot
        ? userFilteredFlights.filter((f) => {
            if (!shouldFilterByPilotName) return true;
            const p = normalize(getPilotDisplayName(f)).toLowerCase();
            return p.includes(pilotFilter.toLowerCase());
          })
        : userFilteredFlights;

      if (!filteredFlightsData.length) {
        showAlert("該当データがありません。", "注意", "warning");
        return;
      }

      // 2) Baseline total minutes BEFORE the selected start date
      //    (so 総飛行時間 matches the official sample: previous total + each flight time)
      let baselineMinutes = 0;
      try {
        const startDate = new Date(startFormatted);
        if (Number.isFinite(startDate.getTime())) {
          startDate.setDate(startDate.getDate() - 1);
          const y = startDate.getFullYear();
          const m = String(startDate.getMonth() + 1).padStart(2, "0");
          const d = String(startDate.getDate()).padStart(2, "0");
          const baselineEnd = `${y}-${m}-${d}`;
          // Only fetch baseline if the range is valid
          if (baselineEnd >= "1900-01-01") {
            const baselineEndForApi = addDaysYmd(baselineEnd, 1) || baselineEnd;
            const prevFlights = await fetchFlights({ start: "1900-01-01", end: baselineEndForApi });
            
            // Filter client-side để đảm bảo chỉ lấy data của user hiện tại
            let userFilteredPrevFlights = prevFlights;
            if (currentUserId) {
              userFilteredPrevFlights = prevFlights.filter(pf => 
                pf.userId === currentUserId || pf.user?.id === currentUserId
              );
            } else {
              const currentUserName = localStorage.getItem("userName");
              if (currentUserName) {
                userFilteredPrevFlights = prevFlights.filter(
                  pf => getPilotDisplayName(pf) === currentUserName
                );
              }
            }

            const isAllPilotsPrev = pilotFilter === "全て";
            const shouldFilterPrevByPilot = pilotFilter && !isAllPilotsPrev;
            const shouldFilterPrevByPilotName = shouldFilterPrevByPilot && !pilotId;
            const prevFiltered = shouldFilterPrevByPilot
              ? userFilteredPrevFlights.filter((pf) => {
                  if (!shouldFilterPrevByPilotName) return true;
                  const p = normalize(getPilotDisplayName(pf)).toLowerCase();
                  return p.includes(pilotFilter.toLowerCase());
                })
              : userFilteredPrevFlights;

            prevFiltered.forEach((pf) => {
              const rows = buildRowsFromFlight(pf);
              rows.forEach((r) => {
                const rowYmd = extractYmd(r?.offAt) || extractYmd(pf?.takeoffTime);
                if (rowYmd && rowYmd <= baselineEnd) {
                  baselineMinutes += computeDurationMinutes(r);
                }
              });
            });
          }
        }
      } catch (e) {
        // Best-effort: baseline is optional; if it fails, keep totals relative to the selected range.
        console.warn("⚠️ Baseline fetch failed, continuing without it:", e);
        baselineMinutes = 0;
      }

      // 3) Build PDF rows (expand segments to multiple rows)
      const tmpRows = [];

      filteredFlightsData.forEach((f) => {
        const postLanding = safeParseJson(f?.postLanding, {}) || {};
        const rows = buildRowsFromFlight(f);

        rows.forEach((r) => {
          // Strictly keep only rows inside the selected date range (fixes 25 showing 26).
          const rowYmd = extractYmd(r?.offAt) || extractYmd(f?.takeoffTime);
          if (rowYmd && (rowYmd < startFormatted || rowYmd > endFormatted)) return;

          const offDate = toDateOrNull(r.offAt);
          const onDate = toDateOrNull(r.onAt);
          const durMin = computeDurationMinutes(r);

          const offText =
            extractHm(r.offAt) ||
            (offDate ? offDate.toLocaleTimeString("ja-JP", TIME_FMT) : "");
          const onText =
            extractHm(r.onAt) ||
            (onDate ? onDate.toLocaleTimeString("ja-JP", TIME_FMT) : "");

          // Build a stable sort key (oldest -> newest)
          let offSort = Number.POSITIVE_INFINITY;
          if (offDate && Number.isFinite(offDate.getTime())) {
            offSort = offDate.getTime();
          } else if (rowYmd && offText) {
            const m = String(offText).match(/^(\d{1,2}):(\d{2})/);
            if (m) {
              const hh = String(m[1]).padStart(2, "0");
              const mm = m[2];
              const parsed = Date.parse(`${rowYmd}T${hh}:${mm}:00`);
              if (Number.isFinite(parsed)) offSort = parsed;
            }
          }

          tmpRows.push({
            rowYmd,
            offSort,
            pilot: getPilotDisplayName(f) || "-",
            purpose: f.purpose || "-",
            location: f.location || "-",
            drone: f.drone || "-",
            off: offText || "-",
            on: onText || "-",
            durMin,
            flightSafety: postLanding.comment || "-",
            postLanding: {
              noIssues: postLanding.noIssues ?? false,
              flightSquawk: postLanding.flightSquawk || "",
              actionDate: postLanding.actionDate || "",
              correctiveAction: postLanding.correctiveAction || "",
              comment: postLanding.comment || ""
            }
          });
        });
      });

      // Sort oldest -> newest before computing cumulative totals
      tmpRows.sort((a, b) => {
        const da = a.rowYmd || "9999-12-31";
        const db = b.rowYmd || "9999-12-31";
        if (da !== db) return da.localeCompare(db);
        return (a.offSort || 0) - (b.offSort || 0);
      });

      let runningTotalMinutes = baselineMinutes;
      const flights = tmpRows.map((row) => {
        if (row.durMin > 0) runningTotalMinutes += row.durMin;
        return {
          date: row.rowYmd ? formatYmdJa(row.rowYmd) : "-",
          pilot: row.pilot,
          purpose: row.purpose,
          location: row.location,
          drone: row.drone,
          off: row.off,
          on: row.on,
          // 飛行時間: 着陸 - 離陸
          time: row.durMin > 0 ? formatMinutesAsHMM(row.durMin) : "-",
          // 総飛行時間: baseline + running total
          totalFlightTime: formatMinutesAsHMM(runningTotalMinutes),
          flightSafety: row.flightSafety,
          postLanding: row.postLanding || {}
        };
      });

      // ---------------------
      // MOBILE → html2pdf instead of jsPDF
      // ---------------------
      if (isMobileDevice()) {
        await exportFlightListMobileHTML({
          flights,
          droneCode: regId,
          start,
          end,
        });
        return;
      }

      // ---------------------
      // PC → original html2pdf
      // ---------------------
      const html = createPDFTemplateListHTML({ flights, droneCode: regId });

      const element = document.createElement("div");
      element.innerHTML = html;
      element.style.width = "1050px";
      element.style.maxWidth = "1050px";
      element.style.margin = "0";
      element.style.background = "#fff";

      if (document.fonts?.ready) await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(r));

      try {
        await exportFlightListPdf(
          element,
          `UAS_FlightRecords_${regId}_${start}_${end}.pdf`
        );
      } finally {
        cleanupPdfExportSandbox();
      }
    } catch (err) {
      console.error("❌ Flight List export error:", err);
      showToast("PDF出力中にエラーが発生しました。", "error");
    } finally {
      setExportButtonState(btn, false);
    }
  });
}

/* ---------------------------------------------------
   EXPORT CSV — 様式1 (Flight List)
--------------------------------------------------- */
export function setupExportForm1CSV() {
  const btn = document.getElementById("exportForm1CSV");
  if (!btn) return;
  function getTokenSafe() {
    try {
      return localStorage.getItem("token");
    } catch {
      return null;
    }
  }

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

  // Helper function to format date for CSV
  function formatDateForCSV(dateStr) {
    if (!dateStr || dateStr === "-" || dateStr.trim() === "") return "";
    // Convert YYYY/MM/DD to YYYY-MM-DD for CSV
    if (/^\d{4}\/\d{2}\/\d{2}$/.test(dateStr)) {
      return dateStr.replace(/\//g, "-");
    }
    return dateStr;
  }

  btn.addEventListener("click", async () => {
    const drone = document.getElementById("reportDrone1").value;
    const start = document.getElementById("startDate1").value;
    const end = document.getElementById("endDate1").value;
    const pilotHidden = document.getElementById("reportPilot1");
    const pilotFilter = normalize(pilotHidden?.value);
    const pilotId = pilotHidden?.dataset?.optionId || "";

    if (!drone || !start || !end) {
      showAlert("機体と期間を選択してください。", "注意", "warning");
      return;
    }
    if (!pilotFilter) {
      showAlert("操縦者を選択してください。全ても選択できます。", "注意", "warning");
      return;
    }

    const startFormatted = start.replace(/\//g, "-");
    const endFormatted = end.replace(/\//g, "-");

    const regId = getDroneRegId(drone) || "-";

    const addDaysYmd = (ymd, days) => {
      const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return "";
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      if (!Number.isFinite(d.getTime())) return "";
      d.setDate(d.getDate() + Number(days || 0));
      const y = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, "0");
      const da = String(d.getDate()).padStart(2, "0");
      return `${y}-${mo}-${da}`;
    };

    const startForApi = addDaysYmd(startFormatted, -1) || startFormatted;
    const endForApi = addDaysYmd(endFormatted, 1) || endFormatted;

    const pilotQuery = pilotFilter && pilotFilter !== "全て" && pilotId
      ? `&pilotId=${encodeURIComponent(pilotId)}`
      : "";

    const TIME_FMT = { hour12: false, hour: "2-digit", minute: "2-digit" };

    const safeParseJson = (v, fallback) => {
      if (v == null) return fallback;
      if (typeof v === "object") return v;
      if (typeof v !== "string") return fallback;
      try {
        return JSON.parse(v);
      } catch {
        return fallback;
      }
    };

    const extractYmd = (v) => {
      if (!v) return "";
      if (v instanceof Date && Number.isFinite(v.getTime())) {
        const y = v.getFullYear();
        const m = String(v.getMonth() + 1).padStart(2, "0");
        const d = String(v.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
      }
      const s = String(v).trim();
      const m1 = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (m1) return `${m1[1]}-${m1[2]}-${m1[3]}`;
      const m2 = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
      if (m2) {
        return `${m2[1]}-${String(m2[2]).padStart(2, "0")}-${String(m2[3]).padStart(2, "0")}`;
      }
      const d = toDateOrNull(s);
      if (!d) return "";
      const y = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, "0");
      const da = String(d.getDate()).padStart(2, "0");
      return `${y}-${mo}-${da}`;
    };

    const formatYmdJa = (ymd) => {
      const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return "-";
      return `${m[1]}/${m[2]}/${m[3]}`;
    };

    const extractHm = (v) => {
      if (!v) return "";
      if (v instanceof Date && Number.isFinite(v.getTime())) {
        return v.toLocaleTimeString("ja-JP", TIME_FMT);
      }
      const s = String(v).trim();

      const mmss = s.match(/^([0-9０-９]{1,2})[:：]([0-9０-９]{2})$/);
      if (mmss) {
        const a = Number(String(mmss[1]).replaceAll("０", "0").replaceAll("１", "1").replaceAll("２", "2").replaceAll("３", "3").replaceAll("４", "4").replaceAll("５", "5").replaceAll("６", "6").replaceAll("７", "7").replaceAll("８", "8").replaceAll("９", "9"));
        const b = Number(String(mmss[2]).replaceAll("０", "0").replaceAll("１", "1").replaceAll("２", "2").replaceAll("３", "3").replaceAll("４", "4").replaceAll("５", "5").replaceAll("６", "6").replaceAll("７", "7").replaceAll("８", "8").replaceAll("９", "9"));
        if (Number.isFinite(a) && Number.isFinite(b) && b >= 0 && b <= 59) {
          const pad = (n) => String(n).padStart(2, "0");
          if (a > 23) return `00:${pad(a)}`;
          return `${pad(a)}:${pad(b)}`;
        }
      }

      const m = s.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\b/);
      if (!m) return "";
      return `${String(m[1]).padStart(2, "0")}:${m[2]}`;
    };

    const toDateOrNull = (v) => {
      if (!v) return null;
      const direct = new Date(v);
      if (Number.isFinite(direct.getTime())) return direct;

      const s = String(v);
      const normalized = s
        .trim()
        .replace(/^([0-9]{4})\/[0-9]{1,2}\/[0-9]{1,2}/, (m) => m.replaceAll("/", "-"))
        .replace(" ", "T");
      const fallback = new Date(normalized);
      return Number.isFinite(fallback.getTime()) ? fallback : null;
    };

    const parseDurationToSeconds = (value) => {
      if (value == null) return null;
      if (typeof value === "number") return Number.isFinite(value) ? value : null;

      const s = String(value).trim();
      if (!s) return null;
      if (/^\d+(?:\.\d+)?$/.test(s)) {
        const n = Number(s);
        return Number.isFinite(n) ? n : null;
      }

      let m = s.match(/^(\d+):(\d{2}):(\d{2})$/);
      if (m) {
        const hh = Number(m[1]);
        const mm = Number(m[2]);
        const ss = Number(m[3]);
        if (![hh, mm, ss].every(Number.isFinite)) return null;
        if (hh < 0 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;
        return hh * 3600 + mm * 60 + ss;
      }

      m = s.match(/^(\d+):(\d{2})$/);
      if (m) {
        const a = Number(m[1]);
        const b = Number(m[2]);
        if (![a, b].every(Number.isFinite)) return null;
        if (a < 0 || b < 0 || b > 59) return null;

        if (a >= 24) return a * 60 + b;
        return a * 3600 + b * 60;
      }

      return null;
    };

    const secondsToRoundedMinutes = (sec) => {
      const nSec = parseDurationToSeconds(sec);
      if (!Number.isFinite(nSec) || nSec <= 0) return 0;
      return Math.max(1, Math.round(nSec / 60));
    };

    const formatMinutesAsHMM = (mins) => {
      const safe = Number.isFinite(mins) ? Math.max(0, Math.floor(mins)) : 0;
      const h = Math.floor(safe / 60);
      const m = safe % 60;
      const pad = (n) => String(n).padStart(2, "0");
      return `${pad(h)}:${pad(m)}`;
    };

    const computeDurationMinutes = ({ offAt, onAt, durationSec } = {}) => {
      const durMinFromSec = secondsToRoundedMinutes(durationSec);
      if (durMinFromSec > 0) return durMinFromSec;
      const off = toDateOrNull(offAt);
      const on = toDateOrNull(onAt);
      if (!off || !on) return 0;
      const diffSec = (on.getTime() - off.getTime()) / 1000;
      return secondsToRoundedMinutes(diffSec);
    };

    const normalizeSegments = (flight) => {
      const raw = safeParseJson(flight?.segments, []);
      return Array.isArray(raw) ? raw : [];
    };

    const buildRowsFromFlight = (flight) => {
      const segments = normalizeSegments(flight);
      if (segments.length) {
        return segments.map((s) => {
          const offAt = s?.takeoffTime || s?.off || s?.takeoff || flight?.takeoffTime;
          const onAt = s?.landTime || s?.on || s?.land || flight?.landTime;
          const durationSec = s?.duration;
          return { offAt, onAt, durationSec };
        });
      }
      return [
        {
          offAt: flight?.takeoffTime,
          onAt: flight?.landTime,
          durationSec: flight?.duration,
        },
      ];
    };

    const fetchFlights = async ({ start, end }) => {
      const pilotQuery = pilotFilter && pilotFilter !== "全て" && pilotId
        ? `&pilotId=${encodeURIComponent(pilotId)}`
        : "";
      const u = `${API_URL}/api/flights/filter-by-pilot?drone=${encodeURIComponent(
        drone
      )}&start=${start}&end=${end}${pilotQuery}`;
      
      const token = getTokenSafe();
      const headers = {};
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      
      const res = await fetch(u, { headers });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          showToast("認証エラーが発生しました。再ログインしてください。", "error");
          window.location.href = "/login";
          throw new Error("認証エラー");
        }
        throw new Error("データ取得エラー");
      }
      const data = await res.json();
      return Array.isArray(data)
        ? data
        : Array.isArray(data?.flights)
        ? data.flights
        : [];
    };

    try {
      const token = getTokenSafe();
      const currentUserId = token ? getUserIdFromToken(token) : null;
      
      const flightsData = await fetchFlights({ start: startForApi, end: endForApi });
      
      let userFilteredFlights = flightsData;
      if (currentUserId) {
        userFilteredFlights = flightsData.filter(f => 
          f.userId === currentUserId || f.user?.id === currentUserId
        );
      } else {
        const currentUserName = localStorage.getItem("userName");
        if (currentUserName) {
          userFilteredFlights = flightsData.filter(
            f => getPilotDisplayName(f) === currentUserName
          );
        }
      }

      const isAllPilots = pilotFilter === "全て";
      const shouldFilterByPilot = pilotFilter && !isAllPilots;
      const shouldFilterByPilotName = shouldFilterByPilot && !pilotId;
      const filteredFlightsData = shouldFilterByPilot
        ? userFilteredFlights.filter((f) => {
            if (!shouldFilterByPilotName) return true;
            const p = normalize(getPilotDisplayName(f)).toLowerCase();
            return p.includes(pilotFilter.toLowerCase());
          })
        : userFilteredFlights;

      if (!filteredFlightsData.length) {
        showAlert("該当データがありません。", "注意", "warning");
        return;
      }

      let baselineMinutes = 0;
      try {
        const startDate = new Date(startFormatted);
        if (Number.isFinite(startDate.getTime())) {
          startDate.setDate(startDate.getDate() - 1);
          const y = startDate.getFullYear();
          const m = String(startDate.getMonth() + 1).padStart(2, "0");
          const d = String(startDate.getDate()).padStart(2, "0");
          const baselineEnd = `${y}-${m}-${d}`;
          if (baselineEnd >= "1900-01-01") {
            const baselineEndForApi = addDaysYmd(baselineEnd, 1) || baselineEnd;
            const prevFlights = await fetchFlights({ start: "1900-01-01", end: baselineEndForApi });
            
            let userFilteredPrevFlights = prevFlights;
            if (currentUserId) {
              userFilteredPrevFlights = prevFlights.filter(pf => 
                pf.userId === currentUserId || pf.user?.id === currentUserId
              );
            } else {
              const currentUserName = localStorage.getItem("userName");
              if (currentUserName) {
                userFilteredPrevFlights = prevFlights.filter(
                  pf => getPilotDisplayName(pf) === currentUserName
                );
              }
            }

            const isAllPilotsPrev = pilotFilter === "全て";
            const shouldFilterPrevByPilot = pilotFilter && !isAllPilotsPrev;
            const shouldFilterPrevByPilotName = shouldFilterPrevByPilot && !pilotId;
            const prevFiltered = shouldFilterPrevByPilot
              ? userFilteredPrevFlights.filter((pf) => {
                  if (!shouldFilterPrevByPilotName) return true;
                  const p = normalize(getPilotDisplayName(pf)).toLowerCase();
                  return p.includes(pilotFilter.toLowerCase());
                })
              : userFilteredPrevFlights;

            prevFiltered.forEach((pf) => {
              const rows = buildRowsFromFlight(pf);
              rows.forEach((r) => {
                const rowYmd = extractYmd(r?.offAt) || extractYmd(pf?.takeoffTime);
                if (rowYmd && rowYmd <= baselineEnd) {
                  baselineMinutes += computeDurationMinutes(r);
                }
              });
            });
          }
        }
      } catch (e) {
        console.warn("⚠️ Baseline fetch failed, continuing without it:", e);
        baselineMinutes = 0;
      }

      const tmpRows = [];

      filteredFlightsData.forEach((f) => {
        const postLanding = safeParseJson(f?.postLanding, {}) || {};
        const rows = buildRowsFromFlight(f);

        rows.forEach((r) => {
          const rowYmd = extractYmd(r?.offAt) || extractYmd(f?.takeoffTime);
          if (rowYmd && (rowYmd < startFormatted || rowYmd > endFormatted)) return;

          const offDate = toDateOrNull(r.offAt);
          const onDate = toDateOrNull(r.onAt);
          const durMin = computeDurationMinutes(r);

          const offText =
            extractHm(r.offAt) ||
            (offDate ? offDate.toLocaleTimeString("ja-JP", TIME_FMT) : "");
          const onText =
            extractHm(r.onAt) ||
            (onDate ? onDate.toLocaleTimeString("ja-JP", TIME_FMT) : "");

          let offSort = Number.POSITIVE_INFINITY;
          if (offDate && Number.isFinite(offDate.getTime())) {
            offSort = offDate.getTime();
          } else if (rowYmd && offText) {
            const m = String(offText).match(/^(\d{1,2}):(\d{2})/);
            if (m) {
              const hh = String(m[1]).padStart(2, "0");
              const mm = m[2];
              const parsed = Date.parse(`${rowYmd}T${hh}:${mm}:00`);
              if (Number.isFinite(parsed)) offSort = parsed;
            }
          }

          tmpRows.push({
            rowYmd,
            offSort,
            pilot: getPilotDisplayName(f) || "-",
            purpose: f.purpose || "-",
            location: f.location || "-",
            drone: f.drone || "-",
            off: offText || "-",
            on: onText || "-",
            durMin,
            flightSafety: postLanding.comment || "-",
            postLanding: {
              noIssues: postLanding.noIssues ?? false,
              flightSquawk: postLanding.flightSquawk || "",
              actionDate: postLanding.actionDate || "",
              correctiveAction: postLanding.correctiveAction || "",
              comment: postLanding.comment || ""
            }
          });
        });
      });

      tmpRows.sort((a, b) => {
        const da = a.rowYmd || "9999-12-31";
        const db = b.rowYmd || "9999-12-31";
        if (da !== db) return da.localeCompare(db);
        return (a.offSort || 0) - (b.offSort || 0);
      });

      let runningTotalMinutes = baselineMinutes;
      const flights = tmpRows.map((row) => {
        if (row.durMin > 0) runningTotalMinutes += row.durMin;
        return {
          date: row.rowYmd ? formatYmdJa(row.rowYmd) : "-",
          pilot: row.pilot,
          purpose: row.purpose,
          location: row.location,
          drone: row.drone,
          off: row.off,
          on: row.on,
          time: row.durMin > 0 ? formatMinutesAsHMM(row.durMin) : "-",
          totalFlightTime: formatMinutesAsHMM(runningTotalMinutes),
          flightSafety: row.flightSafety,
          postLanding: row.postLanding || {}
        };
      });

      // Build CSV content
      const csvRows = [];
      
      // Helper to add padding to headers for wider columns in Excel
      const padHeader = (text, minLength = 20) => {
        const padding = " ".repeat(Math.max(0, minLength - text.length));
        return text + padding;
      };
      
      // CSV Header (Japanese and English) with padding for wider columns
      // Excel will auto-adjust column widths based on header length
      csvRows.push([
        padHeader("飛行年月日 / FLIGHT DATE", 165),
        padHeader("飛行させた者の氏名 / NAME OF PILOT", 70),
        padHeader("飛行概要 / NATURE OF FLIGHT", 70),
        padHeader("離陸場所 / FROM", 65),
        padHeader("着陸場所 / TO", 65),
        padHeader("離陸時刻 / OFF TIME", 60),
        padHeader("着陸時刻 / ON TIME", 60),
        padHeader("飛行時間 / FLIGHT TIME", 60),
        padHeader("総飛行時間 / TOTAL FLIGHT TIME", 65),
        padHeader("飛行の安全に影響のあった事項 / MATTERS AFFECTED FLIGHT SAFETY", 90),
        padHeader("発生年月日 / SQUAWK DATE", 65),
        padHeader("不具合事項 / FLIGHT SQUAWK", 70),
        padHeader("処置年月日 / ACTION DATE", 65),
        padHeader("処置その他 / CORRECTIVE ACTION", 75),
        padHeader("確認者 / CONFIRMER", 60)
      ].map(escapeCSV).join(","));

      // CSV Data rows
      flights.forEach((f) => {
        const pl = f.postLanding || {};
        const noIssuesFlag = pl.noIssues ?? false;
        
        // Format flight safety comment
        const rawComment = pl.comment ?? f.flightSafety ?? "";
        const comment = rawComment && String(rawComment).trim() ? String(rawComment).trim() : "";
        const safety = (comment && comment !== "-") ? comment : (noIssuesFlag ? "特になし" : "-");
        
        // Check if there's any squawk data
        const hasSquawkData = (pl.flightSquawk && String(pl.flightSquawk).trim()) ||
                              (pl.actionDate && String(pl.actionDate).trim()) ||
                              (pl.correctiveAction && String(pl.correctiveAction).trim());
        
        // Format squawk date (use flight date if there's squawk data)
        const squawkDate = hasSquawkData ? formatDateForCSV(f.date) : "";
        
        // Format action date
        const actionDate = pl.actionDate && String(pl.actionDate).trim() ? formatDateForCSV(pl.actionDate) : "";
        
        // Format squawk
        const squawk = pl.flightSquawk && String(pl.flightSquawk).trim() ? String(pl.flightSquawk).trim() : (noIssuesFlag && hasSquawkData ? "特になし" : "-");
        
        // Format corrective action
        const correctiveAction = pl.correctiveAction && String(pl.correctiveAction).trim() ? String(pl.correctiveAction).trim() : (noIssuesFlag && hasSquawkData ? "特になし" : "-");
        
        // Confirmer (pilot name)
        const confirmer = getPilotDisplayName(f) || "-";

        csvRows.push([
          formatDateForCSV(f.date),
          getPilotDisplayName(f),
          f.purpose,
          f.location,
          f.location,
          f.off,
          f.on,
          f.time,
          f.totalFlightTime,
          safety,
          squawkDate,
          squawk,
          actionDate,
          correctiveAction,
          confirmer
        ].map(escapeCSV).join(","));
      });

      const csvContent = csvRows.join("\n");
      
      // Add BOM for Excel UTF-8 support
      const BOM = "\uFEFF";
      const blob = new Blob([BOM + csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `UAS_FlightRecords_${regId}_${start}_${end}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

    } catch (err) {
      console.error("❌ CSV export error:", err);
      showToast("CSV出力中にエラーが発生しました。", "error");
    }
  });
}
