// 將機位及遠端光路預報送至目前畫面，忽略舊請求。
async function fetchWeatherForecast(lat, lon, forceRemote = false) {
  const revision = ++weatherRevision;
  const dateStr = planner.date;
  const mins = planner.minutes;
  const desiredAz = getDesiredRemoteProbeAz(lat, lon, dateStr, mins);
  remoteProbeAz = desiredAz;
  const [remLat, remLon] = projectDestination(lat, lon, desiredAz, 50.0);
  if (forceRemote) remoteWxData = null;

  const localKey = weatherPointKey(lat, lon);
  const remKey = weatherPointKey(remLat, remLon);

  if (!wxCache.has(localKey) && Date.now() >= openMeteoCooldownUntil && isBrowserOnline) {
    try {
      const batchUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)},${remLat.toFixed(3)}&longitude=${lon.toFixed(3)},${remLon.toFixed(3)}&hourly=temperature_2m,relative_humidity_2m,dew_point_2m,precipitation_probability,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,wind_speed_10m,wind_direction_10m,weather_code,wind_gusts_10m,precipitation&daily=weather_code&forecast_days=7&timezone=Asia%2FTaipei&models=ecmwf_ifs`;
      const batchJson = await safeOpenMeteoFetch(batchUrl, 8000);
      if (revision !== weatherRevision) return;
      if (
        Array.isArray(batchJson) &&
        batchJson.length >= 2 &&
        batchJson[0]?.hourly &&
        batchJson[1]?.hourly
      ) {
        batchJson[0].hourly._source = "Open-Meteo";
        batchJson[0].hourly._model = "ECMWF IFS";
        batchJson[0].hourly._gridLatitude = batchJson[0].latitude;
        batchJson[0].hourly._gridLongitude = batchJson[0].longitude;
        batchJson[0].hourly._daily = batchJson[0].daily;
        batchJson[1].hourly._source = "Open-Meteo";
        batchJson[1].hourly._model = "ECMWF IFS";
        batchJson[1].hourly._gridLatitude = batchJson[1].latitude;
        batchJson[1].hourly._gridLongitude = batchJson[1].longitude;
        batchJson[1].hourly._daily = batchJson[1].daily;
        wxCache.set(localKey, batchJson[0].hourly);
        wxCache.set(remKey, batchJson[1].hourly);
        savePersistentCache(STORAGE_KEY_WX_CACHE, wxCache, 25);
        currentWxData = batchJson[0].hourly;
        remoteWxData = batchJson[1].hourly;
        updateDataModeBanner();
        renderHourlyWeather();
        return;
      }
    } catch (e) {}
  }

  try {
    const localData = await fetchHourlyWithFallback(lat, lon);
    if (revision !== weatherRevision) return;
    currentWxData = localData;
    updateDataModeBanner();
    renderHourlyWeather();
    const remoteData = await fetchHourlyWithFallback(remLat, remLon);
    if (revision !== weatherRevision) return;
    remoteWxData = remoteData;
    renderHourlyWeather();
  } catch (e) {
    if (revision !== weatherRevision) return;
    lastWxErrorMsg = e.message || "連線失敗";
    updateDataModeBanner();
    renderHourlyWeather();
  }
}
