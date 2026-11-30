import {
  droneRegistryGroups,
  formatDroneValue,
  parseDroneValue,
  normalizeDronePart,
} from "../../shared/constants.js";
import { showToast } from "../../shared/toast.js";
import { showAlert } from "../../shared/alertModal.js";

const optionTypeByHiddenId = {
  maintenanceDrone: "drone",
  // Maintenance "Engineer" is shared with Template1 pilot options
  maintenanceEngineer: "pilot",
};

function getToken() {
  try {
    return localStorage.getItem("token");
  } catch {
    return null;
  }
}

function clearTokenAndRedirect() {
  try {
    localStorage.removeItem("token");
  } catch (e) {
    console.warn("Could not clear token", e);
  }
  window.location.href = "/login";
}

function installCustomSelectGlobals() {
  if (window.toggleDropdown && window.selectOption) return;

  let dropdownPortal = null;
  let dropdownOriginalParent = null;
  let dropdownCurrent = null;
  let dropdownTriggerEl = null;
  let dropdownDocClickHandler = null;
  let dropdownRepositionHandler = null;

  // MOBILE: lock page scroll while dropdown open
  let scrollLockY = 0;
  let scrollLocked = false;
  let touchLastY = null;

  function isScrollable(el) {
    if (!el) return false;
    return el.scrollHeight > el.clientHeight + 1;
  }

  function shouldBlockScrollChain(container, deltaY) {
    if (!container) return true;
    if (!isScrollable(container)) return true;
    const top = container.scrollTop;
    const max = container.scrollHeight - container.clientHeight;
    const atTop = top <= 0;
    const atBottom = top >= max - 1;
    if (deltaY > 0 && atTop) return true;
    if (deltaY < 0 && atBottom) return true;
    return false;
  }

  function preventScroll(e) {
    if (!scrollLocked) return;

    const dropdown = e?.target?.closest?.(".dropdown");
    if (dropdown) {
      if (e.type === "wheel") {
        const dy = Number(e.deltaY) || 0;
        if (shouldBlockScrollChain(dropdown, dy)) {
          try { e.preventDefault(); } catch {}
        }
        return;
      }

      if (e.type === "touchmove") {
        const y = e.touches?.[0]?.clientY;
        if (typeof y === "number") {
          const last = (touchLastY ?? y);
          const deltaY = y - last;
          touchLastY = y;
          if (shouldBlockScrollChain(dropdown, deltaY)) {
            try { e.preventDefault(); } catch {}
          }
        }
        return;
      }
    }
    try {
      e.preventDefault();
    } catch {}
  }

  function lockPageScrollIfMobile() {
    const isMobile = window.innerWidth <= 600;
    if (!isMobile || scrollLocked) return;

    scrollLocked = true;
    scrollLockY = window.scrollY || window.pageYOffset || 0;

    document.body.style.position = "fixed";
    document.body.style.top = `-${scrollLockY}px`;
    document.body.style.left = "0";
    document.body.style.right = "0";
    document.body.style.width = "100%";

    touchLastY = null;
    document.addEventListener(
      "touchstart",
      (e) => {
        if (!scrollLocked) return;
        const y = e.touches?.[0]?.clientY;
        touchLastY = typeof y === "number" ? y : null;
      },
      { passive: true }
    );
    document.addEventListener("touchmove", preventScroll, { passive: false });
    document.addEventListener("wheel", preventScroll, { passive: false });
  }

  function unlockPageScroll() {
    if (!scrollLocked) return;
    scrollLocked = false;

    document.body.style.position = "";
    document.body.style.top = "";
    document.body.style.left = "";
    document.body.style.right = "";
    document.body.style.width = "";

    document.removeEventListener("touchmove", preventScroll, { passive: false });
    document.removeEventListener("wheel", preventScroll, { passive: false });
    touchLastY = null;

    window.scrollTo(0, scrollLockY);
  }

  function ensurePortal() {
    if (!dropdownPortal) {
      dropdownPortal = document.createElement("div");
      dropdownPortal.id = "dropdown-portal";
      dropdownPortal.style.position = "fixed";
      dropdownPortal.style.top = "0";
      dropdownPortal.style.left = "0";
      dropdownPortal.style.pointerEvents = "none";
      dropdownPortal.style.zIndex = "2147483647";
      document.body.appendChild(dropdownPortal);
    }
  }

  function cleanupDropdownGlobalListeners() {
    if (dropdownDocClickHandler) {
      document.removeEventListener("click", dropdownDocClickHandler);
      dropdownDocClickHandler = null;
    }
    if (dropdownRepositionHandler) {
      window.removeEventListener("scroll", dropdownRepositionHandler, true);
      window.removeEventListener("resize", dropdownRepositionHandler);
      dropdownRepositionHandler = null;
    }
  }

  function positionDropdown() {
    if (!dropdownCurrent || !dropdownTriggerEl) return;
    const rect = dropdownTriggerEl.getBoundingClientRect();
    const isMobile = window.innerWidth <= 600;
    const dropdownHeight = dropdownCurrent.offsetHeight || 280; // max-height from CSS
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    // For time selector dropdowns, always show above on mobile
    const isTimeSelector = dropdownCurrent.dataset.timeSelector === "1";
    const showAbove = isMobile && (isTimeSelector || (spaceBelow < dropdownHeight && spaceAbove > spaceBelow));

    if (isMobile) {
      dropdownCurrent.style.position = "absolute";
      // NOTE: dropdown is rendered inside a fixed portal, so top/left should be viewport-based
      if (showAbove) {
        // Show above the trigger
        dropdownCurrent.style.top = `${Math.round(rect.top - dropdownHeight - 8)}px`;
        dropdownCurrent.style.bottom = "auto";
      } else {
        // Show below the trigger (default)
        dropdownCurrent.style.top = `${Math.round(rect.bottom + 8)}px`;
        dropdownCurrent.style.bottom = "auto";
      }
      dropdownCurrent.style.left = `${Math.round(rect.left)}px`;
    } else {
      dropdownCurrent.style.position = "fixed";
      if (showAbove) {
        dropdownCurrent.style.top = `${Math.round(rect.top - dropdownHeight - 8)}px`;
        dropdownCurrent.style.bottom = "auto";
      } else {
        dropdownCurrent.style.top = `${Math.round(rect.bottom + 8)}px`;
        dropdownCurrent.style.bottom = "auto";
      }
      dropdownCurrent.style.left = `${Math.round(rect.left)}px`;
    }

    dropdownCurrent.style.width = `${Math.round(rect.width)}px`;
    dropdownCurrent.style.pointerEvents = "auto";
  }

  function closeAllDropdowns(exceptField) {
    cleanupDropdownGlobalListeners();
    document.querySelectorAll(".form-field.open").forEach((f) => {
      if (f !== exceptField) {
        f.classList.remove("open");
        const dd = f.querySelector(".dropdown");
        if (dd) dd.classList.remove("show");
      }
    });

    if (dropdownCurrent) {
      dropdownCurrent.classList.remove("show");
      dropdownCurrent.style.position = "";
      dropdownCurrent.style.top = "";
      dropdownCurrent.style.left = "";
      dropdownCurrent.style.width = "";
      dropdownCurrent.style.pointerEvents = "";
      if (dropdownOriginalParent) dropdownOriginalParent.appendChild(dropdownCurrent);
      dropdownOriginalParent = null;
      dropdownCurrent = null;
      dropdownTriggerEl = null;
    }

    unlockPageScroll();
  }

  // Expose for add/delete handlers outside this closure
  window.__customSelectCloseAllDropdowns = closeAllDropdowns;
  // Expose shared closer so sidebar toggle can close portalized dropdowns safely.
  window.closeAllDropdowns = closeAllDropdowns;

  window.toggleDropdown = function (el) {
    ensurePortal();

    const field = el?.closest?.(".form-field");
    if (!field) return;
    if (!field.id) field.id = "field-" + Date.now();
    const currentFieldId = field.id;

    const customSelect = el.closest(".custom-select");
    const siblingDropdown = el.nextElementSibling;
    const dropdown =
      (siblingDropdown && siblingDropdown.classList?.contains("dropdown") ? siblingDropdown : null) ||
      customSelect?.querySelector(".dropdown") ||
      field.querySelector(".custom-select .dropdown") ||
      (dropdownCurrent?.dataset?.fieldId === currentFieldId ? dropdownCurrent : null);
    if (!dropdown) {
      console.warn("toggleDropdown: dropdown element not found for trigger", el);
      closeAllDropdowns(null);
      return;
    }

    const isOpen = field.classList.contains("open");

    if (isOpen) {
      closeAllDropdowns(null);
      return;
    }

    closeAllDropdowns(null);
    field.classList.add("open");
    dropdown.classList.add("show");

    lockPageScrollIfMobile();

    dropdownOriginalParent = dropdown.parentElement;
    dropdownTriggerEl = el;
    dropdownCurrent = dropdown;

    if (dropdown?.dataset?.droneGrouped === "1") {
      try {
        setDroneDropdownMode(dropdown, "names");
        renderDroneNamesView(dropdown);
      } catch (e) {
        console.warn("Failed to reset drone dropdown", e);
      }
    }

    dropdown.dataset.fieldId = field.id;

    dropdownPortal.appendChild(dropdownCurrent);
    positionDropdown();

    const reposition = () => positionDropdown();
    dropdownRepositionHandler = reposition;
    window.addEventListener("scroll", reposition, { capture: true, passive: true });
    window.addEventListener("resize", reposition, { passive: true });

    const onDocClick = (e) => {
      if (!e.target.closest(".custom-select") && !e.target.closest(".dropdown")) {
        closeAllDropdowns(null);
        document.removeEventListener("click", onDocClick);
        window.removeEventListener("scroll", reposition, { capture: true });
        window.removeEventListener("resize", reposition);
      }
    };

    dropdownDocClickHandler = onDocClick;
    document.addEventListener("click", onDocClick);
  };

  document.addEventListener("sidebar:toggled", () => {
    closeAllDropdowns(null);
  });

  window.selectOption = function (el) {
    const dropdown = el.closest(".dropdown");
    const fieldId = dropdown?.dataset?.fieldId;
    const wrapper = fieldId ? document.getElementById(fieldId) : el.closest(".form-field");
    if (!wrapper) return;

    const hiddenInput = wrapper.querySelector("input[type='hidden']");
    const selected = wrapper.querySelector(".selected");
    const rawText = el.querySelector(".option-text")?.innerText || "";
    const fullValue = el.dataset.droneValue || rawText;
    const isDroneGrouped = dropdown?.dataset?.droneGrouped === "1";
    const display = isDroneGrouped ? (normalizeDronePart(parseDroneValue(fullValue)?.symbol) || fullValue) : rawText;

    selected.innerText = display || selected.innerText;
    hiddenInput.value = fullValue;
    hiddenInput.dataset.reg = el.dataset.reg || "";
    hiddenInput.dataset.optionId = el.dataset.optionId || "";

    closeAllDropdowns(null);

    // Auto-fill total flight time from drone's accumulated flights (user can still edit)
    if (hiddenInput?.id === "maintenanceDrone" && fullValue) {
      populateMaintenanceTotalTimeFromDrone(fullValue, el.dataset.optionId || hiddenInput.dataset?.optionId || "");
    }
  };
}

