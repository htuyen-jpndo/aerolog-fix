// ===============================
// CHECKLIST DATA
// ===============================
export const preFlightChecks = [
  "機体全般 UAS GENERAL：機器の取り付け状態（ネジ、コネクタ、ケーブル等）",
  "プロペラ PROPELLER(S)：外観、損傷、ゆがみ",
  "フレーム FLAME：外観、損傷、ゆがみ",
  "通信系統 COMMUNICATION SYSTEM：機体と操縦装置の通信品質の健全性",
  "推進系統 PROPULSION SYSTEM：モーター又は発動機の健全性",
  "電源系統 POWER SYSTEM：機体及び操縦装置の電源の健全性",
  "自動制御系統 AUTOMATIC CONTROL SYSTEM：飛行制御装置の健全性",
  "操縦装置 FLIGHT CONTROL SYSTEM：外観、スティックの健全性、スイッチの健全性",
  "バッテリー、燃料 BATTERY, FUEL：バッテリーの充電状況、残燃料表示機能の健全性",
  "ホバリング安定性確認",
  "操縦操作確認"
];

// export const postFlightChecks = [
//   "モーター始動・停止確認",
//   "ホバリング安定性確認",
//   "センサ健全性確認",
//   "操縦操作確認",
//   "帰還地点確認"
// ];

// ===============================
// CHECK IF ALL ITEMS ARE CHECKED (have a status)
// ===============================
function areAllCheckboxesChecked() {
  const preCheckList = document.getElementById("preCheckList");
  // const postCheckList = document.getElementById("postCheckList");
  
  // If either checklist container doesn't exist, show fields (default to showing)
  if (!preCheckList /* || !postCheckList */) return false;
  
  const preItems = preCheckList.querySelectorAll(".check-item:not(.check-item-header)");
  // const postItems = postCheckList.querySelectorAll(".check-item");
  
  // If no items exist, show fields (default to showing)
  if (preItems.length === 0 /* && postItems.length === 0 */) return false;
  
  const allPreChecked = preItems.length === 0 || 
    Array.from(preItems).every(item => item.dataset.status !== "");
  // const allPostChecked = postItems.length === 0 || 
  //   Array.from(postItems).every(item => item.dataset.status !== "");
  
  return allPreChecked /* && allPostChecked */;
}

// ===============================
// VALIDATE CHECKLIST - Check if all items have been checked
// ===============================
export async function validateChecklist() {
  const { showAlert } = await import("../shared/alertModal.js");
  
  const uncheckedItems = [];
  document.querySelectorAll("#preCheckList .check-item:not(.check-item-header)").forEach(row => {
    const item = row.dataset.checkItem;
    const status = row.dataset.status;
    if (item && !status) {
      uncheckedItems.push(item);
    }
  });
  
  if (uncheckedItems.length > 0) {
    const itemsList = uncheckedItems.slice(0, 3).join("、");
    const moreText = uncheckedItems.length > 3 ? `他${uncheckedItems.length - 3}項目` : "";
    const message = `点検項目を確認してください。\nすべての項目について「正常」または「異常」を選択してください。`;
    await showAlert(message, "点検項目の確認", "warning");
    return false;
  }
  
  return true;
}

// ===============================
// UPDATE ISSUE FIELDS VISIBILITY
// ===============================
function updateIssueFieldsVisibility() {
  // Removed: No longer controls issueFieldsContainer visibility
  // Visibility is now controlled by the noIssues checkbox in postLanding.html
  return;
}

