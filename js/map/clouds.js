// 預報格點、圖例切換、單點查詢與火燒雲光路。
let activeWeatherPopup = null;
function invalidateWeatherPopup(force = false) {
  if (!activeWeatherPopup) return;
  const { popup, stamp } = activeWeatherPopup;
  if (!force && stamp === windFieldHour()) return;
  activeWeatherPopup = null;
  if (map?.hasLayer(popup)) map.closePopup(popup);
}
const WEATHER_POINT_FIELDS = [
  "cloud_cover",
  "cloud_cover_low",
  "cloud_cover_mid",
  "cloud_cover_high",
  "temperature_2m",
  "relative_humidity_2m",
  "visibility",
  "precipitation",
  "precipitation_probability",
  "wind_speed_10m",
  "wind_direction_10m",
];

function weatherIndexForStamp(hourly, stamp) {
  const times = hourly?.time;
  if (!Array.isArray(times) || !times.length) return -1;
  return times.indexOf(stamp);
}

async function loadWeatherPointData(lat, lon, stamp) {
  // Query the exact clicked coordinates. The response also returns the model grid-cell
  // coordinates; never interpolate a few regional samples and present them as this point.
  const gridLat = Number(lat);
  const gridLon = Number(lon);
  const cacheKey = `${gridLat.toFixed(5)},${gridLon.toFixed(5)}`;
  const cached = weatherPointCache.get(cacheKey);
  let data = cached && Date.now() - cached.received < WIND_FIELD_TTL ? cached.data : null;
  if (!data) {
    let pending = weatherPointRequests.get(cacheKey);
    if (!pending) {
      const params = new URLSearchParams({
        latitude: gridLat.toFixed(5),
        longitude: gridLon.toFixed(5),
        hourly: WEATHER_POINT_FIELDS.join(","),
        forecast_days: "7",
        timezone: "Asia/Taipei",
        models: "ecmwf_ifs",
      });
      pending = safeOpenMeteoFetch(`https://api.open-meteo.com/v1/forecast?${params}`, 10000)
        .then((result) => {
          weatherPointCache.set(cacheKey, { data: result, received: Date.now() });
          return result;
        })
        .finally(() => weatherPointRequests.delete(cacheKey));
      weatherPointRequests.set(cacheKey, pending);
    }
    data = await pending;
  }
  const hourly = data?.hourly;
  const index = weatherIndexForStamp(hourly, stamp);
  if (index < 0) throw Error("所選時段暫無資料");
  const values = Object.fromEntries(
    WEATHER_POINT_FIELDS.map((key) => {
      const raw = hourly?.[key]?.[index];
      return [key, Number.isFinite(raw) ? raw : null];
    }),
  );
  const time = index >= 0 ? hourly.time[index] : stamp;
  return {
    values,
    stamp: time,
    source: "Open‑Meteo ECMWF IFS 單點 API",
    model: "ECMWF IFS HRES 約 9 km",
    retrievedAt: weatherPointCache.get(cacheKey)?.received || Date.now(),
    gridLatitude: data?.latitude,
    gridLongitude: data?.longitude,
    gridInterpolated: false,
  };
}