function extractRegId(text = "") {
  const match = String(text).match(/JU[0-9A-Z]{6,}/i);
  return match ? match[0].toUpperCase() : "";
}

function getDroneRegId(value = "") {
  const parsed = parseDroneValue(value);
  const symbol = normalizeDronePart(parsed?.symbol);
  return symbol || extractRegId(value) || "";
}

/** Parse duration (HH:MM or seconds) to total minutes */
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

/** Check if a flight record matches the selected drone (by id or display value) */
function flightMatchesDrone(flight, droneValue, droneId) {
  const recordDroneId = String(flight?.droneId || flight?.Drone?.id || "").trim();
  if (droneId && recordDroneId && droneId === recordDroneId) return true;
  const recordDrone = (flight?.drone || flight?.Drone?.droneName || "").trim();
  if (!recordDrone) return false;
  const n1 = normalizeDronePart(droneValue);
  const n2 = normalizeDronePart(recordDrone);
  if (n1 && n2 && n1 === n2) return true;
  const regCode = getDroneRegId(droneValue);
  if (regCode && n2.toUpperCase().includes(regCode.toUpperCase())) return true;
  return false;
}

/** Fetch total flight minutes for a drone from /api/flights */
async function getDroneFlightTotalMinutes(droneValue, droneId) {
  const token = getToken();
  if (!token) return 0;
  try {
    const res = await fetch(`${API_URL}/api/flights`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return 0;
    const data = await res.json();
    const flights = Array.isArray(data) ? data : (data.flights || data.data || []);
    let totalMinutes = 0;
    flights.forEach((f) => {
      if (!flightMatchesDrone(f, droneValue, droneId)) return;
      let minutes = 0;
      if (f.durationFormatted) minutes = normalizeDurationToMinutes(f.durationFormatted);
      else if (f.duration !== undefined && f.duration !== null) minutes = normalizeDurationToMinutes(f.duration);
      if (minutes > 0) totalMinutes += minutes;
    });
    return totalMinutes;
  } catch (err) {
    console.warn("Failed to load drone flight total:", err);
    return 0;
  }
}

/** Populate maintenance total time fields from drone's accumulated flight time (user can still edit) */
async function populateMaintenanceTotalTimeFromDrone(droneValue, droneId) {
  if (!droneValue) return;
  const totalMinutes = await getDroneFlightTotalMinutes(droneValue, droneId);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  const hoursHiddenInput = document.getElementById("maintenanceTotalTimeHours");
  const minutesHiddenInput = document.getElementById("maintenanceTotalTimeMinutes");
  const hoursDropdown = document.getElementById("hoursDropdown");
  const minutesDropdown = document.getElementById("minutesDropdown");
  const hiddenInput = document.getElementById("maintenanceTotalTime");

  if (!hoursHiddenInput || !minutesHiddenInput || !hiddenInput) return;

  hoursHiddenInput.value = String(hours);
  minutesHiddenInput.value = String(minutes);

  const hoursSelected = hoursHiddenInput.closest(".form-field")?.querySelector(".selected");
  const minutesSelected = minutesHiddenInput.closest(".form-field")?.querySelector(".selected");
  if (hoursSelected) hoursSelected.innerText = String(hours);
  if (minutesSelected) minutesSelected.innerText = String(minutes).padStart(2, "0");

  if (typeof window.updateTotalTime === "function") {
    window.updateTotalTime();
  }
}

function buildOption(droneName, { includeRegInLabel } = { includeRegInLabel: true }) {
  const option = document.createElement("option");
  option.value = droneName;

  const parsed = parseDroneValue(droneName);
  const baseName = normalizeDronePart(parsed?.name) || droneName;
  const regId = getDroneRegId(droneName);
  if (regId) option.dataset.reg = regId;

  option.textContent = includeRegInLabel && regId ? formatDroneValue(baseName, regId) : baseName;
  return option;
}

async function fetchUserOptions(type) {
  const token = getToken();
  if (!token) return [];

  const res = await fetch(`${API_URL}/api/user-options?type=${encodeURIComponent(type)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401 || res.status === 403) return [];
  if (!res.ok) throw new Error("Failed to load user drone options");

  const data = await res.json();
  if (!Array.isArray(data)) return [];
  return data.map((d) => d?.value).filter(Boolean);
}

async function fetchUserOptionItems(type) {
  const token = getToken();
  if (!token) return [];

  const res = await fetch(`${API_URL}/api/user-options?type=${encodeURIComponent(type)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401 || res.status === 403) {
    clearTokenAndRedirect();
    return [];
  }
  if (!res.ok) throw new Error("Failed to load user options");

  const data = await res.json();
  if (!Array.isArray(data)) return [];
  return data
    .map((d) => ({ id: d?.id, value: d?.value }))
    .filter((d) => d.value);
}

/** Fetch drones from /api/drones - returns { id, value }[] */
async function fetchDronesFromApi() {
  const token = getToken();
  if (!token) return [];

  let url = `${API_URL}/api/drones`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401 || res.status === 403) return [];
  if (!res.ok) throw new Error("Failed to load drones");

  const data = await res.json();
  const drones = Array.isArray(data) ? data : (data.data || data.drones || []);
  return drones
    .map((d) => {
      const id = d?.id || d?._id;
      const name = d?.droneName || "";
      const reg = d?.registrationCode || "";
      const value = name && reg ? formatDroneValue(name, reg) : name || reg || "";
      return value ? { id, value } : null;
    })
    .filter(Boolean);
}

async function fetchPilotItems() {
  const token = getToken();
  if (!token) return [];

  const res = await fetch(`${API_URL}/api/pilots`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401 || res.status === 403) {
    clearTokenAndRedirect();
    return [];
  }
  if (!res.ok) throw new Error("Failed to load pilots");

  const data = await res.json();
  if (!Array.isArray(data)) return [];
  return data
    .map((d) => ({
      id: d?.id || d?._id || null,
      value: d?.fullName || d?.name || d?.pilotName || d?.value || "",
    }))
    .filter((d) => d.value);
}

function populateSelect(selectEl, droneNames, { placeholder } = {}) {
  if (!selectEl) return;

  const currentValue = selectEl.value;

  selectEl.innerHTML = "";
  const placeholderOpt = document.createElement("option");
  placeholderOpt.value = "";
  placeholderOpt.textContent = placeholder || "選択してください";
  selectEl.appendChild(placeholderOpt);

  droneNames.forEach((name) => {
    selectEl.appendChild(buildOption(name));
  });

  if (currentValue && droneNames.includes(currentValue)) {
    selectEl.value = currentValue;
  }
}

function buildPlainOption(label) {
  const option = document.createElement("option");
  option.value = label;
  option.textContent = label;
  return option;
}

function populatePlainSelect(selectEl, labels, { placeholder } = {}) {
  if (!selectEl) return;

  const currentValue = selectEl.value;

  selectEl.innerHTML = "";
  const placeholderOpt = document.createElement("option");
  placeholderOpt.value = "";
  placeholderOpt.textContent = placeholder || "選択してください";
  selectEl.appendChild(placeholderOpt);

  labels.forEach((label) => {
    selectEl.appendChild(buildPlainOption(label));
  });

  if (currentValue && labels.includes(currentValue)) {
    selectEl.value = currentValue;
  }
}

function getCustomSelectParts(hiddenInput) {
  const wrapper = hiddenInput?.closest(".form-field");
  const selected = wrapper?.querySelector(".selected");
  const dropdown = wrapper?.querySelector(".dropdown");
  return { wrapper, selected, dropdown };
}

function buildCustomOptionNode(value, { optionId = null, regId = "" } = {}) {
  const option = document.createElement("div");
  option.className = "option";

  const deleteBtn = optionId
    ? `<button class="delete-btn" type="button" onclick="deleteOption(this, event)">✕</button>`
    : "";

  option.innerHTML = `
    <span class="option-text">${value}</span>
    ${deleteBtn}
  `;
  if (optionId) option.dataset.optionId = String(optionId);
  if (regId) option.dataset.reg = regId;

  option.querySelector(".option-text").onclick = () => {
    window.selectOption(option);
  };
  return option;
}

// ============================================================
// DRONE GROUPED DROPDOWN (name -> symbol) for maintenance pages
// ============================================================

function ensureDroneDropdownScaffold(dropdown, { allowAdd = false } = {}) {
  if (!dropdown) return;
  if (dropdown.dataset.droneGrouped === "1") {
    if (allowAdd) {
      const addInline = dropdown.querySelector(":scope > .add-inline");
      if (addInline) addInline.classList.add("drone-add-inline");
    }
    return;
  }

  dropdown.dataset.droneGrouped = "1";
  dropdown.dataset.droneMode = "names";
  dropdown.dataset.droneActiveName = "";

  const existingAdd = dropdown.querySelector(":scope > .add-inline");
  const pool = document.createElement("div");
  pool.className = "drone-symbol-pool";
  pool.style.display = "none";

  dropdown.innerHTML = "";
  dropdown.appendChild(pool);

  const names = document.createElement("div");
  names.className = "drone-names";

  const symbols = document.createElement("div");
  symbols.className = "drone-symbols";
  symbols.style.display = "none";
  symbols.innerHTML = `
    <div class="drone-subheader">
      <button type="button" class="drone-back">&lt;</button>
      <div class="drone-title"></div>
    </div>
    <div class="drone-symbol-list"></div>
  `;

  dropdown.appendChild(names);
  dropdown.appendChild(symbols);

  if (allowAdd) {
    let addInline = existingAdd;
    if (!addInline) {
      addInline = document.createElement("div");
      addInline.className = "add-inline";
      addInline.innerHTML = `
        <input type="text" class="drone-add-name" placeholder="機体名を入力">
        <input type="text" class="drone-add-symbol" placeholder="機体記号を入力">
        <button type="button">追加</button>
      `;
    } else {
      const inputs = addInline.querySelectorAll("input");
      if (inputs.length === 1) {
        inputs[0].placeholder = "機体名を入力";
        inputs[0].classList.add("drone-add-name");
        const sym = document.createElement("input");
        sym.type = "text";
        sym.className = "drone-add-symbol";
        sym.placeholder = "機体記号を入力";
        addInline.insertBefore(sym, addInline.querySelector("button"));
      } else if (inputs.length >= 2) {
        inputs[0].classList.add("drone-add-name");
        inputs[1].classList.add("drone-add-symbol");
      }
      /* When inputs.length === 0 (add-inline-link with only button), skip input setup */
    }

    addInline.classList.add("drone-add-inline");

    const addBtn = addInline.querySelector("button");
    if (addBtn) {
      const existingOnclick = addBtn.getAttribute("onclick") || "";
      if (!existingOnclick.includes("location.href") && !existingOnclick.includes("registration")) {
        addBtn.onclick = (e) => window.addInlineOption(addBtn, e);
      }
    }
    dropdown.appendChild(addInline);
  }

  dropdown.addEventListener("click", (e) => {
    const back = e.target.closest(".drone-back");
    if (back) {
      e.preventDefault();
      e.stopPropagation();
      setDroneDropdownMode(dropdown, "names");
      return;
    }

    const nameOpt = e.target.closest(".drone-name-option");
    if (nameOpt) {
      e.preventDefault();
      e.stopPropagation();
      const name = nameOpt.dataset.droneName || "";
      if (!name) return;
      dropdown.dataset.droneActiveName = name;
      setDroneDropdownMode(dropdown, "symbols");
      renderDroneSymbolsView(dropdown);
      return;
    }

    const symbolOpt = e.target.closest(".drone-symbol-option");
    if (symbolOpt) {
      if (e.target.closest(".delete-btn")) return;
      window.selectOption(symbolOpt);
    }
  });
}

function setDroneDropdownMode(dropdown, mode) {
  dropdown.dataset.droneMode = mode;
  const names = dropdown.querySelector(":scope > .drone-names");
  const symbols = dropdown.querySelector(":scope > .drone-symbols");
  const addInline = dropdown.querySelector(":scope > .add-inline.drone-add-inline");
  if (!names || !symbols) return;
  if (mode === "symbols") {
    names.style.display = "none";
    symbols.style.display = "block";
    if (addInline) addInline.style.display = "none";
  } else {
    names.style.display = "block";
    symbols.style.display = "none";
    if (addInline) addInline.style.display = "";
  }
}

function buildDroneNameNode(name) {
  const option = document.createElement("div");
  option.className = "option drone-name-option";
  option.dataset.droneName = name;
  option.innerHTML = `
    <span class="option-text">${name}</span>
    <span class="drone-chevron">›</span>
  `;
  return option;
}

function buildDroneSymbolNode(value, { optionId = null, regId = "" } = {}) {
  const option = document.createElement("div");
  option.className = "option drone-symbol-option";
  option.dataset.droneValue = String(value);

  const deleteBtn = optionId
    ? `<button class="delete-btn" type="button" onclick="deleteOption(this, event)">✕</button>`
    : "";

  const symbol = normalizeDronePart(parseDroneValue(value)?.symbol);
  const display = symbol || value;
  option.innerHTML = `
    <span class="option-text">${display}</span>
    ${deleteBtn}
  `;
  if (optionId) option.dataset.optionId = String(optionId);
  if (regId) option.dataset.reg = regId;
  return option;
}

function upsertDroneValueIntoDropdown(dropdown, value, { optionId = null } = {}) {
  const pool = dropdown?.querySelector?.(":scope > .drone-symbol-pool");
  if (!pool) return;
  const exists = [...pool.querySelectorAll(".drone-symbol-option")].some(
    (opt) => (opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText) === value
  );
  if (exists) return;

  pool.appendChild(buildDroneSymbolNode(value, { optionId, regId: getDroneRegId(value) }));
}

function renderDroneNamesView(dropdown) {
  const pool = dropdown.querySelector(":scope > .drone-symbol-pool");
  const host = dropdown.querySelector(":scope > .drone-names");
  if (!host) return;
  host.innerHTML = "";

  const names = new Set();
  const values = pool
    ? [...pool.querySelectorAll(".drone-symbol-option")]
        .map((opt) => opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText || "")
        .filter(Boolean)
    : [];

  if (!values.length) {
    droneRegistryGroups.forEach((g) => names.add(normalizeDronePart(g.name)));
  } else {
    values.forEach((v) => {
      const parsed = parseDroneValue(v);
      if (parsed?.name) names.add(normalizeDronePart(parsed.name));
    });
  }

  [...names]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "ja"))
    .forEach((name) => host.appendChild(buildDroneNameNode(name)));
}

