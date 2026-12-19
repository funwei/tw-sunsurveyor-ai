// 太陽、月亮、銀心方向與鏡頭視角。距離依縮放和畫面邊界計算。
function getProAstroSvg(type, moonIllum = 50, isWaxing = true) {
  if (type === "sun") {
    return `<svg width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#1e1b18" stroke="#ffffff" stroke-width="2"/><circle cx="16" cy="16" r="6" fill="#fbbf24"/><g stroke="#fbbf24" stroke-width="2" stroke-linecap="round"><line x1="16" y1="5" x2="16" y2="7.5"/><line x1="16" y1="24.5" x2="16" y2="27"/><line x1="5" y1="16" x2="7.5" y2="16"/><line x1="24.5" y1="16" x2="27" y2="16"/><line x1="8.2" y1="8.2" x2="10" y2="10"/><line x1="22" y1="22" x2="23.8" y2="23.8"/><line x1="23.8" y1="8.2" x2="22" y2="10"/><line x1="10" y1="22" x2="8.2" y2="23.8"/></g></svg>`;
  }
  if (type === "sunrise") {
    return `<svg width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#1e293b" stroke="#facc15" stroke-width="2"/><path d="M9 20 A7 7 0 0 1 23 20 Z" fill="#facc15"/><line x1="6" y1="20.5" x2="26" y2="20.5" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/><path d="M16 7 L16 11 M13.5 9.5 L16 7 L18.5 9.5" stroke="#fde047" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  if (type === "sunset") {
    return `<svg width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#1e293b" stroke="#fb7185" stroke-width="2"/><path d="M9 19 A7 7 0 0 1 23 19 Z" fill="#f43f5e"/><line x1="6" y1="19.5" x2="26" y2="19.5" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/><path d="M16 25 L16 21.5 M13.5 23 L16 25.5 L18.5 23" stroke="#fda4af" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  if (type === "moon") {
    const f = Math.max(0.05, Math.min(0.98, moonIllum / 100));
    const rx = Math.abs(8.5 * (1 - 2 * f));
    const sweep = f > 0.5 ? 1 : 0;
    const pathD = isWaxing
      ? `M 16 7.5 A 8.5 8.5 0 0 1 16 24.5 A ${rx.toFixed(2)} 8.5 0 0 ${sweep} 16 7.5 Z`
      : `M 16 7.5 A 8.5 8.5 0 0 0 16 24.5 A ${rx.toFixed(2)} 8.5 0 0 ${1 - sweep} 16 7.5 Z`;
    return `<svg width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#0f172a" stroke="#38bdf8" stroke-width="2"/><circle cx="16" cy="16" r="8.5" fill="#1e293b"/><path d="${pathD}" fill="#e0f2fe"/></svg>`;
  }
  return `<svg width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#170f2e" stroke="#c084fc" stroke-width="2"/><ellipse cx="16" cy="16" rx="10" ry="4.5" transform="rotate(-35 16 16)" fill="#a855f7" opacity="0.6"/><ellipse cx="16" cy="16" rx="6.5" ry="2.8" transform="rotate(-35 16 16)" fill="#f0abfc"/><path d="M16 7 L17.3 14.7 L25 16 L17.3 17.3 L16 25 L14.7 17.3 L7 16 L14.7 14.7 Z" fill="#ffffff"/></svg>`;
}

