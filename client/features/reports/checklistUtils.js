// features/reports/checklistUtils.js
import { preFlightChecks /*, postFlightChecks */ } from "../checklist/checklist.js";

export const normalize = (s) =>
  String(s || "")
    .replace(/　+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Lưu cả item gốc và normalized để matching chính xác
export const ALL_ITEMS = preFlightChecks; // Dùng item gốc, không normalize
export const ALL_ITEMS_NORMALIZED = Array.from(
  new Set([...preFlightChecks /*, ...postFlightChecks */].map(normalize))
);

export function fillMissingItems(checkedRecords, checklistRemarks = []) {
  // Tạo map để tra cứu remarks nhanh
  const remarksMap = new Map();
  if (Array.isArray(checklistRemarks)) {
    checklistRemarks.forEach(({ item, remarks }) => {
      if (item && remarks && String(remarks).trim()) {
        const key = normalize(item);
        if (key) {
          remarksMap.set(key, String(remarks).trim());
        }
      }
    });
  }

  // Tạo map các item với status của chúng (format mới: {item, status})
  const statusMap = new Map();
  (checkedRecords || []).forEach((r) => {
    let item, status;
    if (typeof r === "string") {
      // Format cũ: chỉ là string → coi như "abnormal" (backward compatibility)
      item = r;
      status = "abnormal";
    } else if (r && typeof r === "object") {
      // Format mới: {item, status} hoặc {item}
      item = r.item;
      status = r.status || "abnormal"; // Default to abnormal nếu không có status
    } else {
      return;
    }
    
    if (item) {
      const key = normalize(item);
      if (key) {
        statusMap.set(key, status);
      }
    }
  });

  // Với mỗi item trong ALL_ITEMS (item gốc, chưa normalize):
  // - Nếu có status "normal" → "正常" (OK)
  // - Nếu có status "abnormal" → "異常" (NG)
  // - Nếu không có trong checkedRecords → "正常" (OK) - mặc định
  // - Nếu có remarks thì hiển thị remarks (thường chỉ có khi abnormal)
  return ALL_ITEMS.map((item) => {
    const key = normalize(item); // Normalize để match
    const itemStatus = statusMap.get(key);
    const hasRemarks = remarksMap.has(key);
    
    // Logic: 
    // - status "normal" → "正常" (OK)
    // - status "abnormal" → "異常" (NG)
    // - không có trong checkedRecords → "正常" (OK) - mặc định
    let status;
    if (itemStatus === "normal") {
      status = "OK"; // 正常
    } else if (itemStatus === "abnormal") {
      status = "NG"; // 異常
    } else {
      status = "OK"; // 正常 - mặc định nếu không có trong checkedRecords
    }
    
    // Hiển thị remarks nếu có (match bằng normalized key)
    const remarks = hasRemarks ? remarksMap.get(key) : "";
    
    // Trả về item gốc (chưa normalize) để hiển thị đúng
    return {
      item: item, // Dùng item gốc để hiển thị
      status: status,
      remarks: remarks,
    };
  });
}

