// 鄰站實測、鄉鎮預報卡片及授權設定。
function resetCwaState() {
  stationEpoch++;
  townViewTask?.controller.abort();
  townViewTask = null;
  spotWeekErrors.clear();
  for (const job of cwaPending.values()) job.controller.abort();
  cwaPending.clear();
  cwaFailures.clear();
  weeks.clear();
  cwaStationsCache = null;
  cwaLastFetchTime = 0;
  stationWarning = "";
  document.getElementById("cwaStationsList").textContent = "";
  document.getElementById("cwaStatusLabel").textContent = cwaApiKey ? "正在連線" : "尚未設定 CWA 授權碼";
  renderSpotComparePanel();
}

function renderCwaPeriodSummary(spot, date, period) {
  if (!cwaApiKey) return "CWA 鄉鎮預報｜尚未設定授權碼";
  const d = districts.get(compareSpotKey(spot)),
    entry = weeks.get(d?.id);
  const loc = entry?.list.find((l) => l.county === d.county && l.locationName === d.town);
  const title = "CWA 鄉鎮預報｜" + (d ? escapeHtmlStr(d.county + d.town) + " · " + d.id : "");
  const error = spotWeekErrors.get(compareSpotKey(spot));
  if (!loc) return title + " · " + escapeHtmlStr(error || "暫無資料");
  const prefix = title + " · 取得 " + twStamp(entry.received) + "（台灣時間）";
  if (Date.now() >= entry.expires)
    return prefix + " · 快取過期，請重新查詢 " + escapeHtmlStr(error || "");
  const slot = getCwaPeriod(loc, spot, date, period);
  if (!slot) return prefix + " · 所選時間暫無資料";
  const val = (...args) => cwaValue(loc, args[0], slot, ...args.slice(1));
  const format = (x) => twStamp(parseCwaTaiwanTime(x));
  const hours =
    (parseCwaTaiwanTime(slot.EndTime || slot.endTime) -
      parseCwaTaiwanTime(slot.StartTime || slot.startTime)) /
    3600000;
  return (
    prefix +
    "<br>" +
    hours +
    " 小時 · " +
    format(slot.StartTime || slot.startTime) +
    " 至 " +
    format(slot.EndTime || slot.endTime) +
    "<br>" +
    val(["天氣現象"], "Weather") +
    " · 平均溫度 " +
    val(["平均溫度", "溫度"], "Temperature", "°C") +
    " · 平均濕度 " +
    val(["平均相對濕度", "相對濕度"], "RelativeHumidity", "%", 0, 100) +
    (hours === 12
      ? " · 12 小時降雨機率 " +
        val(["12小時降雨機率", "降雨機率"], "ProbabilityOfPrecipitation", "%", 0, 100)
      : " · 12 小時降雨機率暫無資料") +
    " · 風向 " +
    val(["風向"], "WindDirection") +
    " · 風速 " +
    val(["風速", "最大風速"], "WindSpeed", " m/s", 0, 150) +
    "<br>鄉鎮代表預報，山區與行政界線附近可能有落差。"
  );
}
const spotWeekErrors = new Map();

let townViewTask;
function updateTownNow(date, clock) {
  const node = document.getElementById("townWeekNow");
  if (!node) return;
  if (!cwaApiKey) {
    node.textContent = "";
    return;
  }
  const spot = { lat: planner.spot.lat, lon: planner.spot.lon },
    key = compareSpotKey(spot);
  if (townViewTask?.key !== key) {
    townViewTask?.controller.abort();
    townViewTask = { key, controller: new AbortController() };
  }
  const { signal } = townViewTask.controller;
  const [h, m] = clock.split(":").map(Number);
  node.style.display = "block";
  node.style.marginBlock = "10px";
  node.textContent = "CWA 鄉鎮預報載入中…";
  loadCwaWeekForecast(spot, signal)
    .then(() => {
      if (!signal.aborted && node.isConnected) {
        node.innerHTML = renderCwaPeriodSummary(spot, date, h * 60 + m);
        renderSpotComparePanel();
      }
    })
    .catch((err) => {
      if (!signal.aborted && node.isConnected)
        node.textContent = "CWA 鄉鎮預報 · 暫無資料（" + err.message + "）";
    });
}

function saveCwaKey() {
  const val = normalizeCwaKey(document.getElementById("cwaKeyInput").value);
  if (!val) {
    showToast("⚠️ 請輸入有效的 CWA 授權碼");
    return;
  }
  document.getElementById("cwaKeyInput").value = val;
  cwaApiKey = val;
  resetCwaState();
  try {
    localStorage.setItem(STORAGE_KEY_CWA_API, cwaApiKey);
  } catch (e) {}
  closeModal("settingsModal");
  showToast("🔑 已儲存 CWA 授權碼，正在同步全台測站...");
  refreshCwaObservations(true);
  updateTownNow(planner.date, planner.clock);
}

