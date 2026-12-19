// 機位風向、區域預報共用網格、動態風場及減少動態效果。
let mapWindLayer = null;
let mapWindRenderKey = "";

function clearMapWind() {
  if (!mapWindRenderKey) return;
  mapWindLayer.clearLayers();
  mapWindRenderKey = "";
}

function renderMapWind() {
  if (!mapWindLayer) return;
  const summary = document.getElementById("mapWindStatus");
  const hour = fmtMinToHHMM(Math.floor(planner.minutes / 60) * 60);
  const date = planner.date;
  const index = currentWxData?.time?.indexOf(`${date}T${hour}`) ?? -1;
  const speed = currentWxData?.wind_speed_10m?.[index];
  const from = currentWxData?.wind_direction_10m?.[index];
  if (!Number.isFinite(speed) || speed < 0 || !Number.isFinite(from) || from < 0 || from > 360) {
    summary.textContent = `風向｜${hour} 預報未取得`;
    clearMapWind();
    return;
  }
  const to = (from + 180) % 360;
  const calm = speed < 1;
  summary.textContent = calm
    ? `風向｜${hour} 近靜風 ${speed.toFixed(1)} km/h`
    : `風向｜${hour} ${getCompassDirName(from)}風 ${speed.toFixed(0)} km/h → ${getCompassDirName(to)}`;
  if (calm || visualMode !== "map" || !layerPrefs.wind) {
    clearMapWind();
    return;
  }
  const length = mapGuideDistance(to, mapGuideFraction() * 0.65);
  const key = [planner.spot.lat, planner.spot.lon, to, speed, length].join(":");
  if (key === mapWindRenderKey) return;
  clearMapWind();
  mapWindRenderKey = key;

  const tip = projectDestination(planner.spot.lat, planner.spot.lon, to, length);
  const tails = [to + 150, to - 150].map((angle) => projectDestination(...tip, angle, length * 0.18));
  const shaft = [[planner.spot.lat, planner.spot.lon], tip];
  const arrowhead = [tails[0], tip, tails[1]];
  L.polyline([shaft, arrowhead], { color: "#052e24", weight: 7, interactive: false }).addTo(
    mapWindLayer,
  );
  L.polyline(shaft, { color: "#34d3b5", weight: 2.5, opacity: 0.75, interactive: false }).addTo(
    mapWindLayer,
  );
  L.polyline(arrowhead, { color: "#5eead4", weight: 3, interactive: false }).addTo(mapWindLayer);

  const flow = L.polyline(shaft, {
    className: "map-wind-flow",
    color: "#ccfbf1",
    weight: 4.5,
    dashArray: "6 14",
    interactive: false,
  }).addTo(mapWindLayer);
  // This is a visual speed cue, rather than a map distance/time scale.
  const duration = Math.max(0.28, Math.min(2.2, 2.7 / Math.sqrt(speed)));
  flow.getElement()?.style.setProperty("--wind-flow-duration", `${duration.toFixed(2)}s`);
}

const WIND_GRID_SIZE = 4;
const WIND_COLORS = ["#ecfeff", "#67e8f9", "#fcd34d"];
const WIND_FIELD_TTL = 30 * 60000;
const regionalWindCache = [];
const reduceWindMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let regionalWindRequest = null;
let regionalWindLastRequest = 0;
let regionalWindFailure = null;
let regionalWindDebounce = null;
let regionalWindFrame = null;
let regionalWindView = null;
let regionalWindMoving = false;

function windRegionContains(outer, inner) {
  return (
    outer.south <= inner.south &&
    outer.north >= inner.north &&
    outer.west <= inner.west &&
    outer.east >= inner.east
  );
}

function windRegionFromMap() {
  const bounds = map.getBounds();
  const south = bounds.getSouth(),
    north = bounds.getNorth();
  const west = bounds.getWest(),
    east = bounds.getEast();
  if (
    south < -85 ||
    north > 85 ||
    west < -180 ||
    east > 180 ||
    north - south > 12 ||
    east - west > 16 ||
    north <= south ||
    east <= west
  )
    return null;
  return { south, north, west, east };
}

function padWindRegion(region) {
  const latPad = (region.north - region.south) * 0.18;
  const lonPad = (region.east - region.west) * 0.18;
  return {
    south: Math.max(-85, region.south - latPad),
    north: Math.min(85, region.north + latPad),
    west: Math.max(-180, region.west - lonPad),
    east: Math.min(180, region.east + lonPad),
  };
}

function windFieldHour() {
  const date = planner.date;
  const minutes = planner.minutes;
  return `${date}T${fmtMinToHHMM(Math.floor(minutes / 60) * 60)}`;
}