function updateMapOverlays(sun, moon, gc, sunRS) {
  if (!map || !overlayGroup) return;
  overlayGroup.clearLayers();
  spotsHeatGroup.clearLayers();

  observerMarker.setLatLng([planner.spot.lat, planner.spot.lon]);
  if (hasTarget) {
    if (!targetMarker) {
      targetMarker = L.circleMarker([targetLat, targetLon], {
        radius: 7,
        color: "#ffffff",
        weight: 2,
        fillColor: "#10b981",
        fillOpacity: 1,
        interactive: false,
      }).addTo(map);
    } else {
      targetMarker.setLatLng([targetLat, targetLon]);
    }
  }

  const camAz = parseInt(document.getElementById("camAzSlider").value, 10);
  const focalMm = parseFloat(document.getElementById("focalSelect").value);
  const hfovDeg = 2.0 * Math.atan(36.0 / (2.0 * focalMm)) * DEG;
  const rayFraction = mapGuideFraction();
  const baseRayKm = mapGuideDistance(camAz, rayFraction);
  const showSpotLines = mapContentMode === "spot";

  if (showSpotLines && layerPrefs.fov) {
    const fovPts = [[planner.spot.lat, planner.spot.lon]];
    for (let a = camAz - hfovDeg / 2; a <= camAz + hfovDeg / 2; a += Math.max(1, hfovDeg / 16)) {
      fovPts.push(projectDestination(planner.spot.lat, planner.spot.lon, a, baseRayKm));
    }
    fovPts.push([planner.spot.lat, planner.spot.lon]);
    L.polygon(fovPts, {
      color: "#06b6d4",
      weight: 1.5,
      fillColor: "#06b6d4",
      fillOpacity: 0.16,
      interactive: false,
    }).addTo(overlayGroup);
  }

  if (showSpotLines && hasTarget && layerPrefs.target) {
    L.polyline(
      [
        [planner.spot.lat, planner.spot.lon],
        [targetLat, targetLon],
      ],
      {
        color: "#090d16",
        weight: 7,
        opacity: 0.85,
        interactive: false,
      },
    ).addTo(overlayGroup);
    L.polyline(
      [
        [planner.spot.lat, planner.spot.lon],
        [targetLat, targetLon],
      ],
      {
        color: "#34f5ac",
        weight: 4,
        dashArray: "10,5",
        interactive: false,
      },
    ).addTo(overlayGroup);
  }

  const raysToDraw = [];
  const showCloudLightPath =
    forecastCloudOverlayActive && visualMode === "map" && mapContentMode === "spot";
  if (showSpotLines && (layerPrefs.sunrise || showCloudLightPath) && sunRS.rise)
    raysToDraw.push({
      type: "sunrise",
      az: sunRS.rise.az,
      color: "#facc15",
      label: `${sunRS.rise.time}`,
      dash: null,
    });
  if (showSpotLines && (layerPrefs.sunset || showCloudLightPath) && sunRS.set)
    raysToDraw.push({
      type: "sunset",
      az: sunRS.set.az,
      color: "#f43f5e",
      label: `${sunRS.set.time}`,
      dash: null,
    });
  if (showSpotLines && (layerPrefs.sun || showCloudLightPath))
    raysToDraw.push({
      type: "sun",
      az: sun.az,
      color: "#fbbf24",
      label: `${sun.az.toFixed(0)}°/${sun.alt.toFixed(0)}°`,
      dash: null,
    });
  if (showSpotLines && layerPrefs.moon)
    raysToDraw.push({
      type: "moon",
      az: moon.az,
      color: "#38bdf8",
      label: `${moon.az.toFixed(0)}°/${moon.alt.toFixed(0)}°`,
      dash: null,
    });
  if (showSpotLines && layerPrefs.milkyway)
    raysToDraw.push({
      type: "milkyway",
      az: gc.az,
      color: "#c084fc",
      label: `${gc.az.toFixed(0)}°/${gc.alt.toFixed(0)}°`,
      dash: "6,6",
    });

  raysToDraw.forEach((ray, i) => {
    let crowdedTier = 0;
    for (let j = 0; j < i; j++) {
      const diff = Math.abs(((ray.az - raysToDraw[j].az + 540) % 360) - 180);
      if (diff < 13) crowdedTier++;
    }
    const distKm = mapGuideDistance(ray.az, Math.min(0.94, rayFraction + crowdedTier * 0.04));
    const endPt = projectDestination(planner.spot.lat, planner.spot.lon, ray.az, distKm);

    L.polyline([[planner.spot.lat, planner.spot.lon], endPt], {
      color: "#090d16",
      weight: 5,
      opacity: 0.9,
      interactive: false,
    }).addTo(overlayGroup);
    L.polyline([[planner.spot.lat, planner.spot.lon], endPt], {
      color: ray.color,
      weight: 2.5,
      opacity: 1,
      dashArray: ray.dash,
      interactive: false,
    }).addTo(overlayGroup);

    const svgHtml = getProAstroSvg(ray.type, moon.illum, moon.isWaxing);
    L.marker(endPt, {
      icon: L.divIcon({
        className: "",
        html: `<div class="astro-pin" style="--accent:${ray.color};">${svgHtml}<span class="astro-tag" style="color:${ray.color};">${ray.label}</span></div>`,
        iconSize: [0, 0],
      }),
      interactive: false,
    }).addTo(overlayGroup);
  });

  if (layerPrefs.spots && spotRadarScores.length > 0) {
    spotRadarScores.forEach((s) => {
      if (Math.abs(s.lat - planner.spot.lat) < 0.002 && Math.abs(s.lon - planner.spot.lon) < 0.002)
        return;
      const sc =
        radarFilterMode === "fire"
          ? s.fireScore
          : radarFilterMode === "sea"
            ? s.seaScore
            : radarFilterMode === "astro"
              ? s.astroScore
              : s.score;
      const ringColor = sc >= 75 ? "#34d399" : sc >= 45 ? "#fbbf24" : "#64748b";
      const m = L.circleMarker([s.lat, s.lon], {
        radius: sc >= 75 ? 9 : 6,
        color: "#090d16",
        weight: 2,
        fillColor: ringColor,
        fillOpacity: 0.9,
      }).addTo(spotsHeatGroup);
      m.bindTooltip(`${s.name.replace(/^\[.*?\]\s*/, "")} (${sc === null ? "未評分" : `${sc}分`})`, {
        direction: "top",
      });
      m.on("click", () => jumpToRadarSpot(s.refVal));
    });
  }

  renderCctvMarkers();
}

