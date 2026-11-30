function getToken() {
  return localStorage.getItem("token");
}

function parseDurationToSeconds(value) {
  if (value == null || value === "") return 0;
  const str = String(value).trim();
  if (str.includes(":")) {
    const parts = str.split(":");
    const hour = Number(parts[0] ?? 0);
    const minute = Number(parts[1] ?? 0);
    return (hour * 60 + minute) * 60;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return num > 1000 ? num : num * 60;
}

function getDroneTypeName(droneValue) {
  if (!droneValue) return "不明";
  const str = String(droneValue).trim();
  const jp = str.match(/^(.+?)\s*[（(]/);
  if (jp) return jp[1].trim();
  return str || "不明";
}

function getPilotName(f) {
  return f.pilotName || f.Pilot?.fullName || f.pilot || "不明";
}

function formatDuration(totalSeconds) {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const totalMin = Math.max(0, Math.round(safe / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}`;
}

let chartInstances = {};
let lastAggregatedData = null;

const CHART_PALETTE = [
  "#09637E", "#088395", "#7AB2B2", "#EBF4F6",
  "#1B3C53", "#234C6A", "#456882", "#E3E3E3",
  "#DFF2EB", "#B9E5E8", "#7AB2D3", "#4A628A",
];

const CHART_PALETTE_2 = [...new Map([
  "#134B70", "#508C9B", "#EEEEEE", "#C2DEDC",
  "#ECE5C7", "#CDC2AE", "#116A7B", "#B3C8CF",
  "#BED7DC", "#F1EEDC", "#E5DDC5", "#201E43",
].map((c) => [c.toLowerCase(), c])).values()];

function getColorsForCount(palette, count) {
  const used = new Set(palette.map((c) => c.toLowerCase()));
  const result = palette.slice(0, count);
  for (let i = palette.length; i < count; i++) {
    let color;
    for (let k = 0; k < 300; k++) {
      const n = ((i + 1) * 7919 + k * 2654435761) >>> 0;
      color = "#" + (n % 0xffffff).toString(16).padStart(6, "0");
      if (!used.has(color.toLowerCase())) break;
    }
    color = color || "#" + ((i * 7919) % 0xffffff).toString(16).padStart(6, "0");
    used.add(color.toLowerCase());
    result.push(color);
  }
  return result;
}

function isMobile() {
  return typeof window !== "undefined" && window.innerWidth <= 768;
}

function getGridConfig() {
  const base = {
    left: "2%",
    right: "2%",
    bottom: "3%",
    top: "14%",
    containLabel: true,
  };
  if (isMobile()) {
    base.left = 40;
    base.right = 40;
    base.top = "16%";
  }
  return base;
}

const ECHARTS_BASE = {
  textStyle: {
    fontFamily: '"Inter", "Noto Sans JP", -apple-system, BlinkMacSystemFont, sans-serif',
    fontSize: 12,
    color: "#64748b",
  },
  grid: getGridConfig(),
  tooltip: {
    trigger: "axis",
    backgroundColor: "rgba(255,255,255,0.98)",
    borderColor: "#e2e8f0",
    borderWidth: 1,
    padding: [12, 16],
    textStyle: { fontSize: 13, color: "#1e293b", fontFamily: '"Inter", "Noto Sans JP", sans-serif' },
    formatter: (params) => {
      if (!params || !params.length) return "";
      const p = params[0];
      const val = p.value;
      return `<div style="font-weight:600;margin-bottom:6px;color:#0f172a">${p.name}</div><div style="color:#64748b">${formatDuration(val * 60)} (${val}分)</div>`;
    },
  },
  axisPointer: {
    lineStyle: { color: "#cbd5e1", width: 1 },
    label: { backgroundColor: "#64748b" },
  },
};

async function fetchFlights() {
  const token = getToken();
  if (!token) return [];

  const currentUserName = localStorage.getItem("userName");
  let url = `${API_URL}/api/flights`;
  if (currentUserName) {
    url = `${API_URL}/api/flights?pilot=${encodeURIComponent(currentUserName)}`;
  }

  try {
    const res = await fetch(url, {
      headers: { Authorization: "Bearer " + token },
    });
    const j = await res.json();
    return Array.isArray(j) ? j : j.flights || [];
  } catch (e) {
    console.error("Failed to fetch flights:", e);
    return [];
  }
}

function aggregateData(flights) {
  const byDrone = new Map();
  const byPilot = new Map();
  const byMonth = new Map();
  const byMonthByDrone = new Map();
  const purposeByDrone = new Map();
  const purposeOverall = new Map();

  for (const f of flights) {
    const sec = parseDurationToSeconds(f.duration);
    if (sec <= 0) continue;

    const droneName = getDroneTypeName(f.drone);
    const pilotName = getPilotName(f);
    const purpose = f.purpose || "その他";

    byDrone.set(droneName, (byDrone.get(droneName) || 0) + sec);
    byPilot.set(pilotName, (byPilot.get(pilotName) || 0) + sec);
    purposeOverall.set(purpose, (purposeOverall.get(purpose) || 0) + sec);

    const dateStr = f.takeoffTime ? f.takeoffTime.substring(0, 7) : "";
    if (dateStr) {
      byMonth.set(dateStr, (byMonth.get(dateStr) || 0) + sec);
      if (!byMonthByDrone.has(dateStr)) {
        byMonthByDrone.set(dateStr, new Map());
      }
      const dm = byMonthByDrone.get(dateStr);
      dm.set(droneName, (dm.get(droneName) || 0) + sec);
    }

    if (!purposeByDrone.has(droneName)) {
      purposeByDrone.set(droneName, new Map());
    }
    const pm = purposeByDrone.get(droneName);
    pm.set(purpose, (pm.get(purpose) || 0) + sec);
  }

  return {
    byDrone,
    byPilot,
    byMonth,
    byMonthByDrone,
    purposeByDrone,
    purposeOverall,
  };
}

function destroyChart(id) {
  if (chartInstances[id]) {
    chartInstances[id].dispose();
    chartInstances[id] = null;
  }
}

function initChart(domId) {
  const el = document.getElementById(domId);
  if (!el) return null;
  return echarts.init(el, null, { renderer: "canvas" });
}

function renderChartByDrone(data) {
  destroyChart("chartByDrone");
  const chart = initChart("chartByDrone");
  if (!chart) return;

  const entries = [...data.byDrone.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12);

  const n = entries.length;
  const needRotate = isMobile() && n > 4;
  const droneColors = getColorsForCount(CHART_PALETTE, n);

  const option = {
    ...ECHARTS_BASE,
    grid: getGridConfig(),
    xAxis: {
      type: "category",
      data: entries.map(([k]) => k),
      axisLine: { lineStyle: { color: "#e2e8f0", width: 1 } },
      axisTick: { show: false },
      axisLabel: {
        color: "#64748b",
        fontSize: isMobile() ? 10 : 11,
        interval: 0,
        hideOverlap: needRotate,
        rotate: needRotate ? -25 : 0,
        margin: needRotate ? 8 : 4,
      },
    },
    yAxis: {
      type: "value",
      name: "分",
      nameTextStyle: { color: "#94a3b8", fontSize: 11 },
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: "#f1f5f9", width: 1 } },
      axisLabel: { color: "#64748b", fontSize: 11 },
    },
    series: [{
      type: "bar",
      data: entries.map(([, v], i) => ({
        value: Math.round(v / 60),
        itemStyle: { color: droneColors[i] },
      })),
      barWidth: "48%",
      barMaxWidth: 32,
      itemStyle: { borderRadius: [6, 6, 0, 0] },
      animationDuration: 600,
      animationEasing: "cubicOut",
    }],
  };

  chart.setOption(option);
  chartInstances.chartByDrone = chart;
}

function renderChartPurposeByDrone(data) {
  destroyChart("chartPurposeByDrone");
  const chart = initChart("chartPurposeByDrone");
  if (!chart) return;

  const droneEntries = [...data.purposeByDrone.entries()]
    .filter(([, m]) => m.size > 0)
    .sort((a, b) => {
      const sumA = [...a[1].values()].reduce((s, v) => s + v, 0);
      const sumB = [...b[1].values()].reduce((s, v) => s + v, 0);
      return sumB - sumA;
    })
    .slice(0, 8);

  if (droneEntries.length === 0) return;

  const allPurposes = new Set();
  droneEntries.forEach(([, m]) => m.forEach((_, p) => allPurposes.add(p)));
  const purposeList = [...allPurposes];
  const nPurpose = droneEntries.length;
  const needRotatePurpose = isMobile() && nPurpose > 4;
  const purposeColors = getColorsForCount(CHART_PALETTE_2, purposeList.length);

  const series = purposeList.map((purpose, i) => {
    const color = purposeColors[i];
    const item = {
      name: purpose,
      type: "bar",
      stack: "total",
      itemStyle: { color },
      data: droneEntries.map((_, catIndex) => {
        const m = droneEntries[catIndex][1];
        const val = Math.round((m.get(purpose) || 0) / 60);
        if (val === 0) return 0;
        const hasAbove = purposeList.slice(i + 1).some((p) => Math.round((m.get(p) || 0) / 60) > 0);
        let borderRadius = [0, 0, 0, 0];
        if (!hasAbove) borderRadius = [6, 6, 0, 0];
        return {
          value: val,
          itemStyle: {
            color,
            borderRadius,
          },
        };
      }),
    };
    if (i === 0) {
      item.barWidth = "42%";
      item.barMaxWidth = 27;
    }
    return item;
  });

  const option = {
    ...ECHARTS_BASE,
    legend: {
      type: "scroll",
      bottom: 0,
      textStyle: { color: "#64748b", fontSize: 11, fontFamily: '"Inter", "Noto Sans JP", sans-serif' },
      itemGap: 16,
      itemWidth: 12,
      itemHeight: 12,
    },
    tooltip: {
      ...ECHARTS_BASE.tooltip,
      formatter: (params) => {
        if (!params || !params.length) return "";
        let html = `<div style="font-weight:600;margin-bottom:6px">${params[0].axisValue}</div>`;
        params.forEach((p) => {
          if (p.value > 0) {
            html += `<div style="display:flex;justify-content:space-between;gap:16px;margin:2px 0"><span>${p.marker} ${p.seriesName}</span><span>${formatDuration(p.value * 60)}</span></div>`;
          }
        });
        return html;
      },
    },
    xAxis: {
      type: "category",
      data: droneEntries.map(([k]) => k),
      axisLine: { lineStyle: { color: "#e2e8f0" } },
      axisLabel: {
        color: "#64748b",
        fontSize: isMobile() ? 10 : 11,
        hideOverlap: needRotatePurpose,
        rotate: needRotatePurpose ? -25 : 0,
        margin: needRotatePurpose ? 8 : 4,
      },
    },
    yAxis: {
      type: "value",
      name: "分",
      nameTextStyle: { color: "#94a3b8" },
      axisLine: { show: false },
      splitLine: { lineStyle: { color: "#f1f5f9", type: "dashed" } },
      axisLabel: { color: "#64748b" },
    },
    series,
    grid: { ...getGridConfig(), bottom: "18%" },
  };

  chart.setOption(option);
  chartInstances.chartPurposeByDrone = chart;
}

function getMonthRange(count = 12) {
  const now = new Date();
  const months = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  return months;
}

function renderChartMonthlyTrend(data) {
  destroyChart("chartMonthlyTrend");
  const chart = initChart("chartMonthlyTrend");
  if (!chart) return;

  const monthEntries = [...data.byMonthByDrone.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const dataMonths = monthEntries.map(([k]) => k);
  const months = dataMonths.length >= 2
    ? dataMonths
    : getMonthRange(6);

  const allDrones = new Set();
  monthEntries.forEach(([, dm]) => dm.forEach((_, d) => allDrones.add(d)));
  const droneList = [...allDrones].sort();
  const trendColors = getColorsForCount(CHART_PALETTE_2, droneList.length);

  const series = droneList.map((drone, i) => ({
    name: drone,
    type: "line",
    smooth: true,
    symbol: "circle",
    symbolSize: isMobile() ? 5 : 6,
    showSymbol: true,
    data: months.map((m) => {
      const dm = data.byMonthByDrone.get(m);
      return dm ? Math.round((dm.get(drone) || 0) / 60) : 0;
    }),
    lineStyle: { width: 2.5, color: trendColors[i] },
    itemStyle: { color: trendColors[i], borderWidth: 0 },
  }));

  const option = {
    ...ECHARTS_BASE,
    grid: { ...getGridConfig(), left: isMobile() ? 40 : "4%", right: isMobile() ? 40 : "6%", bottom: "20%", top: isMobile() ? "18%" : "10%" },
    legend: {
      type: "scroll",
      bottom: 0,
      left: "center",
      textStyle: { color: "#64748b", fontSize: 11, fontFamily: '"Inter", "Noto Sans JP", sans-serif' },
      itemGap: 14,
      itemWidth: 12,
      itemHeight: 12,
    },
    tooltip: {
      ...ECHARTS_BASE.tooltip,
      trigger: "axis",
      formatter: (params) => {
        if (!params || !params.length) return "";
        let html = `<div style="font-weight:600;margin-bottom:6px">${params[0].axisValue}</div>`;
        params.forEach((p) => {
          if (p.value > 0) {
            html += `<div style="display:flex;justify-content:space-between;gap:16px;margin:2px 0"><span>${p.marker} ${p.seriesName}</span><span>${formatDuration(p.value * 60)}</span></div>`;
          }
        });
        return html;
      },
    },
    xAxis: {
      type: "category",
      boundaryGap: [0.03, 0.03],
      data: months,
      axisLine: { lineStyle: { color: "#e2e8f0" } },
      axisLabel: {
        color: "#64748b",
        fontSize: 10,
        rotate: isMobile() ? -25 : -20,
        margin: 12,
        interval: 0,
      },
    },
    yAxis: {
      type: "value",
      name: "分",
      nameTextStyle: { color: "#94a3b8", fontSize: 11 },
      nameGap: isMobile() ? 12 : 8,
      axisLine: { show: false },
      splitLine: { lineStyle: { color: "#f1f5f9", type: "dashed" } },
      axisLabel: { color: "#64748b" },
    },
    series,
  };

  chart.setOption(option);
  chartInstances.chartMonthlyTrend = chart;
}

function renderChartByPilot(data) {
  destroyChart("chartByPilot");
  const chart = initChart("chartByPilot");
  if (!chart) return;

  const entries = [...data.byPilot.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12);

  const pilotColors = getColorsForCount(CHART_PALETTE, entries.length);

  const option = {
    ...ECHARTS_BASE,
    grid: { ...ECHARTS_BASE.grid, left: "18%" },
    xAxis: {
      type: "value",
      name: "分",
      nameTextStyle: { color: "#94a3b8" },
      axisLine: { show: false },
      splitLine: { lineStyle: { color: "#f1f5f9", type: "dashed" } },
      axisLabel: { color: "#64748b" },
    },
    yAxis: {
      type: "category",
      data: entries.map(([k]) => k),
      axisLine: { lineStyle: { color: "#e2e8f0" } },
      axisLabel: { color: "#64748b" },
    },
    series: [{
      type: "bar",
      data: entries.map(([, v], i) => ({
        value: Math.round(v / 60),
        itemStyle: { color: pilotColors[i] },
      })),
      barWidth: "56%",
      barMaxWidth: 24,
      itemStyle: { borderRadius: [0, 6, 6, 0] },
      animationDuration: 600,
      animationEasing: "cubicOut",
    }],
    tooltip: {
      ...ECHARTS_BASE.tooltip,
      formatter: (params) => {
        if (!params || !params.length) return "";
        const p = params[0];
        return `<div style="font-weight:600;margin-bottom:4px">${p.name}</div>${formatDuration(p.value * 60)} (${p.value}分)`;
      },
    },
  };

  chart.setOption(option);
  chartInstances.chartByPilot = chart;
}

async function loadAndRenderCharts() {
  const loadingEl = document.getElementById("chartsLoading");
  const containerEl = document.getElementById("chartsContainer");
  const emptyEl = document.getElementById("chartsEmpty");

  if (loadingEl) loadingEl.style.display = "flex";
  if (containerEl) containerEl.style.display = "none";
  if (emptyEl) emptyEl.style.display = "none";

  const flights = await fetchFlights();
  const data = aggregateData(flights);

  if (loadingEl) loadingEl.style.display = "none";

  const hasData =
    data.byDrone.size > 0 ||
    data.byPilot.size > 0 ||
    data.byMonthByDrone.size > 0 ||
    data.purposeByDrone.size > 0;

  if (!hasData) {
    if (emptyEl) emptyEl.style.display = "flex";
    return;
  }

  if (containerEl) containerEl.style.display = "grid";

  lastAggregatedData = data;
  resizeAllCharts._lastMobile = isMobile();
  renderChartByDrone(data);
  renderChartPurposeByDrone(data);
  renderChartMonthlyTrend(data);
  renderChartByPilot(data);
}

function resizeAllCharts() {
  const wasMobile = resizeAllCharts._lastMobile;
  const nowMobile = isMobile();
  resizeAllCharts._lastMobile = nowMobile;
  if (wasMobile !== nowMobile && lastAggregatedData) {
    renderChartByDrone(lastAggregatedData);
    renderChartPurposeByDrone(lastAggregatedData);
    renderChartMonthlyTrend(lastAggregatedData);
    renderChartByPilot(lastAggregatedData);
  } else {
    Object.values(chartInstances).forEach((ch) => ch && ch.resize());
  }
}

document.addEventListener("DOMContentLoaded", () => {
  loadAndRenderCharts();

  const btn = document.getElementById("btnRefreshCharts");
  if (btn) btn.addEventListener("click", loadAndRenderCharts);

  window.addEventListener("resize", resizeAllCharts);
});
