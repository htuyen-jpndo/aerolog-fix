import { createMaintenancePDFPage } from "./pdfTemplateMaintenance.js";
import { showToast } from "../../shared/toast.js";
import { showAlert } from "../../shared/alertModal.js";


const DRONE_REG_MAP = {
  "DJI Mavic 3": "JU32320B7F01",
  "DJI Mavic3 サーマル": "JU3235E70EB9",
  "Matrice350": "JU32275FF7F1",
  "Skydio": "JU3257ACA079",
  // Back-compat: old value used in some pages
  "Autel EVO II": "JU32275FF7F1",
};

const DEFAULT_ITEMS = [
  "定期点検の実施",
  "装備品の交換（交換部品名・部位を記録）",
  "ファームウェア更新 / 設定変更",
  "プロペラ交換 / バランス調整",
  "モーター清掃・点検",
  "通信系統点検（送信機・受信機）",
];

function extractRegId(text = "") {
  const match = String(text).match(/JU[0-9A-Z]{6,}/i);
  return match ? match[0].toUpperCase() : "";
}

function byId(id) { return document.getElementById(id); }

function base64UrlDecode(input) {
  const base64 = String(input).replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "===".slice((base64.length + 3) % 4);
  return atob(padded);
}

function tryGetUserIdFromToken(token) {
  try {
    const parts = String(token).split(".");
    if (parts.length < 2) return null;
    const payloadJson = base64UrlDecode(parts[1]);
    const payload = JSON.parse(payloadJson);
    return payload?.userId ?? payload?.id ?? payload?._id ?? payload?.sub ?? null;
  } catch {
    return null;
  }
}

// Custom items are saved to backend via /api/maintenance/details endpoint
const MAINTENANCE_DETAILS_API = `${API_URL}/api/maintenance/details`;

function getToken() {
  try {
    return localStorage.getItem("token");
  } catch {
    return null;
  }
}

async function loadCustomItems() {
  const token = getToken();
  if (!token) {
    console.log("No token, skipping load custom items");
    return [];
  }

  try {
    // User thường: không cần userId (backend tự động lấy từ token)
    // Admin: có thể thêm userId vào query nếu cần xem của user khác (optional)
    const url = `${MAINTENANCE_DETAILS_API}`;
    console.log("Loading custom items from:", url);
    
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (res.status === 401) {
      console.warn("Unauthorized to load custom items - token invalid or expired");
      // Redirect to login if token is invalid
      window.location.href = "/login";
      return [];
    }
    if (res.status === 403) {
      console.warn("Forbidden to load custom items");
      return [];
    }
    if (!res.ok) {
      const errorText = await res.text();
      console.error("Failed to load custom items:", res.status, errorText);
      return [];
    }

    const data = await res.json();
    console.log("Custom items response:", data);
    
    // API returns array of strings or objects with {id, value}
    // Backend now only returns from UserOption (not from Maintenance records)
    if (Array.isArray(data)) {
      // Filter out default items (in case they were accidentally saved)
      const defaultItemsSet = new Set(DEFAULT_ITEMS);
      
      // Extract values from items (handle both string and object formats)
      const customItems = data
        .filter(Boolean)
        .map(item => {
          // If item is an object with id and value, return the object
          if (typeof item === 'object' && item !== null) {
            return {
              id: item.id,
              value: String(item.value || item.detail || item.item || '').trim()
            };
          }
          // If item is already a string, convert to object format
          const value = String(item).trim();
          return { id: null, value };
        })
        .filter(item => {
          // Exclude default items and empty values
          return item.value && !defaultItemsSet.has(item.value);
        });
      
      console.log("Loaded custom items (excluding defaults):", customItems);
      return customItems;
    }
    
    console.warn("Unexpected response format:", data);
    return [];
  } catch (err) {
    console.error("Failed to load custom items:", err);
    return [];
  }
}

async function saveCustomItem(value) {
  const token = getToken();
  if (!token) {
    console.warn("No token found, cannot save custom item");
    showToast("ログインが必要です");
    return false;
  }

  const trimmedValue = value.trim();
  
  // Prevent saving default items
  if (DEFAULT_ITEMS.includes(trimmedValue)) {
    console.warn("Cannot save default item:", trimmedValue);
    showToast("デフォルト項目は保存できません");
    return false;
  }

  try {
    // User thường: không cần userId (backend tự động lấy từ token)
    // Admin: có thể thêm userId vào body nếu cần tạo cho user khác (optional)
    const requestBody = { detail: trimmedValue };
    console.log("Saving custom item with request:", requestBody);
    
    const res = await fetch(MAINTENANCE_DETAILS_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(requestBody),
    });

    if (res.status === 401) {
      console.warn("Unauthorized to save custom item - token invalid or expired");
      showToast("認証エラーが発生しました。再ログインしてください。");
      window.location.href = "/login";
      return false;
    }
    if (res.status === 403) {
      console.warn("Forbidden to save custom item");
      showToast("この操作を実行する権限がありません");
      return false;
    }
    
    if (!res.ok) {
      let errorMessage = "保存に失敗しました";
      try {
        const errorData = await res.json();
        errorMessage = errorData?.message || errorData?.error || errorMessage;
        console.error("Backend error response:", errorData);
      } catch (e) {
        const errorText = await res.text();
        console.error("Failed to parse error response:", errorText);
      }
      
      console.error("Failed to save custom item:", res.status, errorMessage);
      showToast(`エラー: ${errorMessage}`);
      return false;
    }
    
    const result = await res.json();
    console.log("Custom item saved successfully:", result);
    return true;
  } catch (err) {
    console.error("Failed to save custom item:", err);
    showToast("ネットワークエラーが発生しました");
    return false;
  }
}

