import { createPDFTemplate } from "./flightReport/template1/pdfTemplate.js";
import { normalizeDronePart, parseDroneValue } from "../shared/constants.js";
import { showToast } from "../shared/toast.js";


export async function savePDF() {
  try {
    const date = new Date().toLocaleDateString("ja-JP");

    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent
    );

    const pilot = document.getElementById("pilotSelect")?.value || "未入力";
    const purpose = document.getElementById("purposeSelect")?.value || "未入力";
    const loc = document.getElementById("flightLocation")?.value || "未入力";

    const droneValue = document.getElementById("droneSelect")?.value || "";
    const droneLabel =
      document
        .querySelector("#droneSelect")
        ?.closest(".form-field")
        ?.querySelector(".selected")
        ?.innerText || "";

    const extractRegId = (value = "") => {
      const parsed = parseDroneValue(value);
      const sym = normalizeDronePart(parsed?.symbol);
      if (sym) return sym;
      const m = String(value || "").match(/JU[0-9A-Z]{6,}/i);
      return m ? String(m[0]).toUpperCase() : "";
    };

    const droneCode = extractRegId(droneValue) || extractRegId(droneLabel) || "-";

    const flightStatus = document.getElementById("flightStatus")?.innerText || "";
    const offMatch = flightStatus.match(/離陸時間：([0-9０-９:：]+)/);
    const onMatch = flightStatus.match(/着陸時間：([0-9０-９:：]+)/);
    const off = offMatch ? offMatch[1].replace("：", ":") : "";
    const on = onMatch ? onMatch[1].replace("：", ":") : "";
    const timeMatch = flightStatus.match(/フライト時間：(.+)/);
    const rawTime = timeMatch ? timeMatch[1].trim() : "";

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

      // HH:MM (or legacy MM:SS)
      m = s.match(/^(\d+):(\d{2})$/);
      if (m) {
        const a = Number(m[1]);
        const b = Number(m[2]);
        if (![a, b].every(Number.isFinite)) return null;
        if (a < 0 || b < 0 || b > 59) return null;
        if (a >= 24) return a * 60 + b; // treat as MM:SS
        return a * 3600 + b * 60; // treat as HH:MM
      }

      return null;
    };

    const formatDurationHHMM = (sec) => {
      const safe = Number.isFinite(sec) ? Math.max(0, Math.floor(sec)) : 0;
      const totalMin = Math.max(0, Math.round(safe / 60));
      const h = Math.floor(totalMin / 60);
      const mi = totalMin % 60;
      const pad = (n) => String(n).padStart(2, "0");
      return `${pad(h)}:${pad(mi)}`;
    };

    const timeSec = parseDurationToSeconds(rawTime);
    const time = Number.isFinite(timeSec) ? formatDurationHHMM(timeSec) : rawTime;

    // Parse segment history lines (rendered by flightControl.js)
    // Example: "1回目 15:28 → 15:34（00:06）"
    const segmentPattern = /^(\d+)回目\s+([0-9０-９]{2}:[0-9０-９]{2})\s+→\s+([0-9０-９]{2}:[0-9０-９]{2})（([0-9０-９]{2}:[0-9０-９]{2})）/gm;
    const segments = [];
    let m;
    while ((m = segmentPattern.exec(flightStatus)) !== null) {
      const idx = Number(m[1]);
      const segOff = (m[2] || "").replaceAll("：", ":");
      const segOn = (m[3] || "").replaceAll("：", ":");
      const segDur = (m[4] || "").replaceAll("：", ":");
      segments.push({ index: Number.isFinite(idx) ? idx : segments.length + 1, off: segOff, on: segOn, duration: segDur });
    }

    const parseHms = (v) => parseDurationToSeconds(v);

    const formatHms = (sec) => formatDurationHHMM(sec);

    const totalSegSec = segments.reduce((sum, s) => {
      const sec = parseHms(s.duration);
      return sum + (Number.isFinite(sec) ? sec : 0);
    }, 0);

    const totalFlightTime = segments.length ? formatHms(totalSegSec) : time;

    const noIssues = document.getElementById("noIssues")?.checked;
    const comment = document.getElementById("landingComment")?.value || "";

    let flightSafety = "-";
    if (noIssues) {
      flightSafety = comment.trim() ? comment.trim() : "特になし";
    } else {
      flightSafety = comment.trim() ? `要確認｜${comment.trim()}` : "要確認";
    }

    const squawk = noIssues ? "異常なし" : "要確認";
    const actionDate = date;
    const actionTaken = noIssues ? "N/A" : "要対応";
    const confirmer = pilot || "管理者";

    /* 2) Render HTML */
    const html = createPDFTemplate({
      date,
      pilot,
      purpose,
      loc,
      off,
      on,
      time,
      segments,
      totalFlightTime,
      incidentDate: date,
      squawk,
      actionDate,
      actionTaken,
      confirmer,
      droneCode,
      flightSafety
    });

    const element = document.createElement("div");
    element.innerHTML = html;
    document.body.appendChild(element);

    /* 3) Xuất PDF */
    if (!isMobile) {
      // 🖥️ PC: GIỮ ĐÚNG CẤU HÌNH CŨ
      await html2pdf()
        .set({
          margin: 5,
          filename: `UAS_JourneyLog_${droneCode}_${date}.pdf`,
          image: { type: "jpeg", quality: 1 },
          html2canvas: { scale: 3, useCORS: true, scrollY: 0 },
          jsPDF: { unit: "mm", format: "a4", orientation: "landscape" }
        })
        .from(element)
        .save();
    } else {
      // 📱 iPhone / mobile: căn GIỮA (margin 2 bên bằng nhau)
      await html2pdf()
        .set({
          margin: [5, 5, 5, 5],   // hai bên bằng nhau
          filename: `UAS_JourneyLog_${droneCode}_${date}.pdf`,
          image: { type: "jpeg", quality: 1 },
          html2canvas: {
            scale: 3,
            useCORS: true,
            scrollY: 0,
            windowWidth: 1050     // khớp với width của journeyLog
          },
          jsPDF: { unit: "mm", format: "a4", orientation: "landscape" }
        })
        .from(element)
        .save();

    }

    element.remove();
    console.log("✅ PDF（様式1）exported successfully!");

  } catch (err) {
    console.error("❌ Error exporting 様式1 PDF:", err);
    showToast("PDF出力中にエラーが発生しました。", "error");
  }
}