function ensureDailyAstroCache(dateStr) {
  const useRefraction = document.getElementById("chkRefraction")?.checked ?? true;
  targetGeoMetrics = hasTarget
    ? computeGeodesicMetrics(
        planner.spot.lat,
        planner.spot.lon,
        planner.spot.elev,
        targetLat,
        targetLon,
        targetElev,
      )
    : null;
  const effectiveTargetAlt = !hasTargetBearing()
    ? null
    : useRefraction
      ? targetGeoMetrics.refractedDeg
      : targetGeoMetrics.angleDeg;
  const key = `${planner.spot.lat}_${planner.spot.lon}_${planner.spot.elev}_${targetLat}_${targetLon}_${targetElev}_${dateStr}_${useRefraction}`;
  if (dailyAstroCache.key === key) return { ...dailyAstroCache, effectiveTargetAlt };

  dailyAstroCache = {
    key,
    sunRS: findDailyCrossing(planner.spot.lat, planner.spot.lon, dateStr, getSunPosition, -0.833),
    moonRS: findDailyCrossing(planner.spot.lat, planner.spot.lon, dateStr, getMoonPosition, 0.125),
    sunCross: Number.isFinite(effectiveTargetAlt)
      ? findDailyCrossing(
          planner.spot.lat,
          planner.spot.lon,
          dateStr,
          getSunPosition,
          effectiveTargetAlt,
        )
      : null,
    moonCross: Number.isFinite(effectiveTargetAlt)
      ? findDailyCrossing(
          planner.spot.lat,
          planner.spot.lon,
          dateStr,
          getMoonPosition,
          effectiveTargetAlt,
        )
      : null,
    effSunMap: new Map(),
  };
  return { ...dailyAstroCache, effectiveTargetAlt };
}