async function showWeatherPointPopup(lat, lon, revision, retryAfterCooldown = true) {
  const stage = document.getElementById("visualStage");
  const size = map.getSize();
  const popup = L.popup({
    maxWidth: Math.max(100, Math.min(300, size.x - 70)),
    maxHeight: Math.max(50, size.y - 76),
    closeButton: true,
    autoPan: true,
    className: "forecast-popup",
  })
    .setLatLng([lat, lon])
    .setContent(
      `<div class="weather-point-card"><strong>📍 ${lat.toFixed(4)}°, ${lon.toFixed(4)}°</strong><div>正在查詢 Open‑Meteo ECMWF…</div></div>`,
    )
    .openOn(map);
  stage.classList.add("inspect-point");
  popup.once("remove", () => {
    if (activeWeatherPopup?.popup === popup) activeWeatherPopup = null;
    stage.classList.remove("inspect-point");
  });
  const requestedStamp = windFieldHour();
  activeWeatherPopup = { popup, stamp: requestedStamp };
  try {
    const point = await loadWeatherPointData(lat, lon, requestedStamp);
    if (revision !== mapPickRevision || requestedStamp !== windFieldHour() || !map.hasLayer(popup))
      return;
    const value = (key) => point.values[key];
    const fmt = (number, unit, digits = 0) =>
      Number.isFinite(number) ? `${number.toFixed(digits)}${unit}` : "無資料";
    const stamp = point.stamp.replace("T", " ");
    const rows = [
      ["總雲量", fmt(value("cloud_cover"), "%")],
      [
        "低雲 / 中雲 / 高雲",
        `${fmt(value("cloud_cover_low"), "%")} / ${fmt(value("cloud_cover_mid"), "%")} / ${fmt(value("cloud_cover_high"), "%")}`,
      ],
      [
        "溫度 / 濕度",
        `${fmt(value("temperature_2m"), "°C", 1)} / ${fmt(value("relative_humidity_2m"), "%")}`,
      ],
      [
        "能見度",
        fmt(Number.isFinite(value("visibility")) ? value("visibility") / 1000 : null, " km", 1),
      ],
      [
        "降雨量 / 機率",
        `${fmt(value("precipitation"), " mm", 1)} / ${fmt(value("precipitation_probability"), "%")}`,
      ],
      [
        "風速 / 風向",
        `${fmt(value("wind_speed_10m"), " km/h", 1)} / ${fmt(value("wind_direction_10m"), "°")}`,
      ],
    ];
    const sampledAt = Number.isFinite(point.retrievedAt)
      ? new Date(point.retrievedAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false })
      : "取得時間缺值";
    const gridLabel =
      Number.isFinite(point.gridLatitude) && Number.isFinite(point.gridLongitude)
        ? `｜模式格點 ${point.gridLatitude.toFixed(3)}, ${point.gridLongitude.toFixed(3)}`
        : "";
    const content = `<div class="weather-point-card"><strong>📍 點選位置 ${lat.toFixed(4)}°, ${lon.toFixed(4)}°</strong><div class="weather-point-time">${stamp}（預報有效時間）｜${point.source}｜${point.model || "ECMWF IFS"}${gridLabel}<br>取得於 ${sampledAt}</div><div class="weather-point-rows">${rows.map(([label, result]) => `<div><span>${label}</span><b>${result}</b></div>`).join("")}</div></div>`;
    popup.setContent(content);
  } catch (error) {
    if (revision !== mapPickRevision || requestedStamp !== windFieldHour() || !map.hasLayer(popup))
      return;
    const detail = String(error?.message || "");
    if (retryAfterCooldown && (detail.includes("限流冷卻") || detail.includes("HTTP 429"))) {
      const waitMs = Math.max(1000, openMeteoCooldownUntil - Date.now() + 300);
      popup.setContent(
        `<div class="weather-point-card"><strong>📍 ${lat.toFixed(4)}°, ${lon.toFixed(4)}°</strong><div>Open‑Meteo 正在限流，已排定冷卻結束後重試。</div><small>約 ${Math.ceil(waitMs / 1000)} 秒後自動更新；保持此視窗開啟即可。</small></div>`,
      );
      setTimeout(() => {
        if (revision === mapPickRevision && map.hasLayer(popup))
          showWeatherPointPopup(lat, lon, revision, false);
      }, waitMs);
      return;
    }
    const message = String(error?.message || "連線失敗").replace(/[<>&"']/g, "");
    popup.setContent(
      `<div class="weather-point-card"><strong>📍 ${lat.toFixed(4)}°, ${lon.toFixed(4)}°</strong><div>該點預報暫時無法取得：${message}</div><small>目前不以鄰近點或估算值冒充該點資料。</small></div>`,
    );
  }
}

const FIRE_DISTANCES = [0, 30, 80, 150];
let fireRoute = null;

let selectedWeatherLayer = "";
let forecastCloudOverlayActive = false;
let selectedCloudField = "cloud_cover";
const weatherPointCache = new Map();
const weatherPointRequests = new Map();
const weatherGridCanvas = document.getElementById("weatherGridCanvas");
const weatherGridCtx = weatherGridCanvas.getContext("2d");
let weatherGridKey = "";

function toggleForecastCloudOverlay() {
  if (mapContentMode !== "spot" || visualMode !== "map") return;
  invalidateWeatherPopup(true);
  forecastCloudOverlayActive = !forecastCloudOverlayActive;
  const button = document.getElementById("btnForecastCloudOverlay");
  button.classList.toggle("active", forecastCloudOverlayActive);
  button.setAttribute("aria-pressed", String(forecastCloudOverlayActive));
  document.getElementById("spotCloudFieldControl").hidden = !forecastCloudOverlayActive;
  document.getElementById("mapClickModeGroup").style.display = forecastCloudOverlayActive
    ? "none"
    : "inline-flex";
  document.getElementById("mapAzPill").style.display = forecastCloudOverlayActive
    ? "none"
    : "inline-flex";
  if (forecastCloudOverlayActive) {
    selectedWeatherLayer = "clouds";
    selectedCloudField = document.getElementById("spotCloudFieldSelect").value || "cloud_cover";
  } else {
    selectedWeatherLayer = "";
    clearWeatherGrid();
    clearRegionalWind();
  }
  syncRegionalWind();
  updateAll(true);
}

function changeForecastCloudField(field) {
  if (!["cloud_cover", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high"].includes(field)) return;
  selectedCloudField = field;
  clearWeatherGrid();
  clearRegionalWind();
  syncRegionalWind();
}

function setWeatherLayer(layer) {
  const supported = ["wind", "rain", "clouds", "visibility", "tempHumidity"];
  if (!supported.includes(layer)) return;
  selectedWeatherLayer = layer;
  const buttons = [
    ["btnWindGrid", "wind"],
    ["btnRainGrid", "rain"],
    ["btnCloudGrid", "clouds"],
    ["btnVisibilityGrid", "visibility"],
    ["btnTempHumidityGrid", "tempHumidity"],
  ];
  for (const [id, key] of buttons) {
    const button = document.getElementById(id);
    const active = selectedWeatherLayer === key;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  document.getElementById("cloudFieldControl").hidden = layer !== "clouds";
  if (layer === "wind") clearWeatherGrid();
  clearRegionalWind();
  syncRegionalWind();
}

function changeCloudField(field) {
  if (!["cloud_cover", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high"].includes(field)) return;
  selectedCloudField = field;
  clearWeatherGrid();
  clearRegionalWind();
  syncRegionalWind();
}

function clearWeatherGrid() {
  if (weatherGridKey) weatherGridCtx.clearRect(0, 0, weatherGridCanvas.width, weatherGridCanvas.height);
  weatherGridKey = "";
}

function renderWeatherGrid(field, stamp) {
  const cloudOverlayOnSpotMap =
    forecastCloudOverlayActive && mapContentMode === "spot" && selectedWeatherLayer === "clouds";
  if (
    !["rain", "clouds", "visibility", "tempHumidity"].includes(selectedWeatherLayer) ||
    (mapContentMode !== "weather" && !cloudOverlayOnSpotMap)
  ) {
    clearWeatherGrid();
    return;
  }
  const size = map.getSize();
  const center = map.getCenter();
  const key = `${selectedWeatherLayer}:${selectedCloudField}:${field.received}:${stamp}:${size.x}:${size.y}:${map.getZoom()}:${center.lat.toFixed(6)}:${center.lng.toFixed(6)}`;
  if (key === weatherGridKey) return;
  clearWeatherGrid();
  if (selectedWeatherLayer === "clouds") {
    return renderCloudCoverageGrid(field, stamp, size, key);
  }
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  weatherGridCanvas.width = Math.round(size.x * ratio);
  weatherGridCanvas.height = Math.round(size.y * ratio);
  weatherGridCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
  for (let row = 0; row < WIND_GRID_SIZE; row++) {
    for (let col = 0; col < WIND_GRID_SIZE; col++) {
      const index = row * WIND_GRID_SIZE + col;
      const hourly = field.hourly[index];
      const timeIndex = hourly?.time?.indexOf(stamp) ?? -1;
      const rain = hourly?.precipitation_probability?.[timeIndex];
      const amount = hourly?.precipitation?.[timeIndex];
      const clouds = hourly?.cloud_cover?.[timeIndex];
      const visibility = hourly?.visibility?.[timeIndex];
      const temperature = hourly?.temperature_2m?.[timeIndex];
      const humidity = hourly?.relative_humidity_2m?.[timeIndex];
      const valid =
        selectedWeatherLayer === "rain"
          ? [rain, amount, clouds].some(Number.isFinite)
          : selectedWeatherLayer === "visibility"
            ? Number.isFinite(visibility)
            : Number.isFinite(temperature) || Number.isFinite(humidity);
      if (!valid) continue;
      const lat =
        field.region.north - ((field.region.north - field.region.south) * row) / (WIND_GRID_SIZE - 1);
      const lon =
        field.region.west + ((field.region.east - field.region.west) * col) / (WIND_GRID_SIZE - 1);
      const point = map.latLngToContainerPoint([lat, lon]);
      const radius = Math.max(38, Math.min(135, size.x / 7));
      let color, signal, label;
      if (selectedWeatherLayer === "rain") {
        signal = Math.max(rain || 0, Math.min(100, (amount || 0) * 35));
        color =
          signal >= 60
            ? [239, 68, 68]
            : signal >= 30
              ? [245, 158, 11]
              : clouds >= 70
                ? [148, 163, 184]
                : [34, 211, 238];
        label = `${Number.isFinite(amount) ? `${amount.toFixed(1)}mm` : "—mm"}｜雨${rain ?? "—"}%｜雲${clouds ?? "—"}%`;
      } else if (selectedWeatherLayer === "visibility") {
        const km = visibility / 1000;
        signal = Math.max(0, Math.min(100, (20 - km) * 5));
        color =
          km < 1 ? [239, 68, 68] : km < 5 ? [245, 158, 11] : km < 10 ? [148, 163, 184] : [34, 211, 238];
        label = `${km.toFixed(1)} km 能見`;
      } else {
        signal = Math.max(0, Math.min(100, ((temperature - 10) / 25) * 100));
        color =
          temperature < 10
            ? [59, 130, 246]
            : temperature < 18
              ? [34, 211, 238]
              : temperature < 26
                ? [34, 197, 94]
                : temperature < 32
                  ? [245, 158, 11]
                  : [239, 68, 68];
        label = `${Number.isFinite(temperature) ? `${temperature.toFixed(1)}°C` : "—°C"}｜RH ${humidity ?? "—"}%`;
      }
      const alpha = 0.13 + (Math.max(signal || 0, clouds || 0) / 100) * 0.22;
      const gradient = weatherGridCtx.createRadialGradient(
        point.x,
        point.y,
        3,
        point.x,
        point.y,
        radius,
      );
      gradient.addColorStop(0, `rgba(${color.join(",")},${alpha.toFixed(2)})`);
      gradient.addColorStop(1, `rgba(${color.join(",")},0)`);
      weatherGridCtx.fillStyle = gradient;
      weatherGridCtx.beginPath();
      weatherGridCtx.arc(point.x, point.y, radius, 0, Math.PI * 2);
      weatherGridCtx.fill();
      weatherGridCtx.font = "bold 11px sans-serif";
      weatherGridCtx.textAlign = "center";
      const labelWidth = weatherGridCtx.measureText(label).width + 10;
      weatherGridCtx.fillStyle = "rgba(5, 11, 20, 0.88)";
      weatherGridCtx.fillRect(point.x - labelWidth / 2, point.y - 9, labelWidth, 18);
      weatherGridCtx.fillStyle = "#f8fafc";
      weatherGridCtx.fillText(label, point.x, point.y + 4);
    }
  }
  weatherGridKey = key;
}

function renderCloudCoverageGrid(field, stamp, size, key) {
  const points = field.modelPoints || [];
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  weatherGridCanvas.width = Math.round(size.x * ratio);
  weatherGridCanvas.height = Math.round(size.y * ratio);
  weatherGridCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
  let drawn = 0;
  for (let i = 0; i < field.hourly.length; i++) {
    const hourly = field.hourly[i];
    const index = hourly?.time?.indexOf(stamp) ?? -1;
    const cloud = hourly?.[selectedCloudField]?.[index];
    const point = points[i];
    if (
      !Number.isFinite(cloud) ||
      cloud < 0 ||
      cloud > 100 ||
      !Number.isFinite(point?.lat) ||
      !Number.isFinite(point?.lon)
    )
      continue;
    const pixel = map.latLngToContainerPoint([point.lat, point.lon]);
    if (pixel.x < -24 || pixel.x > size.x + 24 || pixel.y < -24 || pixel.y > size.y + 24) continue;
    const color = cloud < 25 ? "#38bdf8" : cloud < 50 ? "#22d3ee" : cloud < 75 ? "#fbbf24" : "#f8fafc";
    const radius = 17;
    weatherGridCtx.beginPath();
    weatherGridCtx.fillStyle = "rgba(8,18,36,.88)";
    weatherGridCtx.strokeStyle = color;
    weatherGridCtx.lineWidth = 2;
    weatherGridCtx.arc(pixel.x, pixel.y, radius, 0, Math.PI * 2);
    weatherGridCtx.fill();
    weatherGridCtx.stroke();
    weatherGridCtx.fillStyle = "#fff";
    weatherGridCtx.font = "700 11px system-ui,sans-serif";
    weatherGridCtx.textAlign = "center";
    weatherGridCtx.textBaseline = "middle";
    weatherGridCtx.fillText(Math.round(cloud) + "%", pixel.x, pixel.y);
    drawn++;
  }
  weatherGridKey = key;
  return drawn;
}
function syncWeatherGrid() {
  if (!regionalWindView?.field) return;
  renderWeatherGrid(regionalWindView.field, regionalWindView.stamp);
}

function fireCloudSample(hourly, stamp) {
  const index = hourly?.time?.indexOf(stamp) ?? -1;
  return ["low", "mid", "high"].map((level) => {
    const percent = hourly?.[`cloud_cover_${level}`]?.[index];
    return Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : null;
  });
}

function fireCloudVerdict(samples) {
  const localLow = samples[0][0];
  const nearLow = samples[1][0];
  const midLow = samples[2][0];
  const high = samples
    .slice(1)
    .map((sample) => sample[2])
    .filter(Number.isFinite);
  if (![localLow, nearLow, midLow].every(Number.isFinite) || high.length < 2)
    return "雲量樣本不足，暫不判讀";
  if (localLow >= 65 || nearLow >= 70 || midLow >= 75) return "火燒雲潛勢偏低｜近端或光路低雲偏多";
  if (
    localLow <= 40 &&
    nearLow <= 45 &&
    midLow <= 55 &&
    high.some((value) => value >= 25 && value <= 85)
  ) {
    return "條件較有利｜近端低雲少，遠方有適量高雲";
  }
  if (high.every((value) => value < 20)) return "火燒雲潛勢偏低｜太陽方向高雲少";
  return "條件混合｜可搭配衛星雲圖判讀";
}

function renderFireCloudPanel() {
  const panel = document.getElementById("mapFirePanel");
  fireCloudLayer?.clearLayers();
  if (!panel.open || visualMode !== "map") return;
  const heading = document.getElementById("mapFireHeading");
  const status = document.getElementById("mapFireStatus");
  const table = document.getElementById("mapFireRows");
  const phase = document.getElementById("mapFirePhase").value;
  const date = planner.date;
  const event = lastSunRS[phase];
  if (!event) {
    heading.textContent = "此日無所選日出／日落時段";
    status.textContent = "";
    table.replaceChildren();
    return;
  }
  const dayStart = Date.parse(`${date}T00:00:00+08:00`);
  const rounded = dayStart + Math.round(event.min / 60) * 3600000;
  if (!Number.isFinite(rounded)) return;
  const stamp = new Date(rounded + 8 * 3600000).toISOString().slice(0, 16);
  const eventName = phase === "rise" ? "日出" : "日落";
  const window = phase === "rise" ? [event.min - 18, event.min - 5] : [event.min + 3, event.min + 20];
  heading.textContent = `${date} ${eventName} ${event.time}｜霞光參考 ${window.map(fmtMinToHHMM).join("–")}｜方位 ${event.az.toFixed(0)}°`;
  const points = FIRE_DISTANCES.map((distance) =>
    projectDestination(planner.spot.lat, planner.spot.lon, event.az, distance),
  );
  const key = points.map((point) => point.map((value) => value.toFixed(3)).join(",")).join(";");
  if (fireRoute?.key !== key || (fireRoute.received && Date.now() - fireRoute.received >= 30 * 60000)) {
    const route = { key, samples: null, failed: false, received: 0 };
    fireRoute = route;
    const query = new URLSearchParams({
      latitude: points.map((point) => point[0].toFixed(3)).join(","),
      longitude: points.map((point) => point[1].toFixed(3)).join(","),
      hourly: "cloud_cover_low,cloud_cover_mid,cloud_cover_high",
      models: "ecmwf_ifs",
      forecast_days: "7",
      timezone: "Asia/Taipei",
    });
    safeOpenMeteoFetch(`https://api.open-meteo.com/v1/forecast?${query}`)
      .then((data) => {
        if (!Array.isArray(data) || data.length !== points.length)
          throw new Error("雲量預報回傳格式不符");
        route.samples = data.map((item) => item?.hourly);
        route.received = Date.now();
      })
      .catch(() => {
        route.failed = true;
      })
      .finally(() => {
        if (fireRoute === route) renderFireCloudPanel();
      });
  }
  const samples = FIRE_DISTANCES.map((_, index) => fireCloudSample(fireRoute.samples?.[index], stamp));
  const observed = fireRoute.samples?.some((sample) => sample?.time?.includes(stamp));
  const verdict = fireRoute.failed
    ? "Open-Meteo 雲量連線失敗，可重新讀取"
    : !fireRoute.samples
      ? "載入四個取樣點的雲量…"
      : !observed
        ? "此時段超出可用預報範圍"
        : fireCloudVerdict(samples);
  status.textContent = `${verdict}｜Open-Meteo ${stamp.slice(11)}（臺灣時間）`;
  table.replaceChildren(
    ...samples.map((sample, index) => {
      const row = document.createElement("tr");
      const label = FIRE_DISTANCES[index] ? `${FIRE_DISTANCES[index]} km` : "機位";
      for (const value of [
        label,
        ...sample.map((percent) => (percent === null ? "—" : `${percent}%`)),
      ]) {
        row.insertCell().textContent = value;
      }
      return row;
    }),
  );
  if (!fireCloudLayer) return;
  L.polyline(points, { color: "#fb923c", weight: 3, dashArray: "8,5", interactive: false }).addTo(
    fireCloudLayer,
  );
  points.slice(1).forEach((point, index) => {
    const [low, mid, high] = samples[index + 1];
    const marker = L.circleMarker(point, {
      radius: 6,
      color: "#fed7aa",
      weight: 2,
      fillColor: "#9a3412",
      fillOpacity: 1,
      bubblingMouseEvents: false,
    }).addTo(fireCloudLayer);
    const text = document.createElement("span");
    const fmt = (value) => (value === null ? "—" : `${value}%`);
    text.textContent = `${FIRE_DISTANCES[index + 1]} km｜低 ${fmt(low)}・中 ${fmt(mid)}・高 ${fmt(high)}`;
    marker.bindTooltip(text);
  });
}

function onFirePanelToggle() {
  const panel = document.getElementById("mapFirePanel");
  if (panel.open) {
    document.getElementById("mapAstroLegend").open = false;
    const phase = document.getElementById("mapFirePhase");
    if (!phase.dataset.selected) phase.value = planner.minutes < 720 ? "rise" : "set";
  }
  renderFireCloudPanel();
}

function reloadFireCloudPanel() {
  fireRoute = null;
  renderFireCloudPanel();
}