function addChecklistItem(value, isChecked = false, itemId = null) {
  const checklist = byId("checklist");
  const el = document.createElement("div");
  el.className = `check-item ${isChecked ? "checked" : ""}`;
  
  // Store itemId as data attribute if available (for future delete functionality)
  if (itemId) {
    el.setAttribute("data-item-id", itemId);
  }
  
  // Escape HTML to prevent XSS
  const escapedValue = value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  
  el.innerHTML = `
    <input type="checkbox" value="${escapedValue}" ${isChecked ? "checked" : ""} hidden>
    <div class="circle-check"><i class="ri-check-line"></i></div>
    <span class="check-text">${escapedValue}</span>
  `;
  
  // Add click handler for the new item
  const checkbox = el.querySelector("input[type='checkbox']");
  el.addEventListener("click", () => {
    if (checkbox.disabled) return;
    checkbox.checked = !checkbox.checked;
    el.classList.toggle("checked", checkbox.checked);
  });
  
  checklist.appendChild(el);
}

// Flag to prevent duplicate initialization
let maintenanceExportInitialized = false;

export async function setupMaintenanceExport() {
  // Prevent duplicate initialization
  if (maintenanceExportInitialized) {
    console.log("setupMaintenanceExport already initialized, skipping...");
    return;
  }
  maintenanceExportInitialized = true;

  const checklist = byId("checklist");
  if (!checklist) {
    console.warn("Checklist element not found");
    return;
  }
  
  function renderChecklist(customItems = []) {
    // Save current checked state before clearing
    const checkedValues = new Set(
      [...checklist.querySelectorAll("input[type='checkbox']:checked")].map(cb => cb.value)
    );
    
    checklist.innerHTML = "";
    
    // Render default items
    DEFAULT_ITEMS.forEach(item => {
      addChecklistItem(item, checkedValues.has(item));
    });
    
    // Render custom items from backend
    // customItems can be array of strings or array of objects with {id, value}
    customItems.forEach(item => {
      const value = typeof item === 'string' ? item : (item.value || item);
      if (value) {
        addChecklistItem(value, checkedValues.has(value), item.id);
      }
    });
  }
  
  // Load custom items from backend and render
  console.log("Setting up maintenance export, loading custom items...");
  const customItems = await loadCustomItems();
  console.log("Custom items loaded:", customItems);
  renderChecklist(customItems);
  console.log("Checklist rendered with", DEFAULT_ITEMS.length, "default items and", customItems.length, "custom items");

  // Remove existing event listeners by cloning and replacing elements
  const toggleAllBtn = byId("toggleAllMaintenance");
  const addCustomBtn = byId("addCustom");
  const saveRecordsBtn = byId("saveRecords");
  const exportPDFBtn = byId("exportPDF");

  // Toggle all functionality
  if (toggleAllBtn) {
    toggleAllBtn.replaceWith(toggleAllBtn.cloneNode(true));
    byId("toggleAllMaintenance").addEventListener("click", () => {
    const checkboxes = checklist.querySelectorAll("input[type='checkbox']");
    if (checkboxes.length === 0) return;
    
    // Check if all are checked (only non-disabled)
    const activeBoxes = Array.from(checkboxes).filter(cb => !cb.disabled);
    if (activeBoxes.length === 0) return;
    
    const allChecked = activeBoxes.every(cb => cb.checked);
    
    // Toggle all checkboxes
    activeBoxes.forEach(cb => {
      cb.checked = !allChecked;
      // Update visual state
      const item = cb.closest(".check-item");
      if (item) {
        item.classList.toggle("checked", cb.checked);
      }
    });
  });
  }

  // Add custom item functionality
  if (addCustomBtn) {
    addCustomBtn.replaceWith(addCustomBtn.cloneNode(true));
    byId("addCustom").addEventListener("click", async () => {
      const val = byId("customItem").value.trim();
      if (!val) return;
      
      // Check if item already exists (in both default and custom items)
      const existingItems = [...checklist.querySelectorAll(".check-item .check-text")].map(el => el.textContent.trim());
      if (existingItems.includes(val)) {
        showToast("既に存在します");
        return;
      }
      
      // Prevent adding default items as custom items
      if (DEFAULT_ITEMS.includes(val)) {
        showToast("この項目は既にデフォルト項目として存在します");
        return;
      }
      
      // Save to backend (only custom items, not default items)
      console.log("Saving custom item:", val);
      const saved = await saveCustomItem(val);
      
      if (!saved) {
        // Error message already shown in saveCustomItem
        return; // Don't add to UI if save failed
      }
      
      // Reload all custom items from backend to ensure sync
      console.log("Reloading custom items after save...");
      const allCustomItems = await loadCustomItems();
      
      // Re-render checklist with updated custom items (preserves checked state)
      renderChecklist(allCustomItems);
      
      byId("customItem").value = "";
      showToast("✅ 追加しました");
    });
  }

  // Save records functionality
  if (saveRecordsBtn) {
    saveRecordsBtn.replaceWith(saveRecordsBtn.cloneNode(true));
    byId("saveRecords").addEventListener("click", async () => {
    const data = getFormData();
    if (!data) return;
    try {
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


      // const res = await fetch(API_URL, {
        const res = await fetch(`${API_URL}/api/maintenance`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify([data]),
      });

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
        let errorMessage = "保存に失敗しました";
        try {
          const errorData = await res.json();
          errorMessage = errorData.message || errorMessage;
        } catch {
          try {
            const errorText = await res.text();
            errorMessage = errorText || errorMessage;
          } catch {
            // Use default error message
          }
        }
        throw new Error(errorMessage);
      }
      // alert(" 保存しました。");
      showToast("保存しました");
    } catch (e) {
      console.error(e);
      showToast("サーバーエラーが発生しました。", "error");
    }
  });
  }

  const backBtn = document.getElementById("backBtn");
  if (backBtn) {
    backBtn.onclick = () => {
      // window.location.href = "/pages/home/home.html";
      window.location.href = "/home";
    };
  }
  
  // Export PDF functionality
  if (exportPDFBtn) {
    exportPDFBtn.replaceWith(exportPDFBtn.cloneNode(true));
    byId("exportPDF").addEventListener("click", async () => {
    const record = getFormData();
    if (!record) return;

    const shadowHost = document.createElement("div");
    shadowHost.style.position = "absolute";
    shadowHost.style.left = "-2000px";
    shadowHost.style.top = "0";
    shadowHost.style.width = "980px";
    shadowHost.style.background = "#fff";
    document.body.appendChild(shadowHost);

    const shadow = shadowHost.attachShadow({ mode: "open" });
    const pdfRoot = document.createElement("div");
    pdfRoot.innerHTML = createMaintenancePDFPage({ regId: record.regId, rows: [record], isLast: true, pageNumber: 1 });
    shadow.appendChild(pdfRoot);

    if (document.fonts?.ready) await document.fonts.ready;
    await new Promise(r => setTimeout(r, 250));

    await html2pdf()
      .set({
        margin: 0,
        html2canvas: {
          scale: 2,
          useCORS: true,
          backgroundColor: "#fff",
          scrollX: 0,
          scrollY: 0
        },
        jsPDF: { unit: "mm", format: "a4", orientation: "landscape" },
      })
      .from(pdfRoot)
      .save(`UAS_Maintenance_${record.regId}_${record.date}.pdf`);

    shadowHost.remove();
  });
  }
}