function hasTargetBearing() {
  return hasTarget && (targetGeoMetrics?.distKm ?? 0) >= 0.001;
}

function updateTargetMetrics(sun, astroData) {
  reportAim(sun, astroData.effectiveTargetAlt);
  document.getElementById("clearTargetBtn").disabled = !hasTarget;
  document.getElementById("lockTargetBtn").disabled = !hasTargetBearing();
  if (!hasTarget) {
    document.getElementById("targetCoordLabel").textContent =
      "🎯 尚未設定目標。切換「設目標」後點地圖。";
    for (const id of [
      "targetAzDist",
      "targetElevAngle",
      "targetSunDelta",
      "targetAlignTimesText",
      "heroTargetAlign",
    ]) {
      document.getElementById(id).textContent = "—";
    }
    return;
  }
  const effAlt = astroData.effectiveTargetAlt;
  const canAim = hasTargetBearing();
  document.getElementById("targetCoordLabel").textContent =
    `🎯 目標：${targetLat.toFixed(4)}°N, ${targetLon.toFixed(4)}°E（${formatSpotElevation(targetElev)}）`;
  document.getElementById("targetAzDist").textContent = canAim
    ? `${targetGeoMetrics.az.toFixed(1)}° / ${targetGeoMetrics.distKm.toFixed(2)} km`
    : "目標與機位重合";
  if (!Number.isFinite(effAlt)) {
    document.getElementById("targetElevAngle").textContent = canAim ? "海拔未取得" : "—";
    for (const id of ["targetSunDelta", "targetAlignTimesText", "heroTargetAlign"]) {
      document.getElementById(id).textContent = "—";
    }
    return;
  }
  document.getElementById("targetElevAngle").textContent =
    `${targetGeoMetrics.elevDiff >= 0 ? "+" : ""}${targetGeoMetrics.elevDiff}m / ${effAlt >= 0 ? "+" : ""}${effAlt.toFixed(2)}°`;

  const dAz = ((sun.az - targetGeoMetrics.az + 540) % 360) - 180;
  const dAlt = sun.alt - effAlt;
  document.getElementById("targetSunDelta").textContent =
    `ΔAz ${dAz >= 0 ? "+" : ""}${dAz.toFixed(1)}° / ΔAlt ${dAlt >= 0 ? "+" : ""}${dAlt.toFixed(1)}°`;

  const fmtCross = (ev, label) =>
    ev
      ? `${label} ${ev.time} (差${Math.abs(((ev.az - targetGeoMetrics.az + 540) % 360) - 180).toFixed(1)}°)`
      : null;
  const parts = [
    fmtCross(astroData.sunCross.rise, "🌅升"),
    fmtCross(astroData.sunCross.set, "🌇落"),
    fmtCross(astroData.moonCross.rise, "🌕升"),
    fmtCross(astroData.moonCross.set, "🌑落"),
  ].filter(Boolean);
  document.getElementById("targetAlignTimesText").textContent =
    parts.length > 0 ? parts.join(" ｜ ") : "當日無重疊";
  document.getElementById("heroTargetAlign").textContent = parts.length > 0 ? parts[0] : "當日無重疊";
}

function getDailyTracksCached(dateStr) {
  const key = `${planner.spot.lat.toFixed(3)}_${planner.spot.lon.toFixed(3)}_${dateStr}`;
  if (key === cachedTrackKey && cachedSunTrack.length > 0)
    return { sunTrack: cachedSunTrack, gcTrack: cachedGcTrack };
  const sunTrack = [],
    gcTrack = [];
  const baseMs = Date.parse(`${dateStr}T00:00:00+08:00`);
  for (let m = 0; m <= 1440; m += 20) {
    const dt = new Date(baseMs + m * 60000);
    sunTrack.push(getSunPosition(planner.spot.lat, planner.spot.lon, dt));
    gcTrack.push(getGalacticCenterPosition(planner.spot.lat, planner.spot.lon, dt));
  }
  cachedTrackKey = key;
  cachedSunTrack = sunTrack;
  cachedGcTrack = gcTrack;
  return { sunTrack, gcTrack };
}