// ===============================
// RENDER CHECKLIST – Two button UI (正常 / 異常)
// ===============================
export function renderChecklist(list, targetId) {
  const root = document.getElementById(targetId);
  root.innerHTML = "";

  // Add header rows - 2 headers cho desktop/iPad (mỗi cột 1 header), mobile sẽ ẩn header thứ 2
  const headerRow1 = document.createElement("div");
  headerRow1.className = "check-item check-item-header";
  headerRow1.innerHTML = `
    <span class="check-text check-header-text"></span>
    <div class="check-buttons">
      <div class="check-header-label">正常</div>
      <div class="check-header-label">異常</div>
    </div>
  `;
  root.appendChild(headerRow1);

  const headerRow2 = document.createElement("div");
  headerRow2.className = "check-item check-item-header check-item-header-second";
  headerRow2.innerHTML = `
    <span class="check-text check-header-text"></span>
    <div class="check-buttons">
      <div class="check-header-label">正常</div>
      <div class="check-header-label">異常</div>
    </div>
  `;
  root.appendChild(headerRow2);

  list.forEach(item => {
    const row = document.createElement("div");
    row.className = "check-item";
    row.dataset.checkItem = item;
    row.dataset.status = ""; // "normal", "abnormal", or ""

    // UI với text và hai nút tròn: 正常 và 異常
    row.innerHTML = `
      <span class="check-text">${item}</span>
      <div class="check-buttons">
        <button type="button" class="check-btn check-btn-normal" data-status="normal" title="正常">
          <i class="ri-check-line btn-icon"></i>
          <span class="btn-text">正常</span>
        </button>
        <button type="button" class="check-btn check-btn-abnormal" data-status="abnormal" title="異常">
          <i class="ri-close-line btn-icon"></i>
          <span class="btn-text">異常</span>
        </button>
      </div>
    `;

    // Click vào nút 正常
    const normalBtn = row.querySelector(".check-btn-normal");
    normalBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const currentStatus = row.dataset.status;
      
      if (currentStatus === "normal") {
        // Nếu đã chọn normal, bỏ chọn
        row.dataset.status = "";
        normalBtn.classList.remove("active");
        row.classList.remove("checked-normal");
      } else {
        // Chọn normal, bỏ chọn abnormal nếu có
        row.dataset.status = "normal";
        normalBtn.classList.add("active");
        row.querySelector(".check-btn-abnormal").classList.remove("active");
        row.classList.remove("checked-abnormal");
        row.classList.add("checked-normal");
        
        // Đóng remarks editor nếu đang mở
        const nextSibling = row.nextElementSibling;
        if (nextSibling && nextSibling.classList.contains("remarks-editor") && nextSibling.dataset.item === item) {
          nextSibling.remove();
        }
      }
      
      updateIssueFieldsVisibility();
    });

    // Click vào nút 異常
    const abnormalBtn = row.querySelector(".check-btn-abnormal");
    abnormalBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const currentStatus = row.dataset.status;
      const wasAbnormal = currentStatus === "abnormal";
      
      if (wasAbnormal) {
        // Nếu đã chọn abnormal, bỏ chọn
        row.dataset.status = "";
        abnormalBtn.classList.remove("active");
        row.classList.remove("checked-abnormal");
        
        // Đóng remarks editor nếu đang mở
        const nextSibling = row.nextElementSibling;
        if (nextSibling && nextSibling.classList.contains("remarks-editor") && nextSibling.dataset.item === item) {
          nextSibling.remove();
        }
      } else {
        // Chọn abnormal, bỏ chọn normal nếu có
        row.dataset.status = "abnormal";
        abnormalBtn.classList.add("active");
        row.querySelector(".check-btn-normal").classList.remove("active");
        row.classList.remove("checked-normal");
        row.classList.add("checked-abnormal");
        
        // Tự động mở remarks editor
        toggleRemarksEditor(row, item, true);
      }
      
      updateIssueFieldsVisibility();
    });

    root.appendChild(row);
  });
  
  // Update visibility after rendering
  updateIssueFieldsVisibility();
}

// ===============================
// TOGGLE REMARKS EDITOR
// ===============================
function toggleRemarksEditor(row, item, autoOpen = false) {
  // Check if device is mobile
  const isMobile = window.innerWidth <= 600;
  
  // Check if remarks editor already exists - look for editor right after this row
  let existingEditor = row.nextElementSibling;
  if (existingEditor && existingEditor.classList.contains("remarks-editor")) {
    // Verify it's for the same item by checking data attribute
    const editorItem = existingEditor.dataset.item;
    if (editorItem === item) {
      // Editor exists for this item
      if (!autoOpen) {
        // Close existing editor only if not auto-opening
        existingEditor.remove();
        return;
      } else {
        // If auto-opening and editor already exists, just focus it
        const textarea = existingEditor.querySelector(".remarks-textarea");
        if (textarea) {
          textarea.focus();
        }
        return;
      }
    }
  }

  // Get existing remarks if any
  const existingRemarks = row.dataset.remarks || "";

  // Create remarks editor
  const remarksEditor = document.createElement("div");
  remarksEditor.className = "remarks-editor";
  remarksEditor.dataset.item = item; // Store item reference for easy lookup
  if (!isMobile) {
    remarksEditor.classList.add("remarks-editor-inline");
  }
  remarksEditor.innerHTML = `
    <label class="remarks-label">備考 / REMARKS</label>
    <textarea class="remarks-textarea" rows="2" placeholder="備考を入力してください">${existingRemarks}</textarea>
    <div class="remarks-buttons">
      <button type="button" class="btn btn-save-remarks">保存</button>
      <button type="button" class="btn btn-cancel-remarks">${autoOpen ? '閉じる' : 'キャンセル'}</button>
    </div>
  `;

  // Insert after the row
  // On mobile: normal spacing
  // On desktop/tablet: will be styled to appear inline below the item
  row.insertAdjacentElement("afterend", remarksEditor);

  // Save button handler
  const saveBtn = remarksEditor.querySelector(".btn-save-remarks");
  saveBtn.addEventListener("click", () => {
    const textarea = remarksEditor.querySelector(".remarks-textarea");
    const remarks = textarea.value.trim();
    
    // Store remarks in dataset
    row.dataset.remarks = remarks;
    
    // Trigger event to save remarks
    const event = new CustomEvent("checklist-remarks-changed", {
      detail: { item, remarks }
    });
    document.dispatchEvent(event);
    
    // Close editor
    remarksEditor.remove();
  });

  // Cancel/Close button handler
  const cancelBtn = remarksEditor.querySelector(".btn-cancel-remarks");
  cancelBtn.addEventListener("click", () => {
    // Nếu auto-open và không có remarks, có thể uncheck checkbox
    if (autoOpen) {
      const textarea = remarksEditor.querySelector(".remarks-textarea");
      const remarks = textarea.value.trim();
      if (!remarks) {
        // Nếu không có remarks và đang auto-open, uncheck checkbox
        const box = row.querySelector("input");
        if (box && box.checked) {
          box.checked = false;
          row.classList.remove("checked");
        }
      }
    }
    remarksEditor.remove();
  });

  // Focus textarea
  const textarea = remarksEditor.querySelector(".remarks-textarea");
  textarea.focus();
}