function renderDroneSymbolsView(dropdown) {
  const activeName = normalizeDronePart(dropdown.dataset.droneActiveName || "");
  const title = dropdown.querySelector(".drone-title");
  if (title) title.innerText = activeName;
  const list = dropdown.querySelector(".drone-symbol-list");
  if (!list) return;
  list.innerHTML = "";

  const pool = dropdown.querySelector(":scope > .drone-symbol-pool");
  const fromPool = pool
    ? [...pool.querySelectorAll(".drone-symbol-option")]
        .map((opt) => {
          const full = opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText || "";
          const { name } = parseDroneValue(full);
          return {
            text: full,
            optionId: opt.dataset.optionId || null,
            regId: opt.dataset.reg || getDroneRegId(full),
            name: normalizeDronePart(name),
          };
        })
        .filter((x) => x.name === activeName)
    : [];

  const items = fromPool.length
    ? fromPool
    : (droneRegistryGroups
        .find((g) => normalizeDronePart(g.name) === activeName)
        ?.symbols || [])
        .map((sym) => ({
          text: formatDroneValue(activeName, sym),
          optionId: null,
          regId: sym,
        }));

  items
    .sort((a, b) => String(a.text).localeCompare(String(b.text), "ja"))
    .forEach((it) => list.appendChild(buildDroneSymbolNode(it.text, { optionId: it.optionId, regId: it.regId })));
}