function clearCwaKey() {
  cwaApiKey = "";
  resetCwaState();
  try {
    localStorage.removeItem(STORAGE_KEY_CWA_API);
  } catch (e) {}
  document.getElementById("cwaKeyInput").value = "";
  renderCwaNearestStations();
  updateCwaObservationSummary();
  if (document.getElementById("townWeekNow")) document.getElementById("townWeekNow").textContent = "";
  showToast("🗑️ 已清除本機 CWA 授權碼");
}

async function refreshCwaObservations(force = false) {
  const statusEl = document.getElementById("cwaStatusLabel");
  if (!cwaApiKey) {
    statusEl.innerHTML = `尚未設定 CWA 授權碼（<a href="javascript:void(0)" onclick="openSettingsModal()" style="color:#38bdf8;text-decoration:underline;">點此設定授權碼</a>）`;
    document.getElementById("cwaStationsList").innerHTML = "";
    updateCwaObservationSummary();
    return;
  }
  const now = Date.now();
  if (!force && cwaStationsCache && now - cwaLastFetchTime < 300000) {
    renderCwaNearestStations();
    return;
  }
  const epoch = stationEpoch;
  statusEl.textContent = "正在更新 CWA 鄰站實測";
  const results = await loadStationReports();
  if (epoch !== stationEpoch) return;
  const combined = results.flatMap((r) => r.value || []);
  stationWarning = results
    .filter((r) => r.status === "rejected")
    .map((r) => r.reason.message)
    .join("、");
  if (combined.length) {
    cwaStationsCache = combined;
    cwaLastFetchTime = Date.now();
    renderCwaNearestStations();
  } else {
    cwaStationsCache = null;
    statusEl.textContent = "CWA 連線失敗 · " + stationWarning;
    document.getElementById("cwaStationsList").textContent = "";
    updateCwaObservationSummary();
  }
}

function updateCwaObservationSummary() {
  const el = document.getElementById("cwaObservationSummary");
  if (!el) return;
  if (!cwaApiKey) {
    el.textContent = "📡 CWA 鄰站實測：尚未設定免費授權碼（右上「設定」可輸入）";
    return;
  }
  if (!Array.isArray(cwaStationsCache)) {
    const cwaStatus = document.getElementById("cwaStatusLabel")?.textContent || "";
    if (cwaStatus.includes("CWA 連線失敗")) {
      el.textContent = `📡 鄰站實測暫不可用：${cwaStatus}`;
      return;
    }
    el.textContent = "📡 CWA 鄰站實測：載入中或尚無資料";
    return;
  }
  const candidates = [];
  for (const station of cwaStationsCache) {
    const coords = station.GeoInfo?.Coordinates;
    if (!Array.isArray(coords)) continue;
    const wgs = coords.find((c) => c.CoordinateName === "WGS84") || coords[coords.length - 1];
    const lat = Number.parseFloat(wgs?.StationLatitude);
    const lon = Number.parseFloat(wgs?.StationLongitude);
    if (!isValidNum(lat, -90, 90) || !isValidNum(lon, -180, 180)) continue;
    const elevValue = Number.parseFloat(station.GeoInfo?.StationAltitude);
    const elev = isValidNum(elevValue, -100, 5000) ? elevValue : null;
    const distanceKm = computeGeodesicMetrics(
      planner.spot.lat,
      planner.spot.lon,
      planner.spot.elev,
      lat,
      lon,
      elev,
    ).distKm;
    candidates.push({ station, distanceKm, elev });
  }
  candidates.sort((a, b) => a.distanceKm - b.distanceKm);
  const nearest = candidates[0];
  if (!nearest) {
    el.textContent = "📡 CWA 鄰站實測：目前沒有可用的鄰近站資料";
    return;
  }
  const station = nearest.station;
  const wx = station.WeatherElement || {};
  const asNumber = (value, min, max) => {
    const n = typeof value === "number" ? value : Number.parseFloat(value);
    return isValidNum(n, min, max) ? n : null;
  };
  const temp = asNumber(wx.AirTemperature, -50, 60);
  const humidity = asNumber(wx.RelativeHumidity, 0, 100);
  const wind = asNumber(wx.WindSpeed, 0, 200);
  const rawRain = wx.Now?.Precipitation ?? wx.Precipitation;
  const rainNumber = asNumber(rawRain, 0, 2000);
  const rainText =
    String(rawRain ?? "")
      .trim()
      .toUpperCase() === "T"
      ? "微量"
      : Number.parseFloat(rawRain) === -98
        ? "連續 6 小時無降水"
        : rainNumber === null
          ? "—（缺值）"
          : `${rainNumber.toFixed(1)} mm`;
  const time = station.ObsTime?.DateTime || station.ObsTime?.dateTime || "";
  const timeText = time ? time.replace("T", " ").slice(0, 16) : "時間缺值";
  const name =
    typeof station.StationName === "string"
      ? station.StationName
      : station.StationName?.Name || "最近測站";
  const tempText = temp === null ? "—" : `${temp.toFixed(1)}°C`;
  const humidityText = humidity === null ? "—" : `${humidity.toFixed(0)}%`;
  const windText = wind === null ? "—" : `${(wind * 3.6).toFixed(1)} km/h`;
  el.textContent = `📡 CWA 鄰站實測｜海拔 ${nearest.elev ?? "暫無資料"} m · ${Date.now() - cwaLastFetchTime >= 300000 ? "快取過期 · " : ""}${name}（距 ${nearest.distanceKm.toFixed(1)} km）｜觀測 ${timeText}｜取得 ${new Date(cwaLastFetchTime).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false })}｜${tempText}／濕度 ${humidityText}／風 ${windText}／觀測日累積雨量 ${rainText}`;
}