function windVectorsForHour(hourly, stamp) {
  return hourly.map((sample) => {
    const index = sample?.time?.indexOf(stamp) ?? -1;
    const speed = sample?.wind_speed_10m?.[index];
    const direction = sample?.wind_direction_10m?.[index];
    if (
      !Number.isFinite(speed) ||
      speed < 0 ||
      !Number.isFinite(direction) ||
      direction < 0 ||
      direction > 360
    ) {
      return null;
    }
    const radians = (direction * Math.PI) / 180;
    return { east: -speed * Math.sin(radians), south: speed * Math.cos(radians) };
  });
}

function sampleRegionalWind(region, vectors, lat, lon) {
  const last = WIND_GRID_SIZE - 1;
  const x = ((lon - region.west) / (region.east - region.west)) * last;
  const y = ((region.north - lat) / (region.north - region.south)) * last;
  if (x < 0 || y < 0 || x > last || y > last) return null;
  const col = Math.min(last - 1, Math.floor(x));
  const row = Math.min(last - 1, Math.floor(y));
  const i = row * WIND_GRID_SIZE + col;
  const nw = vectors[i],
    ne = vectors[i + 1],
    sw = vectors[i + WIND_GRID_SIZE],
    se = vectors[i + WIND_GRID_SIZE + 1];
  if (!nw || !ne || !sw || !se) return null;
  const dx = x - col,
    dy = y - row;
  const mix = (key) =>
    (nw[key] * (1 - dx) + ne[key] * dx) * (1 - dy) + (sw[key] * (1 - dx) + se[key] * dx) * dy;
  return { east: mix("east"), south: mix("south") };
}

function clearRegionalWind() {
  clearWeatherGrid();
  if (regionalWindFrame !== null) cancelAnimationFrame(regionalWindFrame);
  regionalWindFrame = null;
  if (!regionalWindView) return;
  regionalWindView.ctx.clearRect(0, 0, regionalWindView.width, regionalWindView.height);
  regionalWindView = null;
}

function showRegionalWindStatus(message, ready = false) {
  const text = document.getElementById("regionalWindStatus");
  if (text.textContent !== message) text.textContent = message;
  const rain = message.startsWith("雨雲預報");
  const clouds = message.startsWith("雲量預報");
  const visibility = message.startsWith("能見度預報");
  const tempHumidity = message.startsWith("溫濕度預報");
  document.getElementById("regionalWindScale").hidden =
    !ready || rain || clouds || visibility || tempHumidity;
  document.getElementById("regionalRainScale").hidden = !ready || !rain;
  document.getElementById("regionalCloudScale").hidden = !ready || !clouds;
  document.getElementById("regionalVisibilityScale").hidden = !ready || !visibility;
  document.getElementById("regionalTempHumidityScale").hidden = !ready || !tempHumidity;
}

function syncRegionalWind() {
  if (!map) return;
  const active =
    visualMode === "map" &&
    (mapContentMode === "weather" || (forecastCloudOverlayActive && mapContentMode === "spot")) &&
    ["wind", "rain", "clouds", "visibility", "tempHumidity"].includes(selectedWeatherLayer) &&
    !(isMobileViewport() && document.body.classList.contains("mobile-tab-data"));
  const panel = document.getElementById("regionalWindLegend");
  panel.hidden = !active;
  if (!active || regionalWindMoving) {
    clearTimeout(regionalWindDebounce);
    regionalWindDebounce = null;
    clearRegionalWind();
    return;
  }

  const region = windRegionFromMap();
  if (!region) {
    clearRegionalWind();
    showRegionalWindStatus("放大地圖以顯示區域天氣網格");
    return;
  }
  const stamp = windFieldHour();
  const now = Date.now();
  const field = regionalWindCache.find(
    (item) => now - item.received < WIND_FIELD_TTL && windRegionContains(item.region, region),
  );
  if (field) {
    renderRegionalWind(field, stamp);
    return;
  }

  clearRegionalWind();
  if (
    regionalWindFailure &&
    now - regionalWindFailure.time < 30000 &&
    windRegionContains(regionalWindFailure.region, region)
  ) {
    showRegionalWindStatus("Open-Meteo ECMWF 區域預報暫無法取得");
    return;
  }
  showRegionalWindStatus(
    selectedWeatherLayer === "clouds" ? "Open-Meteo 區域雲量載入中…" : "Open-Meteo 區域風場載入中…",
  );
  if (regionalWindRequest || regionalWindDebounce !== null) return;
  regionalWindDebounce = setTimeout(
    () => {
      regionalWindDebounce = null;
      loadRegionalWind(region);
    },
    Math.max(350, regionalWindLastRequest + 2500 - now),
  );
}