function populateCustomSelect(
  hiddenInput,
  values,
  { placeholder, optionIdByValue, regIdByValue } = {}
) {
  if (!hiddenInput) return;

  installCustomSelectGlobals();
  const { selected, dropdown } = getCustomSelectParts(hiddenInput);
  if (!selected || !dropdown) return;

  // Drone fields are grouped: name -> symbol
  if (hiddenInput.id === "maintenanceDrone" || hiddenInput.id === "filterDrone") {
    const allowAdd = hiddenInput.id === "maintenanceDrone";
    ensureDroneDropdownScaffold(dropdown, { allowAdd });

    const pool = dropdown.querySelector(":scope > .drone-symbol-pool");
    if (pool) pool.innerHTML = "";

    (Array.isArray(values) ? values : []).forEach((value) => {
      const optionId = optionIdByValue?.get?.(value) || null;
      // reg id is derived from formatted value, but allow override
      const regId = regIdByValue?.get?.(value) || getDroneRegId(value);
      const node = buildDroneSymbolNode(value, { optionId, regId });
      if (pool) pool.appendChild(node);
    });

    renderDroneNamesView(dropdown);
    setDroneDropdownMode(dropdown, "names");

    const current = hiddenInput.value;
    if (current && (Array.isArray(values) ? values : []).includes(current)) {
      const symbol = normalizeDronePart(parseDroneValue(current)?.symbol);
      selected.innerText = symbol || current;
      hiddenInput.dataset.reg = getDroneRegId(current);
    } else {
      hiddenInput.value = "";
      hiddenInput.dataset.reg = "";
      selected.innerText = placeholder || "選択してください";
    }
    return;
  }

  dropdown.querySelectorAll(".option").forEach((opt) => opt.remove());
  const addInline = dropdown.querySelector(".add-inline");
  values.forEach((value) => {
    const optionId = optionIdByValue?.get?.(value) || null;
    const regId = regIdByValue?.get?.(value) || "";
    const node = buildCustomOptionNode(value, { optionId, regId });
    if (addInline) dropdown.insertBefore(node, addInline);
    else dropdown.appendChild(node);
  });

  const current = hiddenInput.value;
  if (current && values.includes(current)) {
    selected.innerText = current;
  } else {
    hiddenInput.value = "";
    hiddenInput.dataset.reg = "";
    selected.innerText = placeholder || "選択してください";
  }
}

