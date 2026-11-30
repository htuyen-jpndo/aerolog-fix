import { getToken } from "../shared/authUtils.js";
import { showToast } from "../shared/toast.js";
import { showAlert, showConfirm } from "../shared/alertModal.js";
import { formatDroneValue, normalizeDronePart } from "../shared/constants.js";

const DRONES_API = `${API_URL}/api/drones`;
const FLIGHTS_API = `${API_URL}/api/flights`;
const MAINTENANCE_API = `${API_URL}/api/maintenance`;

/** Check if a flight/maintenance record matches a drone (by id or display name) */
function droneMatchesRecord(drone, record) {
  const droneId = String(drone.id || drone._id || "").trim();
  const recordDroneId = String(record.droneId || record.Drone?.id || "").trim();
  if (droneId && recordDroneId && droneId === recordDroneId) return true;
  const droneDisplay = formatDroneValue(drone.droneName, drone.registrationCode);
  const recordDrone = (record.drone || record.Drone?.droneName || "").trim();
  if (!recordDrone) return false;
  const n1 = normalizeDronePart(droneDisplay);
  const n2 = normalizeDronePart(recordDrone);
  if (n1 && n2 && n1 === n2) return true;
  const regCode = normalizeDronePart(drone.registrationCode || "");
  if (regCode && n2.toUpperCase().includes(regCode.toUpperCase())) return true;
  return false;
}

/** Extract YYYY-MM-DD from date string or Date */
function toDateStr(val) {
  if (!val) return null;
  const d = new Date(val);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toISOString().split("T")[0];
}

/** Fetch last daily inspection date (from template1 flights) and last periodic inspection date (from maintenance) per drone */
async function fetchInspectionDatesMap(token) {
  const map = {};
  if (!token) return map;

  try {
    const [flightsRes, maintenanceRes] = await Promise.all([
      fetch(FLIGHTS_API, { headers: { Authorization: `Bearer ${token}` } }),
      fetch(MAINTENANCE_API, { headers: { Authorization: `Bearer ${token}` } }),
    ]);

    const flights = (flightsRes.ok && flightsRes.status !== 204)
      ? (await flightsRes.json().catch(() => []) || [])
      : [];
    const flightsList = Array.isArray(flights) ? flights : (flights.data || flights.flights || []);

    const maintenance = (maintenanceRes.ok && maintenanceRes.status !== 204)
      ? (await maintenanceRes.json().catch(() => []) || [])
      : [];
    const maintenanceList = Array.isArray(maintenance) ? maintenance : (maintenance.data || maintenance.maintenance || []);

    return (drones) => {
      const result = {};
      for (const d of drones) {
        let lastDaily = null;
        let lastPeriodic = null;

        for (const f of flightsList) {
          if (!droneMatchesRecord(d, f)) continue;
          const dateStr = toDateStr(f.takeoffTime || f.date || f.off);
          if (dateStr && (!lastDaily || dateStr > lastDaily)) lastDaily = dateStr;
        }
        for (const m of maintenanceList) {
          if (!droneMatchesRecord(d, m)) continue;
          const dateStr = toDateStr(m.date);
          if (dateStr && (!lastPeriodic || dateStr > lastPeriodic)) lastPeriodic = dateStr;
        }
        const key = d.id || d._id || "";
        result[key] = { lastDaily, lastPeriodic };
      }
      return result;
    };
  } catch (err) {
    console.warn("Failed to fetch inspection dates:", err);
    return () => ({});
  }
}

const DRONE_FIELD_IDS = {
  name: "registrationDroneName",
  maker: "registrationDroneMaker",
  model: "registrationDroneModel",
  serial: "registrationDroneSerial",
  weight: "registrationDroneWeight",
  usage: "registrationDroneUsage",
  regNumber: "registrationDroneRegNumber",
  registrant: "registrationDroneRegistrant",
  regExpiry: "registrationDroneRegExpiry",
  remoteIdType: "registrationDroneRemoteIdType",
  remoteIdModel: "registrationDroneRemoteIdModel",
  remoteIdSerial: "registrationDroneRemoteIdSerial",
  dailyInspection: "registrationDroneDailyInspection",
  periodicInspection: "registrationDronePeriodicInspection",
  insuranceCompany: "registrationDroneInsuranceCompany",
  insuranceAmount: "registrationDroneInsuranceAmount",
  insuranceExpiry: "registrationDroneInsuranceExpiry",
};

