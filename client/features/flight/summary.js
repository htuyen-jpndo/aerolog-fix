// features/flight/summary.js
// import { formatDuration } from "./shared/utils.js";
import { formatDuration } from "../shared/utils.js";


export const flightSummaries = { drones: {}, pilots: {} };

export function updateFlightSummary(pilot, drone, durationSec) {
  if (!flightSummaries.drones[drone]) flightSummaries.drones[drone] = 0;
  if (!flightSummaries.pilots[pilot]) flightSummaries.pilots[pilot] = 0;

  flightSummaries.drones[drone] += durationSec;
  flightSummaries.pilots[pilot] += durationSec;
}

export function renderSummaries() {
  const droneTable = document.getElementById("droneSummaryTable");
  const pilotTable = document.getElementById("pilotSummaryTable");
  if (!droneTable || !pilotTable) return;

  // Reset tables to header-only state (avoid duplicate rows)
  const droneHeader = droneTable.querySelector("tr");
  const pilotHeader = pilotTable.querySelector("tr");
  droneTable.innerHTML = droneHeader ? droneHeader.outerHTML : "";
  pilotTable.innerHTML = pilotHeader ? pilotHeader.outerHTML : "";

  // Render drone rows
  const droneRows = Object.entries(flightSummaries.drones)
    .map(([drone, sec]) => `<tr><td>${drone}</td><td>${formatDuration(sec)}</td></tr>`)
    .join("");
  if (droneRows) droneTable.insertAdjacentHTML("beforeend", droneRows);

  // Render pilot rows
  const pilotRows = Object.entries(flightSummaries.pilots)
    .map(([pilot, sec]) => `<tr><td>${pilot}</td><td>${formatDuration(sec)}</td></tr>`)
    .join("");
  if (pilotRows) pilotTable.insertAdjacentHTML("beforeend", pilotRows);
}