async function loadRegionalWind(viewport) {
  const region = padWindRegion(viewport);
  regionalWindRequest = region;
  regionalWindLastRequest = Date.now();
  const latitudes = [],
    longitudes = [];
  for (let row = 0; row < WIND_GRID_SIZE; row++) {
    for (let col = 0; col < WIND_GRID_SIZE; col++) {
      latitudes.push(
        (region.north - ((region.north - region.south) * row) / (WIND_GRID_SIZE - 1)).toFixed(5),
      );
      longitudes.push(
        (region.west + ((region.east - region.west) * col) / (WIND_GRID_SIZE - 1)).toFixed(5),
      );
    }
  }
  const query = new URLSearchParams({
    latitude: latitudes.join(","),
    longitude: longitudes.join(","),
    hourly:
      "wind_speed_10m,wind_direction_10m,precipitation,precipitation_probability,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,temperature_2m,relative_humidity_2m",
    models: "ecmwf_ifs",
    wind_speed_unit: "kmh",
    forecast_days: "7",
    timezone: "Asia/Taipei",
  });
  try {
    const data = await safeOpenMeteoFetch(`https://api.open-meteo.com/v1/forecast?${query}`, 10000);
    if (!Array.isArray(data) || data.length !== latitudes.length)
      throw new Error("Unexpected wind grid response");
    regionalWindCache.unshift({
      region,
      hourly: data.map((point) => point?.hourly),
      modelPoints: data.map((point) => ({
        lat: Number.isFinite(point?.latitude) ? point.latitude : null,
        lon: Number.isFinite(point?.longitude) ? point.longitude : null,
      })),
      received: Date.now(),
    });
    regionalWindCache.length = Math.min(regionalWindCache.length, 4);
  } catch {
    regionalWindFailure = { region, time: Date.now() };
  } finally {
    regionalWindRequest = null;
    syncRegionalWind();
  }
}

function regionalWindSegments(view, segments) {
  for (let pass = -1; pass < WIND_COLORS.length; pass++) {
    view.ctx.beginPath();
    for (const [x, y, endX, endY, color] of segments) {
      if (pass !== -1 && color !== pass) continue;
      view.ctx.moveTo(x, y);
      view.ctx.lineTo(endX, endY);
    }
    view.ctx.strokeStyle = pass === -1 ? "rgba(5, 20, 31, 0.72)" : WIND_COLORS[pass];
    view.ctx.lineWidth = pass === -1 ? 3.1 : 1.4;
    view.ctx.stroke();
  }
}

function windSegmentAt(view, x, y) {
  const { lat, lng } = map.containerPointToLatLng([x, y]);
  const wind = sampleRegionalWind(view.field.region, view.vectors, lat, lng);
  if (!wind) return null;
  const speed = Math.hypot(wind.east, wind.south);
  if (speed < 1) return null;
  const color = speed < 15 ? 0 : speed < 30 ? 1 : 2;
  const length = Math.min(18, 7 + speed * 0.28);
  const vx = wind.east / speed,
    vy = wind.south / speed;
  return { vx, vy, speed, color, length };
}

function animateRegionalWind(time) {
  const view = regionalWindView;
  if (!view) return;
  regionalWindFrame = requestAnimationFrame(animateRegionalWind);
  if (time - view.lastFrame < 30) return;
  const delta = view.lastFrame ? Math.min(0.07, (time - view.lastFrame) / 1000) : 0.03;
  view.lastFrame = time;
  const { ctx, width, height, particles } = view;
  ctx.globalCompositeOperation = "destination-out";
  ctx.fillStyle = "rgba(0, 0, 0, 0.18)";
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = "source-over";

  const segments = [];
  for (const p of particles) {
    if (p.age <= 0 || p.x < -18 || p.x > width + 18 || p.y < -18 || p.y > height + 18) {
      p.x = Math.random() * width;
      p.y = Math.random() * height;
      p.age = 0.7 + Math.random() * 1.5;
    }
    const wind = windSegmentAt(view, p.x, p.y);
    if (!wind) {
      p.age = 0;
      continue;
    }
    segments.push([p.x, p.y, p.x - wind.vx * wind.length, p.y - wind.vy * wind.length, wind.color]);
    const step = Math.min(115, 17 + wind.speed * 1.7) * delta;
    p.x += wind.vx * step;
    p.y += wind.vy * step;
    p.age -= delta;
  }
  regionalWindSegments(view, segments);
}