/** Map form data to API body */
function formToApiBody(formData) {
  const weight = parseFloat(String(formData.weight || "0").replace(/[^\d.-]/g, "")) || null;
  const coverage = parseFloat(String(formData.insuranceAmount || "0").replace(/[^\d.-]/g, "")) || null;
  return {
    droneName: formData.name || "",
    registrationCode: formData.regNumber || "",
    manufacturer: formData.maker || "",
    modelType: formData.model || "",
    serialNumber: formData.serial || "",
    droneWeight: Number.isFinite(weight) ? weight : undefined,
    purpose: formData.usage || "",
    registrantName: formData.registrant || "",
    registrationExpiry: formData.regExpiry || undefined,
    remoteIdInfo: formData.remoteIdType || "",
    remoteIdModelType: formData.remoteIdModel || "",
    remoteIdSerialNumber: formData.remoteIdSerial || "",
    dailyInspectionItems: formData.dailyInspection || "",
    periodicInspectionHistory: formData.periodicInspection || "",
    insuranceCompany: formData.insuranceCompany || "",
    coverageAmount: Number.isFinite(coverage) ? coverage : undefined,
    insuranceExpiry: formData.insuranceExpiry || undefined,
  };
}

/** Map API response to form data */
function apiToFormData(drone) {
  if (!drone) return {};
  return {
    name: drone.droneName || "",
    maker: drone.manufacturer || "",
    model: drone.modelType || "",
    serial: drone.serialNumber || "",
    weight: drone.droneWeight != null ? String(drone.droneWeight) : "",
    usage: drone.purpose || "",
    regNumber: drone.registrationCode || "",
    registrant: drone.registrantName || "",
    regExpiry: drone.registrationExpiry ? String(drone.registrationExpiry).split("T")[0] : "",
    remoteIdType: drone.remoteIdInfo || "",
    remoteIdModel: drone.remoteIdModelType || "",
    remoteIdSerial: drone.remoteIdSerialNumber || "",
    dailyInspection: drone.dailyInspectionItems || "",
    periodicInspection: drone.periodicInspectionHistory || "",
    insuranceCompany: drone.insuranceCompany || "",
    insuranceAmount: drone.coverageAmount != null ? String(drone.coverageAmount) : "",
    insuranceExpiry: drone.insuranceExpiry ? String(drone.insuranceExpiry).split("T")[0] : "",
  };
}

