import { getToken, getUserIdFromToken, clearAuthData } from "../shared/authUtils.js";
import { showToast } from "../shared/toast.js";
import { showAlert, showConfirm } from "../shared/alertModal.js";

let editingPilotId = null;

export function setupRegistrationPilotSection(apiBase) {
  const addBtn = document.getElementById("registrationPilotAddBtn");
  const nameInput = document.getElementById("registrationPilotName");
  const listContainer = document.getElementById("registeredPilotList");

  if (!addBtn && !listContainer) return;

  const cancelBtn = document.getElementById("registrationPilotCancelBtn");
  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => {
      editingPilotId = null;
      setRegistrationFormEditable(false);
      clearPilotForm();
    });
  }

  if (addBtn && nameInput) {
    addBtn.addEventListener("click", async () => {
      const value = (nameInput.value || "").trim();
      if (!value) {
        showAlert("氏名を入力してください。", "注意", "warning");
        nameInput.focus();
        return;
      }

      const token = getToken();
      if (!token) {
        showAlert("ログインしてください。", "注意", "warning");
        return;
      }

      if (!editingPilotId) {
        const allowCreate = await canCreatePilotByPlan(apiBase, token);
        if (!allowCreate) return;
      }

      try {
        const payload = buildPilotPayload(value);
        const url = editingPilotId
          ? `${apiBase}/api/pilots/${editingPilotId}`
          : `${apiBase}/api/pilots`;
        const res = await fetch(url, {
          method: editingPilotId ? "PATCH" : "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        });
        if (res.status === 401 || res.status === 403) {
          handleAuthError();
          return;
        }
        if (!res.ok) {
          const errorText = await safeReadError(res);
          console.error(editingPilotId ? "Update" : "Create", "pilot failed:", res.status, errorText);
          showToast(editingPilotId ? "更新に失敗しました" : "追加に失敗しました", "error");
          return;
        }

        if (editingPilotId) {
          editingPilotId = null;
          setRegistrationFormEditable(false);
          clearPilotForm();
          showToast("更新しました", "success");
        } else {
          clearPilotForm();
          showToast("追加しました", "success");
        }

        try {
          window.dispatchEvent(
            new CustomEvent("user-options-changed", {
              detail: { type: "pilot", action: "add", value },
            })
          );
        } catch (e) {
          console.warn("Failed to dispatch user-options-changed", e);
        }

        try {
          localStorage.setItem("user-options-changed", String(Date.now()));
        } catch (e) {
          console.warn("Failed to update user-options-changed", e);
        }

        if (listContainer) {
          await refreshRegistrationPilotList(listContainer, apiBase);
        }
      } catch (err) {
        console.error("Create/Update pilot failed", err);
        showToast(editingPilotId ? "更新に失敗しました" : "追加に失敗しました", "error");
      }
    });
  }

  if (listContainer) {
    refreshRegistrationPilotList(listContainer, apiBase);
  }
}

function normalizeAccountType(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function isPersonalAccountType(value) {
  const v = normalizeAccountType(value);
  return ["personal", "individual", "個人", "ca nhan", "cá nhân"].includes(v);
}

async function getCurrentAccountType(apiBase, token) {
  try {
    const res = await fetch(`${apiBase}/api/users/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return "";
    const me = await res.json();
    const latestPaid = me?.payments?.latestPaid || me?.payment || null;
    return (
      latestPaid?.accountType ||
      me?.accountType ||
      me?.user?.accountType ||
      ""
    );
  } catch (err) {
    console.warn("Failed to resolve account type", err);
    return "";
  }
}

async function canCreatePilotByPlan(apiBase, token) {
  const accountType = await getCurrentAccountType(apiBase, token);
  if (!isPersonalAccountType(accountType)) {
    return true;
  }

  try {
    const res = await fetch(`${apiBase}/api/pilots`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return true;
    const pilots = await res.json();
    const pilotCount = Array.isArray(pilots) ? pilots.length : 0;
    if (pilotCount >= 1) {
      const shouldUpgrade = await showConfirm(
        "個人プランでは、操縦者を1名までしか登録できません。\n既存の操縦者をご利用いただくか、法人プランへアップグレードしてください。",
        "プラン制限",
        {
          confirmText: "プランをアップグレード",
          cancelText: "閉じる",
          confirmClass: "btn-alert-primary",
        }
      );
      if (shouldUpgrade) {
        window.location.href = "/#pricing";
      }
      return false;
    }
  } catch (err) {
    console.warn("Failed to validate pilot limit by plan", err);
  }

  return true;
}

function buildPilotPayload(name) {
  const payload = {
    fullName: name,
    birthDate: getInputValue("registrationPilotDob"),
    organization: getInputValue("registrationPilotOrg"),
    phone: getInputValue("registrationPilotPhone"),
    email: getInputValue("registrationPilotEmail"),
    emergencyContact: getInputValue("registrationPilotEmergency"),
    certificateType: getInputValue("registrationPilotCertType"),
    limitation: getInputValue("registrationPilotCertLimit"),
    certificateNumber: getInputValue("registrationPilotCertNumber"),
    issuedDate: getInputValue("registrationPilotCertIssued"),
    expiredDate: getInputValue("registrationPilotCertExpiry"),
    medicalCheckDate: getInputValue("registrationPilotMedicalDate"),
  };

  Object.keys(payload).forEach((key) => {
    if (payload[key] === "") delete payload[key];
  });
  return payload;
}

function getInputValue(id) {
  return document.getElementById(id)?.value || "";
}

function setEl(id, value) {
  const el = document.getElementById(id);
  if (el) el.value = value ?? "";
}

function clearPilotForm() {
  setEl("registrationPilotName", "");
  setEl("registrationPilotDob", "");
  setEl("registrationPilotOrg", "");
  setEl("registrationPilotPhone", "");
  setEl("registrationPilotEmail", "");
  setEl("registrationPilotEmergency", "");
  setEl("registrationPilotCertType", "");
  setEl("registrationPilotCertLimit", "");
  setEl("registrationPilotCertNumber", "");
  setEl("registrationPilotCertIssued", "");
  setEl("registrationPilotCertExpiry", "");
  setEl("registrationPilotMedicalDate", "");
}

function fillPilotForm(item) {
  if (!item) return;
  setEl("registrationPilotName", item.name);
  setEl("registrationPilotDob", item.dob);
  setEl("registrationPilotOrg", item.org);
  setEl("registrationPilotPhone", item.phone);
  setEl("registrationPilotEmail", item.email);
  setEl("registrationPilotEmergency", item.emergency);
  setEl("registrationPilotCertType", item.certType);
  setEl("registrationPilotCertLimit", item.certLimit);
  setEl("registrationPilotCertNumber", item.certNumber);
  setEl("registrationPilotCertIssued", item.certIssued);
  setEl("registrationPilotCertExpiry", item.certExpiry);
  setEl("registrationPilotMedicalDate", item.medicalDate);
}

function setRegistrationFormEditable(editing) {
  const addBtn = document.getElementById("registrationPilotAddBtn");
  const cancelBtn = document.getElementById("registrationPilotCancelBtn");
  if (!addBtn) return;
  if (editing) {
    addBtn.innerHTML = '<i class="ri-save-line"></i> 更新';
    if (cancelBtn) cancelBtn.style.display = "";
  } else {
    addBtn.innerHTML = '<i class="ri-database-2-line"></i> 追加';
    if (cancelBtn) cancelBtn.style.display = "none";
  }
}

function handleAuthError() {
  clearAuthData();
  window.location.href = "/login";
}

async function safeReadError(res) {
  try {
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const data = await res.json();
      return data?.message || JSON.stringify(data);
    }
    return await res.text();
  } catch (e) {
    return "";
  }
}

function normalizeDurationToMinutes(value) {
  if (value == null) return 0;
  const str = String(value).trim();
  if (!str) return 0;

  if (str.includes(":")) {
    const parts = str.split(":");
    const h = Number(parts[0] ?? 0);
    const m = Number(parts[1] ?? 0);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
    return Math.max(0, Math.floor(h) * 60 + Math.floor(m));
  }

  const seconds = Number(str);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.max(0, Math.floor(seconds / 60));
  }

  return 0;
}

function formatMinutesToHM(totalMinutes) {
  const safeMin = Math.max(0, Math.floor(totalMinutes || 0));
  const h = String(Math.floor(safeMin / 60)).padStart(2, "0");
  const m = String(safeMin % 60).padStart(2, "0");
  return `${h}:${m}`;
}

async function getPilotFlightTotals(apiBase) {
  const token = getToken();
  if (!token) return new Map();

  try {
    const res = await fetch(`${apiBase}/api/flights`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return new Map();
    const data = await res.json();
    let flights = Array.isArray(data) ? data : data.flights || [];

    const currentUserId = getUserIdFromToken(token);
    const currentUserName = localStorage.getItem("userName");
    if (currentUserId) {
      flights = flights.filter((f) => f.userId === currentUserId || f.user?.id === currentUserId);
    } else if (currentUserName) {
      flights = flights.filter((f) => f.pilot === currentUserName);
    }

    const totals = new Map();
    flights.forEach((flight) => {
      const pilotId = (flight?.pilotId || "").trim();
      const pilotName = (flight?.pilot || "").trim();
      if (!pilotId && !pilotName) return;

      let minutes = 0;
      if (flight.durationFormatted) {
        minutes = normalizeDurationToMinutes(flight.durationFormatted);
      } else if (flight.duration !== undefined && flight.duration !== null) {
        minutes = normalizeDurationToMinutes(flight.duration);
      }

      if (minutes <= 0) return;
      if (pilotId) {
        totals.set(pilotId, (totals.get(pilotId) || 0) + minutes);
      }
      if (pilotName) {
        totals.set(pilotName, (totals.get(pilotName) || 0) + minutes);
      }
    });

    return totals;
  } catch (err) {
    console.warn("Failed to load flight totals", err);
    return new Map();
  }
}

async function refreshRegistrationPilotList(container, apiBase) {
  const token = getToken();
  const totalsMap = await getPilotFlightTotals(apiBase);

  if (!token) {
    container.innerHTML = '<div class="pilot-list-empty">ログインが必要です。</div>';
    return;
  }

  try {
    const res = await fetch(`${apiBase}/api/pilots`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401 || res.status === 403) {
      handleAuthError();
      return;
    }
    if (!res.ok) throw new Error("load pilot options failed");
    const data = await res.json();

    const items = (Array.isArray(data) ? data : [])
      .map((item) => normalizePilotItem(item))
      .filter((item) => item.name);

    renderRegistrationPilotRows(container, items, totalsMap, apiBase);
  } catch (err) {
    console.error("Load pilot options failed", err);
    container.innerHTML = '<div class="pilot-list-empty">データの取得に失敗しました。</div>';
  }
}

function normalizePilotItem(item) {
  return {
    id: item?.id || item?._id || item?.pilotId || "",
    name: item?.fullName || item?.name || item?.pilotName || item?.value || "",
    dob: item?.birthDate || item?.dob || item?.dateOfBirth || "",
    org: item?.organization || item?.org || item?.affiliation || item?.company || "",
    phone: item?.phone || item?.phoneNumber || item?.tel || "",
    email: item?.email || item?.mail || "",
    emergency: item?.emergencyContact || item?.emergency || item?.emergencyPhone || "",
    certType: item?.certificateType || item?.certType || item?.licenseType || "",
    certLimit: item?.limitation || item?.certificateLimit || item?.certLimit || item?.licenseLimit || "",
    certNumber: item?.certificateNumber || item?.certNumber || item?.licenseNumber || "",
    certIssued: item?.issuedDate || item?.certificateIssuedAt || item?.certIssued || "",
    certExpiry: item?.expiredDate || item?.certificateExpiresAt || item?.certExpiry || "",
    totalFlightHours: item?.totalFlightHours ?? item?.totalFlightTime ?? "",
    medicalDate: item?.medicalCheckDate || item?.medicalDate || item?.healthCheckDate || "",
    createdAt: item?.createdAt || item?.created_at || "",
  };
}

function renderRegistrationPilotRows(container, items, totalsMap = new Map(), apiBase = "") {
  container.innerHTML = "";
  if (!items || items.length === 0) {
    container.innerHTML = '<div class="pilot-list-empty">登録済みの操縦者はありません。</div>';
    return;
  }

  const fragment = document.createDocumentFragment();
  items.forEach((item) => {
    const row = document.createElement("div");
    row.className = "pilot-table-row";
    const createdAt = item?.createdAt
      ? new Date(item.createdAt).toLocaleDateString("ja-JP")
      : "-";
    const totalMinutesFromFlights =
      totalsMap.get(item?.id || "") ||
      totalsMap.get(item?.name || "") ||
      0;
    const totalFromBackend = parseFloat(item?.totalFlightHours);
    const totalFromBackendMinutes = Number.isFinite(totalFromBackend) ? Math.round(totalFromBackend * 60) : 0;
    const totalMinutes = totalFromBackendMinutes > 0 ? totalFromBackendMinutes : totalMinutesFromFlights;
    const totalDisplay = totalMinutes > 0 ? formatMinutesToHM(totalMinutes) : "未集計";
    const cells = [
      item?.name || "",
      item?.dob || "",
      item?.org || "",
      item?.phone || "",
      item?.email || "",
      item?.emergency || "",
      item?.certType || "",
      item?.certLimit || "",
      item?.certNumber || "",
      item?.certIssued || "",
      item?.certExpiry || "",
      totalDisplay,
      item?.medicalDate || "",
      createdAt,
    ];
    cells.forEach((text) => {
      const span = document.createElement("span");
      span.textContent = text || "-";
      row.appendChild(span);
    });
    const actionSpan = document.createElement("span");
    actionSpan.className = "pilot-table-action";
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn btn-sm pilot-btn-edit";
    editBtn.textContent = "編集";
    editBtn.addEventListener("click", () => {
      editingPilotId = item.id;
      fillPilotForm(item);
      setRegistrationFormEditable(true);
      const nameInput = document.getElementById("registrationPilotName");
      if (nameInput) nameInput.focus();
    });
    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn btn-sm pilot-btn-delete";
    deleteBtn.textContent = "削除";
    deleteBtn.addEventListener("click", async () => {
      const ok = await showConfirm(
        `「${item.name || "この操縦者"}」を削除しますか？`,
        "削除の確認",
        { confirmText: "削除", cancelText: "キャンセル" }
      );
      if (!ok) return;
      const token = getToken();
      if (!token) {
        showAlert("ログインしてください。", "注意", "warning");
        return;
      }
      try {
        const res = await fetch(`${apiBase}/api/pilots/${item.id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401 || res.status === 403) {
          handleAuthError();
          return;
        }
        if (!res.ok) {
          const errorText = await safeReadError(res);
          showToast("削除に失敗しました", "error");
          console.error("Delete pilot failed:", res.status, errorText);
          return;
        }
        if (editingPilotId === item.id) {
          editingPilotId = null;
          setRegistrationFormEditable(false);
          clearPilotForm();
        }
        showToast("削除しました", "success");
        const listContainer = document.getElementById("registeredPilotList");
        if (listContainer) await refreshRegistrationPilotList(listContainer, apiBase);
      } catch (err) {
        console.error("Delete pilot failed", err);
        showToast("削除に失敗しました", "error");
      }
    });
    actionSpan.appendChild(editBtn);
    actionSpan.appendChild(deleteBtn);
    row.appendChild(actionSpan);
    fragment.appendChild(row);
  });
  container.appendChild(fragment);
}