let optionToDelete = null;

function installUserOptionGlobals() {
  if (window.addInlineOption && window.deleteOption && window.confirmDelete && window.closeConfirm) return;

  const closeDropdownsSafely = () => {
    const closeFn = window.__customSelectCloseAllDropdowns;
    if (typeof closeFn === "function") {
      closeFn(null);
      return;
    }
    document.querySelectorAll(".form-field.open").forEach((f) => {
      f.classList.remove("open");
      const dd = f.querySelector(".dropdown");
      if (dd) dd.classList.remove("show");
    });
  };

  window.addInlineOption = async function (btn, e) {
    if (e && e.preventDefault) {
      e.preventDefault();
      e.stopPropagation();
    }

    const dropdown = btn.closest(".dropdown");
    const fieldId = dropdown?.dataset?.fieldId;
    const wrapper = fieldId ? document.getElementById(fieldId) : btn.closest(".form-field");
    if (!wrapper) return;
    const hidden = wrapper.querySelector("input[type='hidden']");
    const type = optionTypeByHiddenId[hidden?.id];
    const token = getToken();

    if (!token || !type) {
      showAlert("ログインしてください。", "注意", "warning");
      return;
    }

    // Drone (maintenanceDrone) requires two fields: name + symbol
    let value = "";
    if (hidden?.id === "maintenanceDrone") {
      const addInline = btn.closest(".add-inline");
      const inputs = addInline ? [...addInline.querySelectorAll("input")] : [];
      const name = normalizeDronePart(inputs?.[0]?.value);
      const symbol = normalizeDronePart(inputs?.[1]?.value);
      if (!name || !symbol) return;
      value = formatDroneValue(name, symbol);
    } else {
      const input = btn.previousElementSibling;
      value = (input?.value || "").trim();
      if (!value) return;
    }

    const exists = dropdown?.dataset?.droneGrouped === "1"
      ? [...dropdown.querySelectorAll(":scope > .drone-symbol-pool .drone-symbol-option")].some(
          (opt) => (opt.dataset.droneValue || opt.querySelector(".option-text")?.innerText) === value
        )
      : [...dropdown.querySelectorAll(".option-text")].some((el) => el.innerText === value);
    if (exists) {
      showAlert("既に存在します", "注意", "warning");
      return;
    }

    let optionId = null;
    try {
      const res = await fetch(`${API_URL}/api/user-options`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ type, value }),
      });
      if (res.status === 401 || res.status === 403) {
        clearTokenAndRedirect();
        return;
      }
      if (!res.ok) throw new Error("create option failed");
      const created = await res.json();
      optionId = created?.id || null;
    } catch (err) {
      console.error("Create option failed", err);
      showToast("追加に失敗しました", "error");
      return;
    }

    const regId = hidden?.id === "maintenanceDrone" ? getDroneRegId(value) : "";

    if (hidden?.id === "maintenanceDrone" && dropdown?.dataset?.droneGrouped === "1") {
      upsertDroneValueIntoDropdown(dropdown, value, { optionId });
      renderDroneNamesView(dropdown);
      setDroneDropdownMode(dropdown, "names");
    } else {
      const option = buildCustomOptionNode(value, {
        optionId,
        regId,
      });
      dropdown.insertBefore(option, dropdown.querySelector(".add-inline"));
    }

    wrapper.querySelector(".selected").innerText =
      hidden?.id === "maintenanceDrone"
        ? (normalizeDronePart(parseDroneValue(value)?.symbol) || value)
        : value;
    hidden.value = value;
    hidden.dataset.reg = regId;

    // Auto-fill total flight time from drone's accumulated flights (user can still edit)
    if (hidden?.id === "maintenanceDrone" && value) {
      populateMaintenanceTotalTimeFromDrone(value, optionId || hidden.dataset?.optionId || "");
    }

    // clear input(s)
    const addInline = btn.closest(".add-inline");
    if (hidden?.id === "maintenanceDrone" && addInline) {
      addInline.querySelectorAll("input").forEach((i) => (i.value = ""));
    } else {
      const input = btn.previousElementSibling;
      if (input) input.value = "";
    }

    try {
      window.dispatchEvent(
        new CustomEvent("user-options-changed", {
          detail: { type, action: "add", value },
        })
      );
      if (type === "drone") {
        window.dispatchEvent(
          new CustomEvent("user-drones-changed", {
            detail: { action: "add", value },
          })
        );
      }
      localStorage.setItem("user-options-changed", String(Date.now()));
    } catch (err) {
      console.warn("Failed to dispatch sync events", err);
    }

    closeDropdownsSafely();
  };

  window.deleteOption = function (btn, e) {
    if (e && e.preventDefault) {
      e.preventDefault();
      e.stopPropagation();
    }

    optionToDelete = btn.closest(".option");
    if (!optionToDelete) return;

    const displayText = optionToDelete.querySelector(".option-text")?.innerText || "";
    const fullValue = optionToDelete.dataset.droneValue || displayText;
    closeDropdownsSafely();

    // Kiểm tra xem đang xóa engineer hay drone
    const dropdown = optionToDelete.closest(".dropdown");
    const wrapper = optionToDelete.closest(".form-field");
    const hiddenInput = wrapper ? wrapper.querySelector("input[type='hidden']") : null;
    const isDrone = hiddenInput && (hiddenInput.id === "maintenanceDrone" || hiddenInput.id === "filterDrone");

    if (isDrone) {
      // Hiển thị modal xóa drone
      const droneTarget = document.getElementById("deleteDroneTargetText");
      const droneModal = document.getElementById("confirmDeleteDroneModal");
      if (droneTarget) droneTarget.innerText = displayText;
      if (droneModal) droneModal.classList.add("show");
    } else {
      // Hiển thị modal xóa engineer (hoặc các option khác)
      const target = document.getElementById("deleteTargetText");
      const modal = document.getElementById("confirmDeleteModal");
      if (target) target.innerText = displayText;
      if (modal) modal.classList.add("show");
    }
  };

  window.closeConfirm = function () {
    optionToDelete = null;
    const modal = document.getElementById("confirmDeleteModal");
    if (modal) modal.classList.remove("show");
  };

  window.closeConfirmDrone = function () {
    optionToDelete = null;
    const modal = document.getElementById("confirmDeleteDroneModal");
    if (modal) modal.classList.remove("show");
  };

  window.confirmDelete = async function () {
    if (!optionToDelete) return;

    const dropdown = optionToDelete.closest(".dropdown");
    const fieldId = dropdown?.dataset?.fieldId;
    const wrapper = fieldId ? document.getElementById(fieldId) : optionToDelete.closest(".form-field");
    if (!wrapper) return;

    const selected = wrapper.querySelector(".selected");
    const hidden = wrapper.querySelector("input[type='hidden']");
    const displayText = optionToDelete.querySelector(".option-text")?.innerText || "";
    const fullValue = optionToDelete.dataset.droneValue || displayText;
    const optionId = optionToDelete.dataset.optionId;

    if (!optionId) {
      showAlert("この項目は削除できません。", "注意", "warning");
      window.closeConfirm();
      return;
    }

    const token = getToken();
    if (!token) {
      showAlert("ログインしてください。", "注意", "warning");
      window.closeConfirm();
      return;
    }

    try {
      const res = await fetch(`${API_URL}/api/user-options/${encodeURIComponent(optionId)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        clearTokenAndRedirect();
        return;
      }
      if (!res.ok) throw new Error("delete failed");
    } catch (err) {
      console.error("Delete option failed", err);
      showToast("削除に失敗しました", "error");
      return;
    }

    if (hidden?.value === fullValue) {
      hidden.value = "";
      hidden.dataset.reg = "";
      if (selected) {
        selected.innerText =
          hidden?.id === "maintenanceDrone"
            ? "選択してください"
            : hidden?.id === "maintenanceEngineer"
              ? "選択してください"
              : "選択してください";
      }
    }

    const deletedType = optionTypeByHiddenId[hidden?.id];
    if (deletedType) {
      try {
        window.dispatchEvent(
          new CustomEvent("user-options-changed", {
            detail: {
              type: deletedType,
              action: "delete",
              value: deletedType === "drone" ? fullValue : displayText,
            },
          })
        );
        if (deletedType === "drone") {
          window.dispatchEvent(
            new CustomEvent("user-drones-changed", {
              detail: { action: "delete", value: fullValue },
            })
          );
        }
        localStorage.setItem("user-options-changed", String(Date.now()));
      } catch (err) {
        console.warn("Failed to dispatch sync events", err);
      }
    }

    // Remove from grouped pool (if applicable) so it stays deleted
    if (hidden?.id === "maintenanceDrone" || hidden?.id === "filterDrone") {
      const dd = wrapper.querySelector(".dropdown");
      const pool = dd?.querySelector(":scope > .drone-symbol-pool");
      if (pool) {
        pool.querySelectorAll(".drone-symbol-option").forEach((opt) => {
          const id = opt.dataset.optionId;
          if (id && id === String(optionId)) opt.remove();
        });
      }
      if (dd?.dataset?.droneGrouped === "1") {
        renderDroneNamesView(dd);
        if (dd.dataset.droneMode === "symbols") renderDroneSymbolsView(dd);
      }
    }

    optionToDelete.remove();
    optionToDelete = null;
    const modal = document.getElementById("confirmDeleteModal");
    const droneModal = document.getElementById("confirmDeleteDroneModal");
    if (modal) modal.classList.remove("show");
    if (droneModal) droneModal.classList.remove("show");
  };

  window.confirmDeleteDrone = async function () {
    if (!optionToDelete) return;

    const dropdown = optionToDelete.closest(".dropdown");
    const fieldId = dropdown?.dataset?.fieldId;
    const wrapper = fieldId ? document.getElementById(fieldId) : optionToDelete.closest(".form-field");
    if (!wrapper) return;

    const selected = wrapper.querySelector(".selected");
    const hidden = wrapper.querySelector("input[type='hidden']");
    const displayText = optionToDelete.querySelector(".option-text")?.innerText || "";
    const fullValue = optionToDelete.dataset.droneValue || displayText;
    const optionId = optionToDelete.dataset.optionId;

    if (!optionId) {
      showAlert("この項目は削除できません。", "注意", "warning");
      window.closeConfirmDrone();
      return;
    }

    const token = getToken();
    if (!token) {
      showAlert("ログインしてください。", "注意", "warning");
      window.closeConfirmDrone();
      return;
    }

    try {
      const res = await fetch(`${API_URL}/api/user-options/${encodeURIComponent(optionId)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        clearTokenAndRedirect();
        return;
      }
      if (!res.ok) throw new Error("delete failed");
    } catch (err) {
      console.error("Delete option failed", err);
      showToast("削除に失敗しました", "error");
      return;
    }

    if (hidden?.value === fullValue) {
      hidden.value = "";
      hidden.dataset.reg = "";
      if (selected) {
        selected.innerText = "選択してください";
      }
    }

    const deletedType = optionTypeByHiddenId[hidden?.id];
    if (deletedType) {
      try {
        window.dispatchEvent(
          new CustomEvent("user-options-changed", {
            detail: {
              type: deletedType,
              action: "delete",
              value: deletedType === "drone" ? fullValue : displayText,
            },
          })
        );
        if (deletedType === "drone") {
          window.dispatchEvent(
            new CustomEvent("user-drones-changed", {
              detail: { action: "delete", value: fullValue },
            })
          );
        }
        localStorage.setItem("user-options-changed", String(Date.now()));
      } catch (err) {
        console.warn("Failed to dispatch sync events", err);
      }
    }

    // Remove from grouped pool (if applicable) so it stays deleted
    if (hidden?.id === "maintenanceDrone" || hidden?.id === "filterDrone") {
      const dd = wrapper.querySelector(".dropdown");
      const pool = dd?.querySelector(":scope > .drone-symbol-pool");
      if (pool) {
        pool.querySelectorAll(".drone-symbol-option").forEach((opt) => {
          const id = opt.dataset.optionId;
          if (id && id === String(optionId)) opt.remove();
        });
      }
      if (dd?.dataset?.droneGrouped === "1") {
        renderDroneNamesView(dd);
        if (dd.dataset.droneMode === "symbols") renderDroneSymbolsView(dd);
      }
    }

    optionToDelete.remove();
    optionToDelete = null;
    const modal = document.getElementById("confirmDeleteModal");
    const droneModal = document.getElementById("confirmDeleteDroneModal");
    if (modal) modal.classList.remove("show");
    if (droneModal) droneModal.classList.remove("show");
  };
}