function renderRegionalWind(field, stamp) {
  const canvas = document.getElementById("regionalWindCanvas");
  const { x: width, y: height } = map.getSize();
  if (width <= 0 || height <= 0) return;
  const staticOnly = reduceWindMotion.matches;
  if (
    regionalWindView?.layer === selectedWeatherLayer &&
    regionalWindView.cloudField === selectedCloudField &&
    regionalWindView.field === field &&
    regionalWindView.stamp === stamp &&
    regionalWindView.width === width &&
    regionalWindView.height === height &&
    regionalWindView.staticOnly === staticOnly
  ) {
    syncWeatherGrid();
    return;
  }

  clearRegionalWind();
  const vectors = windVectorsForHour(field.hourly, stamp);
  const windCount = vectors.filter(Boolean).length;
  const hasWindCells = vectors.some(
    (value, i) =>
      value &&
      i % WIND_GRID_SIZE < WIND_GRID_SIZE - 1 &&
      vectors[i + 1] &&
      vectors[i + WIND_GRID_SIZE] &&
      vectors[i + WIND_GRID_SIZE + 1],
  );
  const neededFields =
    {
      rain: ["precipitation_probability", "precipitation", "cloud_cover"],
      clouds: [selectedCloudField],
      visibility: ["visibility"],
      tempHumidity: ["temperature_2m", "relative_humidity_2m"],
    }[selectedWeatherLayer] || [];
  const weatherCount = field.hourly.filter((hourly) => {
    const index = hourly?.time?.indexOf(stamp) ?? -1;
    return index >= 0 && neededFields.some((key) => Number.isFinite(hourly?.[key]?.[index]));
  }).length;
  if (selectedWeatherLayer === "wind" ? !hasWindCells : !weatherCount) {
    showRegionalWindStatus(
      selectedWeatherLayer === "wind"
        ? windCount
          ? "區域風場樣本不足"
          : "此時段無區域風場預報"
        : selectedWeatherLayer === "clouds"
          ? "此時段無區域雲量預報"
          : "此時段無區域天氣預報",
    );
    return;
  }
  const count = selectedWeatherLayer === "wind" ? windCount : weatherCount;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.lineCap = "round";
  const view = {
    layer: selectedWeatherLayer,
    cloudField: selectedCloudField,
    field,
    stamp,
    width,
    height,
    ctx,
    vectors,
    staticOnly,
    lastFrame: 0,
    particles: [],
  };
  regionalWindView = view;
  const drawn = renderWeatherGrid(field, stamp);
  if (selectedWeatherLayer === "clouds" && drawn === 0) {
    showRegionalWindStatus(
      "雲量預報｜" + stamp.replace("T", " ") + "｜ECMWF IFS・Open-Meteo：可視範圍內無有效格點",
    );
    return;
  }
  if (selectedWeatherLayer !== "wind") {
    const titles = {
      rain: "雨雲預報",
      clouds: "雲量預報",
      visibility: "能見度預報",
      tempHumidity: "溫濕度預報",
    };
    const cloudName = {
      cloud_cover: "總雲",
      cloud_cover_low: "低雲",
      cloud_cover_mid: "中雲",
      cloud_cover_high: "高雲",
    }[selectedCloudField];
    const validLabel = `${stamp.replace("T", " ")} CST`;
    const retrievedLabel = new Date(field.received).toLocaleTimeString("zh-TW", {
      timeZone: "Asia/Taipei",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    showRegionalWindStatus(
      `${titles[selectedWeatherLayer]}${selectedWeatherLayer === "clouds" ? `｜${cloudName}` : ""}｜有效 ${validLabel}｜取得 ${retrievedLabel}｜ECMWF IFS・Open-Meteo ${count}/${vectors.length} 點`,
      true,
    );
    return;
  }
  showRegionalWindStatus(
    `10 m 動態風場｜${stamp.slice(11)}｜ECMWF IFS・Open-Meteo ${count}/${vectors.length} 點`,
    true,
  );
  if (staticOnly) {
    const segments = [];
    for (let y = 42; y < height; y += 105) {
      for (let x = 42; x < width; x += 105) {
        const wind = windSegmentAt(view, x, y);
        if (!wind) continue;
        const tipX = x + wind.vx * wind.length;
        const tipY = y + wind.vy * wind.length;
        segments.push(
          [x, y, tipX, tipY, wind.color],
          [tipX, tipY, tipX - wind.vx * 5 - wind.vy * 4, tipY - wind.vy * 5 + wind.vx * 4, wind.color],
          [tipX, tipY, tipX - wind.vx * 5 + wind.vy * 4, tipY - wind.vy * 5 - wind.vx * 4, wind.color],
        );
      }
    }
    regionalWindSegments(view, segments);
    return;
  }
  const density = Math.min(170, Math.max(25, Math.round((width * height) / 6500)));
  view.particles = Array.from({ length: density }, () => ({ age: 0, x: 0, y: 0 }));
  regionalWindFrame = requestAnimationFrame(animateRegionalWind);
}

reduceWindMotion.addEventListener("change", syncRegionalWind);
