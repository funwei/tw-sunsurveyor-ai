// 主畫面與地圖讀取同一個台灣時間。比較清單的日期是獨立的篩選條件。
const planner = (() => {
  const date = document.getElementById("datePicker");
  const minute = document.getElementById("minuteSlider");
  let spot;
  function selectSpot(lat, lon, elev, label) {
    spot = Object.freeze({
      lat,
      lon,
      elev: Number.isFinite(elev) ? elev : null,
      label: label || spot?.label || "",
    });
  }
  function selectTime(day, minutes = minute.valueAsNumber) {
    if (!day || !Number.isFinite(minutes)) return;
    date.value = day;
    minute.valueAsNumber = Math.max(0, Math.min(1439, Math.round(minutes)));
  }
  function now() {
    const local = new Date(Date.now() + 8 * 3600000);
    selectTime(local.toISOString().slice(0, 10), local.getUTCHours() * 60 + local.getUTCMinutes());
  }
  const initial = TAIWAN_SPOTS[0];
  selectSpot(initial.lat, initial.lon, initial.elev, initial.name);
  return Object.freeze({
    get spot() {
      return spot;
    },
    get date() {
      return date.value;
    },
    get minutes() {
      return minute.valueAsNumber;
    },
    get clock() {
      return fmtMinToHHMM(minute.valueAsNumber);
    },
    selectSpot,
    selectTime,
    now,
  });
})();

function compareSpotKey(spot) {
  return spot.lat + "_" + spot.lon;
}

function nudgeMinutes(delta) {
  planner.selectTime(planner.date, planner.minutes + delta);

  scheduleRender();
}

function setLocation(lat, lon, elev, az, labelName, panMap, skipForecast = false) {
  if (!skipForecast && compareTask) {
    compareTask.controller.abort();
    spotCompareMessages.delete(compareTask.ref);
    compareTask = null;
    ++spotCompareRequestSerial;
  }
  if (lat !== planner.spot.lat || lon !== planner.spot.lon) {
    currentWxData = null;
    remoteWxData = null;
    ++weatherRevision;
  }
  planner.selectSpot(lat, lon, elev, labelName);

  ++mapPickRevision;

  if (az !== null && az !== undefined) document.getElementById("camAzSlider").value = Math.round(az);

  document.getElementById("spotTitleLabel").textContent = `📍 ${planner.spot.label}`;
  document.getElementById("coordDisplay").textContent =
    `${planner.spot.lat.toFixed(4)}°N, ${planner.spot.lon.toFixed(4)}°E ｜ ${formatSpotElevation(planner.spot.elev)}`;

  if (map && panMap) map.setView([planner.spot.lat, planner.spot.lon], Math.max(map.getZoom(), 12));

  dailyAstroCache.key = "";
  cachedTimelineDate = "";
  cachedTrackKey = "";
  updateDataModeBanner();
  updateAll(true);
  computeTerrainHorizon(
    planner.spot.lat,
    planner.spot.lon,
    planner.spot.elev,
    parseInt(document.getElementById("camAzSlider").value, 10),
  );
  if (!skipForecast) {
    fetchWeatherForecast(planner.spot.lat, planner.spot.lon, true);
    refreshCwaObservations(false);
  } else {
    refreshCwaObservations(false);
    currentWxData = null;
    remoteWxData = null;
    renderCwaNearestStations();
  }
}

function setNowTime() {
  planner.now();

  dailyAstroCache.key = "";
  cachedTimelineDate = "";
  updateAll(true);
}

function onDateChanged() {
  if (forecastCloudOverlayActive) map?.closePopup();
  dailyAstroCache.key = "";
  cachedTimelineDate = "";
  cachedTrackKey = "";
  updateAll(true);
  fetchWeatherForecast(planner.spot.lat, planner.spot.lon, true);
  runSpotFinderRadar(false);
}

function chooseDay(s) {
  if (!s) return;
  planner.selectTime(s);
  onDateChanged();
  document.querySelector(".control-panel").scrollTop = 0;
}
function chooseHour(v) {
  if (!v) return;
  const [h, m] = v.split(":").map(Number);
  planner.selectTime(planner.date, h * 60 + m);
  updateAll(true);
}