export async function setupMaintenanceDroneSelects() {
  const maintenanceDrone = document.getElementById("maintenanceDrone");
  const filterDrone = document.getElementById("filterDrone");

  if (!maintenanceDrone && !filterDrone) return;

  const refresh = async () => {
    let droneNames = [];
    droneRegistryGroups.forEach((g) => {
      (g.symbols || []).forEach((sym) => {
        droneNames.push(formatDroneValue(g.name, sym));
      });
    });
    const optionIdByValue = new Map();
    const regIdByValue = new Map();

    try {
      const apiDrones = await fetchDronesFromApi();
      apiDrones.forEach((opt) => {
        if (opt.id) optionIdByValue.set(opt.value, opt.id);
        if (!droneNames.includes(opt.value)) droneNames.push(opt.value);
      });
    } catch (err) {
      console.error("Failed to load drones from API:", err);
    }

    droneNames.forEach((name) => {
      const regId = getDroneRegId(name);
      if (regId) regIdByValue.set(name, regId);
    });

    if (maintenanceDrone?.tagName === "SELECT") {
      populateSelect(maintenanceDrone, droneNames, {
        placeholder: "選択してください",
      });
    } else {
      installUserOptionGlobals();
      populateCustomSelect(maintenanceDrone, droneNames, {
        placeholder: "選択してください",
        optionIdByValue,
        regIdByValue,
      });
    }

    if (filterDrone?.tagName === "SELECT") {
      populateSelect(filterDrone, droneNames, {
        placeholder: "選択してください",
      });
    } else {
      installUserOptionGlobals();
      populateCustomSelect(filterDrone, droneNames, {
        placeholder: "選択してください",
        optionIdByValue,
        regIdByValue,
      });
    }
  };

  await refresh();

  // Realtime sync when other UI adds/removes drones
  window.addEventListener("user-drones-changed", refresh);
  window.addEventListener("user-options-changed", (e) => {
    if (e?.detail?.type === "drone") refresh();
  });

  // Keep in sync when user updates drones elsewhere then returns
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
  window.addEventListener("storage", (e) => {
    if (e.key === "token") refresh();
  });
}