function getFormData() {
  const d = byId("maintenanceDrone").value;
  const engineerInput = byId("maintenanceEngineer");
  const e = engineerInput?.value || "";
  const date = byId("maintenanceDate").value;

  if (!d || !e || !date) {
    showAlert("ドローン・実施者・日付を入力してください。", "注意", "warning");
    return null;
  }

  const detail = [...byId("checklist").querySelectorAll("input:checked")].map(i => i.value).join("、");

  // Chuyển đổi ngày tháng về đúng múi giờ Asia/Tokyo
  const formattedDate = new Date(new Date(date).toLocaleString("en-US", { timeZone: "Asia/Tokyo" }))
    .toISOString()
    .split("T")[0];  // Định dạng thành YYYY-MM-DD

  const regFromDataset = byId("maintenanceDrone")?.dataset?.reg || "";
  const regFromValue = extractRegId(d);

  return {
    regId: regFromDataset || regFromValue || DRONE_REG_MAP[d] || "-",
    date: formattedDate,  // Lưu ngày đã chuẩn hóa
    droneId: byId("maintenanceDrone")?.dataset?.optionId || undefined,
    drone: d,
    engineer: e,
    engineerId: engineerInput?.dataset?.optionId || "",
    place: byId("maintenancePlace").value.trim(),
    total: byId("maintenanceTotalTime").value.trim(),
    reason: byId("maintenanceReason").value.trim(),
    remarks: byId("maintenanceRemarks").value.trim(),
    detail,
  };
}