let fireCloudLayer = null;

function mapGuideFraction() {
  const zoom = map?.getZoom() ?? 11;
  // Keep rays short at close range and extend them on regional views.
  return Math.max(0.18, Math.min(0.8, 0.2 + (12 - zoom) * 0.1));
}

function mapGuideDistance(azimuth = 90, visibleFraction = mapGuideFraction()) {
  if (!map) return 28;
  const size = map.getSize();
  const origin = map.latLngToContainerPoint([planner.spot.lat, planner.spot.lon]);
  if (size.x <= 0 || size.y <= 0) return 28;
  const originInside = origin.x >= 0 && origin.x <= size.x && origin.y >= 0 && origin.y <= size.y;

  // Use the map projection itself to measure the bearing, then solve for a
  // geographic distance that ends at the desired fraction of the visible map.
  const probe = map.latLngToContainerPoint(
    projectDestination(
      planner.spot.lat,
      planner.spot.lon,
      azimuth,
      Math.max(1, 5000 / 2 ** map.getZoom()),
    ),
  );
  const dx = probe.x - origin.x,
    dy = probe.y - origin.y;
  const pixelsPerKm = Math.hypot(dx, dy);
  if (!Number.isFinite(pixelsPerKm) || pixelsPerKm < 0.0001) return 28;
  const ux = dx / pixelsPerKm,
    uy = dy / pixelsPerKm;
  const edgeDistances = [];
  if (ux > 0.0001) edgeDistances.push((size.x - origin.x) / ux);
  else if (ux < -0.0001) edgeDistances.push((0 - origin.x) / ux);
  if (uy > 0.0001) edgeDistances.push((size.y - origin.y) / uy);
  else if (uy < -0.0001) edgeDistances.push((0 - origin.y) / uy);
  const edgePixels = Math.min(...edgeDistances.filter((value) => Number.isFinite(value) && value > 0));
  if (!Number.isFinite(edgePixels)) {
    if (originInside) return 0.1;
    const bounds = map.getBounds();
    const viewportKm = map.distance(bounds.getSouthWest(), bounds.getNorthEast()) / 1000;
    return Math.max(1, Math.min(500, viewportKm * visibleFraction * 0.5));
  }
  const wantedPixels = edgePixels * Math.max(0.1, Math.min(0.94, visibleFraction));
  const screenDistance = (km) => {
    const point = map.latLngToContainerPoint(
      projectDestination(planner.spot.lat, planner.spot.lon, azimuth, km),
    );
    return Math.hypot(point.x - origin.x, point.y - origin.y);
  };
  let low = 0,
    high = 1;
  while (high < 2500 && screenDistance(high) < wantedPixels) high = Math.min(2500, high * 2);
  if (screenDistance(high) < wantedPixels) return high;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2;
    if (screenDistance(mid) < wantedPixels) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

function updateAstroLegend(sun, moon, gc) {
  for (const [id, layer, body] of [
    ["legendSun", "sun", sun],
    ["legendMoon", "moon", moon],
    ["legendGc", "milkyway", gc],
  ]) {
    document.getElementById(id).textContent =
      `方位 ${body.az.toFixed(0)}°　仰角 ${body.alt.toFixed(0)}°`;
    const state = document.getElementById(`${id}State`);
    const button = state.closest("button");
    const inMap = visualMode === "map";
    const visible = !inMap || (mapContentMode === "spot" && Boolean(layerPrefs[layer]));
    button.disabled = !inMap;
    button.setAttribute("aria-pressed", String(visible));
    state.textContent = [body.alt < 0 ? "地平線下" : "", visible ? "" : "線已隱藏"]
      .filter(Boolean)
      .join("・");
  }
}