function renderCwaNearestStations() {
  const statusEl = document.getElementById("cwaStatusLabel");
  const listEl = document.getElementById("cwaStationsList");
  updateCwaObservationSummary();
  if (!cwaApiKey || !cwaStationsCache) return;

  const scored = [];
  for (const st of cwaStationsCache) {
    const coords = st.GeoInfo?.Coordinates;
    if (!Array.isArray(coords) || coords.length === 0) continue;
    const wgs = coords.find((c) => c.CoordinateName === "WGS84") || coords[coords.length - 1];
    const sLat = parseFloat(wgs.StationLatitude);
    const sLon = parseFloat(wgs.StationLongitude);
    const sElevRaw = parseFloat(st.GeoInfo.StationAltitude);
    const sElev = isValidNum(sElevRaw, -100, 5000) ? sElevRaw : null;
    if (!isValidNum(sLat, -90, 90) || !isValidNum(sLon, -180, 180)) continue;
    const geo = computeGeodesicMetrics(
      planner.spot.lat,
      planner.spot.lon,
      planner.spot.elev,
      sLat,
      sLon,
      sElev,
    );
    scored.push({
      st,
      distKm: geo.distKm,
      elev: sElev ?? "暫無資料",
      score:
        geo.distKm +
        (planner.spot.elev === null || sElev === null ? 0 : Math.abs(sElev - planner.spot.elev) / 250.0),
    });
  }
  scored.sort((a, b) => a.score - b.score);
  const top2 = scored.slice(0, 2);

  statusEl.innerHTML = `<span style="color:#34d399;">✅ 已連線 CWA 即時觀測（${planner.spot.elev === null ? "依距離" : "距離＋海拔加權"}）</span>`;
  if (stationWarning) statusEl.textContent += " · 部分測站暫缺 " + stationWarning;
  listEl.innerHTML = top2
    .map((item) => {
      const st = item.st;
      const obsTime = st.ObsTime?.DateTime ? st.ObsTime.DateTime.slice(11, 16) : "--:--";
      const wx = st.WeatherElement || {};
      const tempVal = parseFloat(wx.AirTemperature);
      const rhVal = parseFloat(wx.RelativeHumidity);
      const windSpdVal = parseFloat(wx.WindSpeed);
      const temp = isValidNum(tempVal, -50, 60) ? `${tempVal}°C` : "--";
      const rh = isValidNum(rhVal, 0, 100) ? `${rhVal}%` : "--";
      const windSpd = isValidNum(windSpdVal, 0, 200) ? `${(windSpdVal * 3.6).toFixed(1)} km/h` : "--";
      return `
      <div class="cwa-station-row">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px;">
          <strong style="color:#60a5fa;">📍 ${escapeHtmlStr(st.StationName)}站 (${item.elev}m)</strong>
          <span style="color:#94a3b8;font-size:12px;">距 ${item.distKm.toFixed(1)}km ｜ ${obsTime}</span>
        </div>
        <div>氣溫 <strong>${temp}</strong> ｜ 濕度 <strong>${rh}</strong> ｜ 風速 ${windSpd}</div>
      </div>
    `;
    })
    .join("");
}