// ===============================
// RESET CHECKLIST (new flight entry)
// ===============================
export function resetChecklistForm() {
  document.querySelectorAll("#preCheckList .check-item:not(.check-item-header)").forEach((row) => {
    const item = row.dataset.checkItem;
    row.dataset.status = "";
    row.dataset.remarks = "";

    row.querySelector(".check-btn-normal")?.classList.remove("active");
    row.querySelector(".check-btn-abnormal")?.classList.remove("active");
    row.classList.remove("checked-normal", "checked-abnormal", "checked");

    const nextSibling = row.nextElementSibling;
    if (nextSibling?.classList.contains("remarks-editor") && nextSibling.dataset.item === item) {
      nextSibling.remove();
    }
  });

  const notesTextarea = document.getElementById("checklistNotes");
  if (notesTextarea) notesTextarea.value = "";

  updateIssueFieldsVisibility();
}

// ===============================
// TOGGLE ALL - Set all items to normal
// ===============================
export function toggleAll(targetId) {
  const rows = document.querySelectorAll(`#${targetId} .check-item:not(.check-item-header)`);
  
  // Check if all items are already set to normal
  const allNormal = rows.length > 0 && 
    Array.from(rows).every(r => r.dataset.status === "normal");

  rows.forEach(r => {
    const normalBtn = r.querySelector(".check-btn-normal");
    const abnormalBtn = r.querySelector(".check-btn-abnormal");
    const item = r.dataset.checkItem;
    
    if (allNormal) {
      // Uncheck all
      r.dataset.status = "";
      normalBtn.classList.remove("active");
      abnormalBtn.classList.remove("active");
      r.classList.remove("checked-normal", "checked-abnormal");
      
      // Close remarks editor if open
      const nextSibling = r.nextElementSibling;
      if (nextSibling && nextSibling.classList.contains("remarks-editor") && nextSibling.dataset.item === item) {
        nextSibling.remove();
      }
    } else {
      // Set all to normal (default behavior)
      r.dataset.status = "normal";
      normalBtn.classList.add("active");
      abnormalBtn.classList.remove("active");
      r.classList.remove("checked-abnormal");
      r.classList.add("checked-normal");
      
      // Close remarks editor if open
      const nextSibling = r.nextElementSibling;
      if (nextSibling && nextSibling.classList.contains("remarks-editor") && nextSibling.dataset.item === item) {
        nextSibling.remove();
      }
    }
  });
  
  // Update visibility after toggle all
  updateIssueFieldsVisibility();
}

// ===============================
// RESTORE REMARKS AND NOTES
// ===============================
export function restoreChecklistData(checklistRemarks = [], checklistNotes = "", checklistStatuses = []) {
  // Restore status for each item (normal or abnormal)
  if (Array.isArray(checklistStatuses)) {
    checklistStatuses.forEach(({ item, status }) => {
      if (item && status) {
        const row = document.querySelector(`#preCheckList .check-item[data-check-item="${item}"]`);
        if (row) {
          row.dataset.status = status; // "normal" or "abnormal"
          
          // Update button states
          const normalBtn = row.querySelector(".check-btn-normal");
          const abnormalBtn = row.querySelector(".check-btn-abnormal");
          
          if (status === "normal") {
            normalBtn?.classList.add("active");
            abnormalBtn?.classList.remove("active");
            row.classList.add("checked-normal");
            row.classList.remove("checked-abnormal");
          } else if (status === "abnormal") {
            abnormalBtn?.classList.add("active");
            normalBtn?.classList.remove("active");
            row.classList.add("checked-abnormal");
            row.classList.remove("checked-normal");
          }
        }
      }
    });
  }
  
  // Restore remarks for each item
  if (Array.isArray(checklistRemarks)) {
    checklistRemarks.forEach(({ item, remarks }) => {
      if (item && remarks) {
        const row = document.querySelector(`#preCheckList .check-item[data-check-item="${item}"]`);
        if (row) {
          row.dataset.remarks = remarks;
        }
      }
    });
  }

  // Restore notes
  const notesTextarea = document.getElementById("checklistNotes");
  if (notesTextarea && checklistNotes) {
    notesTextarea.value = checklistNotes;
  }
}