export async function setupMaintenanceEngineerSelects() {
  const engineerSelect = document.getElementById("maintenanceEngineer");
  if (!engineerSelect) return;

  const refresh = async () => {
    let engineers = [];
    const optionIdByValue = new Map();

    // Merge both lists so it works regardless of which type the app stores as "engineer".
    // (Some environments may only have pilot options UI.)
    try {
      const userEngineers = await fetchUserOptionItems("engineer");
      userEngineers.forEach((opt) => {
        if (!engineers.includes(opt.value)) engineers.push(opt.value);
      });
    } catch (err) {
      console.warn("Failed to load user engineers (type=engineer)", err);
    }

    try {
      const userPilots = await fetchPilotItems();
      userPilots.forEach((opt) => {
        optionIdByValue.set(opt.value, opt.id);
        if (!engineers.includes(opt.value)) engineers.push(opt.value);
      });
    } catch (err) {
      console.warn("Failed to load pilots", err);
    }

    if (engineerSelect?.tagName === "SELECT") {
      populatePlainSelect(engineerSelect, engineers, {
        placeholder: "選択してください",
      });
    } else {
      installUserOptionGlobals();
      populateCustomSelect(engineerSelect, engineers, {
        placeholder: "選択してください",
        optionIdByValue,
      });
    }
  };

  await refresh();

  window.addEventListener("user-options-changed", (e) => {
    const t = e?.detail?.type;
    if (t === "engineer" || t === "pilot") refresh();
  });
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
  window.addEventListener("storage", (e) => {
    if (e.key === "token") refresh();
  });
}