export function setupRegistrationDroneSection() {
  const listContainer = document.getElementById("registeredDroneList");
  const addBtn = document.getElementById("registrationDroneAddBtn");
  const cancelBtn = document.getElementById("registrationDroneCancelBtn");

  if (!listContainer) return;

  let editingDroneId = null;
  let lastInspectionMap = {};

  function getDroneFormData() {
    const data = {};
    for (const [key, id] of Object.entries(DRONE_FIELD_IDS)) {
      if (key === "remoteIdType") {
        const radio = document.querySelector(`input[name="${id}"]:checked`);
        data[key] = radio ? radio.value : "";
      } else {
        const el = document.getElementById(id);
        data[key] = el ? (el.value || "").trim() : "";
      }
    }
    return data;
  }

  function setDroneFormData(data) {
    if (!data) return;
    for (const [key, id] of Object.entries(DRONE_FIELD_IDS)) {
      const val = data[key] ?? "";
      if (key === "remoteIdType") {
        document.querySelectorAll(`input[name="${id}"]`).forEach((r) => {
          r.checked = r.value === val;
        });
      } else {
        const el = document.getElementById(id);
        if (el) el.value = val;
      }
    }
  }

  function clearDroneForm() {
    setDroneFormData(Object.fromEntries(Object.keys(DRONE_FIELD_IDS).map((k) => [k, ""])));
    editingDroneId = null;
    setAddMode();
  }

  function setAddMode() {
    editingDroneId = null;
    if (addBtn) {
      addBtn.innerHTML = '<i class="ri-database-2-line"></i> 追加';
      addBtn.dataset.mode = "add";
    }
    if (cancelBtn) cancelBtn.style.display = "none";
  }

  function setEditMode(droneId) {
    editingDroneId = droneId;
    if (addBtn) {
      addBtn.innerHTML = '<i class="ri-save-line"></i> 更新';
      addBtn.dataset.mode = "edit";
    }
    if (cancelBtn) cancelBtn.style.display = "";
  }

  async function refreshDroneList() {
    const token = getToken();
    listContainer.innerHTML = "<div class='drone-list-empty'>データを読み込み中...</div>";

    try {
      const [dronesRes, getInspectionMap] = await Promise.all([
        fetch(`${DRONES_API}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }),
        fetchInspectionDatesMap(token),
      ]);

      if (dronesRes.status === 401 || dronesRes.status === 403) {
        listContainer.innerHTML = "<div class='drone-list-empty'>ログインしてください</div>";
        return;
      }

      if (!dronesRes.ok) {
        throw new Error("Failed to load drones");
      }

      const data = await dronesRes.json().catch(() => []);
      const drones = Array.isArray(data) ? data : (data.data || data.drones || []);

      if (drones.length === 0) {
        listContainer.innerHTML = `
          <div class='drone-list-empty'>
            登録済み機体がありません。
          </div>
        `;
        return;
      }

      lastInspectionMap = typeof getInspectionMap === "function" ? getInspectionMap(drones) : {};

      listContainer.innerHTML = drones
        .map((d) => {
          const id = d.id || d._id || "";
          const insp = lastInspectionMap[id] || {};
          const name = d.droneName || "—";
          const regCode = d.registrationCode || "—";
          const maker = d.manufacturer || "—";
          const model = d.modelType || "—";
          const serial = d.serialNumber || "—";
          const weight = d.droneWeight != null ? String(d.droneWeight) : "—";
          const usage = d.purpose || "—";
          const registrant = d.registrantName || "—";
          const regExpiry = d.registrationExpiry ? String(d.registrationExpiry).split("T")[0] : "—";
          const remoteIdInfo = d.remoteIdInfo || "—";
          const remoteIdModel = d.remoteIdModelType || "—";
          const remoteIdSerial = d.remoteIdSerialNumber || "—";
          const dailyInspection = insp.lastDaily || d.dailyInspectionItems || "—";
          const periodicInspection = insp.lastPeriodic || d.periodicInspectionHistory || "—";
          const insuranceCompany = d.insuranceCompany || "—";
          const coverageAmount = d.coverageAmount != null ? String(d.coverageAmount) : "—";
          const insuranceExpiry = d.insuranceExpiry ? String(d.insuranceExpiry).split("T")[0] : "—";

          return `
            <div class="drone-table-row" data-drone-id="${escapeHtml(id)}" data-value="${escapeHtml(name + "（" + regCode + "）")}">
              <span>${escapeHtml(name)}</span>
              <span>${escapeHtml(regCode)}</span>
              <span>${escapeHtml(maker)}</span>
              <span>${escapeHtml(model)}</span>
              <span>${escapeHtml(serial)}</span>
              <span>${escapeHtml(weight)}</span>
              <span>${escapeHtml(usage)}</span>
              <span>${escapeHtml(registrant)}</span>
              <span>${escapeHtml(regExpiry)}</span>
              <span>${escapeHtml(remoteIdInfo)}</span>
              <span>${escapeHtml(remoteIdModel)}</span>
              <span>${escapeHtml(remoteIdSerial)}</span>
              <span>${escapeHtml(dailyInspection)}</span>
              <span>${escapeHtml(periodicInspection)}</span>
              <span>${escapeHtml(insuranceCompany)}</span>
              <span>${escapeHtml(coverageAmount)}</span>
              <span>${escapeHtml(insuranceExpiry)}</span>
              <span class="pilot-table-action">
                <button type="button" class="btn btn-sm pilot-btn-edit drone-btn-edit" data-drone-id="${escapeHtml(id)}">編集</button>
                <button type="button" class="btn btn-sm pilot-btn-delete drone-btn-delete" data-drone-id="${escapeHtml(id)}" data-value="${escapeHtml(name + "（" + regCode + "）")}">削除</button>
              </span>
            </div>
          `;
        })
        .join("");

      listContainer.querySelectorAll(".drone-btn-edit").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const droneId = btn.dataset.droneId || "";
          if (!droneId) return;
          const token = getToken();
          if (!token) {
            showAlert("ログインしてください。", "注意", "warning");
            return;
          }
          try {
            const res = await fetch(`${DRONES_API}/${droneId}`, {
              headers: { Authorization: `Bearer ${token}` },
            });
            if (!res.ok) throw new Error("Failed to load drone");
            const drone = await res.json();
            const formData = apiToFormData(drone);
            const insp = lastInspectionMap[droneId] || {};
            if (insp.lastDaily) formData.dailyInspection = insp.lastDaily;
            if (insp.lastPeriodic) formData.periodicInspection = insp.lastPeriodic;
            setDroneFormData(formData);
            setEditMode(droneId);
            document.getElementById("drone-info")?.scrollIntoView({ behavior: "smooth" });
          } catch (err) {
            console.error("Load drone failed", err);
            showToast("機体データの取得に失敗しました", "error");
          }
        });
      });

      listContainer.querySelectorAll(".drone-btn-delete").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const droneId = btn.dataset.droneId || "";
          const displayName = btn.dataset.value || "この機体";
          const ok = await showConfirm(
            `「${displayName}」を削除しますか？`,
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
            const res = await fetch(`${DRONES_API}/${droneId}`, {
              method: "DELETE",
              headers: { Authorization: `Bearer ${token}` },
            });
            if (!res.ok) throw new Error("delete failed");
            showToast("削除しました", "success");
            if (editingDroneId === droneId) clearDroneForm();
            window.dispatchEvent(
              new CustomEvent("user-drones-changed", { detail: { action: "delete", value: displayName } })
            );
            await refreshDroneList();
          } catch (err) {
            console.error("Delete drone failed", err);
            showToast("削除に失敗しました", "error");
          }
        });
      });
    } catch (err) {
      console.error("Failed to load drone list:", err);
      listContainer.innerHTML = "<div class='drone-list-empty'>読み込みに失敗しました</div>";
    }
  }

  if (addBtn) {
    addBtn.addEventListener("click", async () => {
      const formData = getDroneFormData();
      const name = formData.name;
      const symbol = formData.regNumber;

      if (!name) {
        showAlert("機体名称を入力してください。", "注意", "warning");
        document.getElementById(DRONE_FIELD_IDS.name)?.focus();
        return;
      }
      if (!symbol) {
        showAlert("機体登録記号を入力してください。", "注意", "warning");
        document.getElementById(DRONE_FIELD_IDS.regNumber)?.focus();
        return;
      }

      const token = getToken();
      if (!token) {
        showAlert("ログインしてください。", "注意", "warning");
        return;
      }

      const body = formToApiBody(formData);
      const isEdit = addBtn.dataset.mode === "edit" && editingDroneId;

      try {
        if (isEdit) {
          const res = await fetch(`${DRONES_API}/${editingDroneId}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(body),
          });
          if (!res.ok) throw new Error("update failed");
          showToast("更新しました", "success");
          clearDroneForm();
        } else {
          const res = await fetch(DRONES_API, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(body),
          });
          if (!res.ok) throw new Error("create failed");
          showToast("機体を追加しました", "success");
          clearDroneForm();
        }
        const value = `${name}（${symbol}）`;
        window.dispatchEvent(
          new CustomEvent("user-drones-changed", { detail: { action: isEdit ? "update" : "add", value } })
        );
        await refreshDroneList();
      } catch (err) {
        console.error(isEdit ? "Update drone failed" : "Add drone failed", err);
        showToast(isEdit ? "更新に失敗しました" : "追加に失敗しました", "error");
      }
    });
  }

  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => {
      clearDroneForm();
    });
  }

  window.addEventListener("user-drones-changed", refreshDroneList);

  if (window.location.hash === "#drone-info") {
    document.getElementById("drone-info")?.scrollIntoView({ behavior: "smooth" });
  }

  refreshDroneList();
}

function escapeHtml(str) {
  if (!str) return "";
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}
