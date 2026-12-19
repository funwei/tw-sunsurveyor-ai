const { chromium } = require("playwright-core"),
  fs = require("fs"),
  assert = require("assert"),
  towns = {
    0: ["[新北瑞芳] 五分山氣象雷達站 (雲海/銀河/琉璃光)", "新北市", "瑞芳區"],
    1: ["[台北北投] 大屯山助航站觀景台 (雲海/夕陽/琉璃光)", "台北市", "北投區"],
    11: ["[南投仁愛] 合歡山武嶺與主峰 (高山銀河/雲海)", "南投縣", "仁愛鄉"],
    12: ["[嘉義阿里山] 二延平步道隙頂 (茶園雲海/夕陽)", "嘉義縣", "阿里山鄉"],
    16: ["[花蓮玉里] 玉里客城鐵橋 (花東線水田倒影)", "花蓮縣", "玉里鎮"],
    17: ["[台東東河] 都蘭海廢之手 (太平洋銀河中心)", "台東縣", "東河鄉"],
  },
  ids = [0, 1, 11, 12, 16, 17],
  codes = ["071", "063", "023", "031", "043", "039"];
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true });
  try {
    for (let run = 1; run <= 5; run++) {
      const p = await b.newPage({ timezoneId: "Asia/Taipei" }),
        errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      const day = (n) => new Date(Date.now() + 28800000 + n * 86400000).toISOString().slice(0, 10);
      const hourly = {
        time: Array.from(
          { length: 168 },
          (_, i) => day(Math.floor(i / 24)) + "T" + String(i % 24).padStart(2, "0") + ":00",
        ),
      };
      for (const k of "temperature_2m relative_humidity_2m dew_point_2m precipitation_probability cloud_cover cloud_cover_low cloud_cover_mid cloud_cover_high visibility wind_speed_10m wind_direction_10m weather_code wind_gusts_10m precipitation".split(
        " ",
      ))
        hourly[k] = Array(168).fill(10);
      const points = {
        0: { lat: 25.0805, lon: 121.7812 },
        1: { lat: 25.1764, lon: 121.5222 },
        11: { lat: 24.137, lon: 121.2758 },
        12: { lat: 23.4182, lon: 120.6698 },
        16: { lat: 23.3228, lon: 121.3155 },
        17: { lat: 22.8715, lon: 121.2278 },
      };
      const stations = ids.map((i) => ({
        StationName: towns[i][2],
        GeoInfo: {
          StationAltitude: 100,
          Coordinates: [
            { CoordinateName: "WGS84", StationLatitude: points[i].lat, StationLongitude: points[i].lon },
          ],
        },
        ObsTime: { DateTime: day(0) + "T10:00:00+08:00" },
        WeatherElement: {
          AirTemperature: 20,
          RelativeHumidity: 80,
          WindSpeed: 2,
          Now: { Precipitation: 0 },
        },
      }));
      await p.route("**/*", async (r) => {
        const u = new URL(r.request().url()),
          path = u.pathname;
        if (u.hostname === "test.invalid" && /^\/js\/[a-z/]+\.js$/.test(path))
          return r.fulfill({ path: path.slice(1), contentType: "application/javascript" });
        if (u.hostname === "test.invalid")
          return r.fulfill({ path: "index.html", contentType: "text/html" });
        if (path.endsWith("leaflet.js") || path.endsWith("leaflet.css"))
          return r.fulfill({ path: require.resolve("leaflet/dist/" + path.split("/").pop()) });
        if (path.endsWith("towns-10t.json"))
          return r.fulfill({ path: require.resolve("taiwan-atlas/towns-10t.json") });
        if (path.includes("O-A")) return r.fulfill({ json: { records: { Station: stations } } });
        if (path.includes("F-D0047")) {
          const i = ids[codes.indexOf(path.slice(-3))];
          if (i == null) return r.abort();
          const [_, county, town] = towns[i];
          const WeatherElement = Object.entries({
            平均溫度: { Temperature: "18" },
            平均相對濕度: { RelativeHumidity: 80 },
            "12小時降雨機率": { ProbabilityOfPrecipitation: "0" },
            天氣現象: { Weather: "晴" },
          }).map(([ElementName, v]) => ({
            ElementName,
            Time: Array.from({ length: 16 }, (_, j) => ({
              StartTime: day(Math.floor(j / 2) - 1) + (j % 2 ? "T18" : "T06") + ":00:00+08:00",
              EndTime: day(Math.floor((j + 1) / 2) - 1) + (j % 2 ? "T06" : "T18") + ":00:00+08:00",
              ElementValue: [v],
            })),
          }));
          return r.fulfill({
            json: {
              records: {
                Locations: [
                  { LocationsName: county, Location: [{ LocationName: town, WeatherElement }] },
                ],
              },
            },
          });
        }
        if (path.endsWith("/forecast")) {
          let a = u.searchParams
            .get("latitude")
            .split(",")
            .map((v, i) => ({
              latitude: +v,
              longitude: +u.searchParams.get("longitude").split(",")[i],
              hourly,
            }));
          return r.fulfill({ json: a.length === 1 ? a[0] : a });
        }
        return r.abort();
      });
      await p.goto("https://test.invalid/");
      await p.waitForSelector("#cwaObservationSummary", { timeout: 5000 });
      assert.deepEqual(errors, []);
      await p.evaluate(() => {
        if (!document.body.innerText.includes("尚未設定")) throw Error("missing key");
        cwaApiKey = "fixture";
        return refreshCwaObservations(true);
      });
      await p.click("[data-tab=photo]", { timeout: 2000 });
      for (const i of ids) await p.evaluate((i) => inspectCompareSpot("builtin:" + i), i);
      const result = await p.evaluate(() =>
        [...document.querySelectorAll(".spot-compare-card")].map((x) => x.innerText.slice(0, 340)),
      );

      assert.equal(result.length, 6);
      for (const [width, height] of [
        [390, 844],
        [844, 390],
        [1440, 900],
      ]) {
        await p.setViewportSize({ width, height });
        await p.evaluate(
          async ({ ids, towns, dates }) => {
            const chk = (v, msg) => {
              if (!v) throw Error(msg);
            };
            for (const date of dates)
              for (const period of ["dawn", "dusk"]) {
                document.querySelector("#compareDate").value = date;
                document.querySelector("#comparePeriod").value = period;
                renderSpotComparePanel();
                const cards = [...document.querySelectorAll(".spot-compare-card")].map(
                  (x) => x.innerText,
                );
                for (const i of ids) {
                  const c = cards.find((x) => x.includes(towns[i][0]));
                  chk(
                    c &&
                      c.includes(towns[i][1] + towns[i][2]) &&
                      c.includes("18°C") &&
                      c.includes("降雨機率 0%") &&
                      c.includes(date) &&
                      c.includes("條件分數"),
                    c,
                  );
                }
                chk(document.documentElement.scrollWidth <= innerWidth, "overflow");
              }
            await Promise.all([inspectCompareSpot("builtin:0"), inspectCompareSpot("builtin:1")]);
            chk(planner.spot.lat === TAIWAN_SPOTS[1].lat, "race");
            for (const i of ids) {
              const spot = TAIWAN_SPOTS[i];
              planner.selectSpot(spot.lat, spot.lon, spot.elev, spot.name);
              renderCwaNearestStations();
              chk(
                document.querySelector("#cwaStationsList").innerText.includes(towns[i][2]),
                "missing station " + i,
              );
            }
            const a = TAIWAN_SPOTS[1];
            planner.selectSpot(a.lat, a.lon, a.elev, a.name);
            readTab("weather");
            renderCwaNearestStations();
            chk(document.querySelector("#cwaStationsList").innerText.includes("北投區"), "station");
            readTab("map");
            if (!forecastCloudOverlayActive) toggleForecastCloudOverlay();
          },
          { ids, towns, dates: [0, 1, 2, 6].map(day) },
        );
        await p.waitForFunction(() => regionalWindCache.length > 0, null, { timeout: 5000 });
        const rays = await p.evaluate(() => [
          document.querySelectorAll('path[stroke="#facc15"],path[stroke="#f43f5e"]').length,
          forecastCloudOverlayActive,
          regionalWindCache.length,
        ]);
        assert(rays[0] >= 2 && rays[1] && rays[2], JSON.stringify(rays));
        await p.evaluate(async () => {
          const assertMap = (x, label) => {
            if (!x) throw Error(label);
          };
          map.invalidateSize({ animate: false });
          const origin = planner.spot;
          const zoom = map.getZoom();
          const center = map.getCenter();
          const prev = localStorage.getItem(STORAGE_KEY_BASEMAP);
          switchBaseMap("googleHybrid");
          for (const z of [8, 14, 20]) {
            map.setView([origin.lat, origin.lon], z, { animate: false });
            const px = map.latLngToContainerPoint(
              projectDestination(origin.lat, origin.lon, 90, mapGuideDistance(90)),
            );
            const x = map.latLngToContainerPoint([origin.lat, origin.lon]).x;
            const width = map.getSize().x;
            assertMap(
              Math.abs(px.x - x - (width - x) * mapGuideFraction()) < 3,
              "ray zoom " + z + " " + [px.x, x, width],
            );
          }
          map.setView(center, zoom, { animate: false });
          switchBaseMap(prev);
          const stamp = windFieldHour();
          const field = regionalWindCache[0];
          const testField = {
            ...field,
            modelPoints: field.modelPoints.map(() => ({ lat: center.lat, lon: center.lng })),
          };
          changeForecastCloudField("cloud_cover_low");
          renderRegionalWind(testField, stamp);
          assertMap(
            weatherGridKey && document.querySelector("#regionalWindStatus").textContent.includes("低雲"),
            "low clouds",
          );
          renderRegionalWind(testField, "2099-12-31T12:00");
          assertMap(!weatherGridKey && !regionalWindView, "stale grid");
          assertMap(
            weatherIndexForStamp({ time: ["2026-01-01T00:00"] }, "2026-01-01T01:00") === -1,
            "wrong hour",
          );
          renderRegionalWind(testField, stamp);
          const pt = map.getCenter();
          map.fire("click", { latlng: pt });
          await Promise.all([...weatherPointRequests.values()]);
          await new Promise((r) => requestAnimationFrame(r));
          assertMap(
            planner.spot === origin &&
              document.querySelector(".weather-point-card")?.innerText.includes("總雲量"),
            "popup",
          );
          await new Promise(r=>setTimeout(r,500));
          const card = document.querySelector(".weather-point-card strong");
          const bounds = card.getBoundingClientRect();
          const hit = document.elementFromPoint(bounds.left + 10, bounds.top + 7);
          assertMap(card.contains(hit), "popup heading obscured: " + JSON.stringify([innerWidth,innerHeight,bounds,hit?.className,map.getSize()]));
          const mins = planner.minutes;
          planner.selectTime(planner.date, (mins + 60) % 1440);
          updateAll(true);
          assertMap(!activeWeatherPopup, "popup time");
          assertMap(!document.getElementById("visualStage").classList.contains("inspect-point"), "toolbar restore");
          planner.selectTime(planner.date, mins);
          setMapContentMode("weather");
          renderRegionalWind(field, stamp);
          assertMap(regionalWindView?.particles.length > 0 && regionalWindFrame !== null, "wind motion");
          setWeatherLayer("clouds");
          assertMap(regionalWindFrame === null, "stop wind");
          setMapContentMode("spot");
          assertMap(!weatherGridKey && !regionalWindView, "close layers");
          readTab("photo");
        });
      }
      await p.evaluate(async () => {
        if (weatherPointKey(25.001, 121) === weatherPointKey(25.002, 121)) throw Error("point cache");
        planner.selectTime("2026-12-31", 1439);
        if (planner.clock !== "23:59" || planner.date !== "2026-12-31") throw Error("clock");
        planner.selectTime("2027-01-01", 0);
        if (planner.clock !== "00:00" || planner.date !== "2027-01-01") throw Error("midnight");
        planner.now();
        const before = planner.spot;
        const retry = retryDeadline(new Response(null, { headers: { "Retry-After": "120" } }));
        if (retry - Date.now() < 119000) throw Error("Retry-After");
        if (!Object.isFrozen(before) || TAIWAN_SPOTS.length !== 98) throw Error("spots");
        lastSaveModalCandidates = [{ lat: 24, lon: 120, title: "fixture", elev: 100 }];
        await selectSaveModalCandidate(0);
        if (planner.spot !== before || saveDraft.lat !== 24) throw Error("draft");
        const tiny = {
          WeatherElement: [
            { Time: [{ StartTime: "2026-12-18T23:00:00+08:00", EndTime: "2026-12-19T06:00:00+08:00" }] },
          ],
        };
        if (
          !getCwaPeriod(tiny, TAIWAN_SPOTS[0], "2026-12-18", 1381) ||
          getCwaPeriod(tiny, TAIWAN_SPOTS[0], "2026-12-19", 360)
        )
          throw Error("interval");
        const orig = window.fetch,
          timer = window.setTimeout;
        for (const [mode, msg] of [
          [401, "授權"],
          [500, "500"],
          ["parse", "解析"],
          ["network", "網路"],
          ["missing", "暫無資料"],
          ["timeout", "逾時"],
          [429, "限流"],
        ]) {
          cwaFailures.clear();
          window.fetch = async (url, { signal }) => {
            if (mode === "timeout")
              return new Promise((_, reject) => signal.addEventListener("abort", () => reject(Error())));
            if (mode === "network") throw TypeError();
            return new Response(mode === "parse" ? "!" : JSON.stringify({ records: { Station: [] } }), {
              status: typeof mode === "number" ? mode : 200,
            });
          };
          window.setTimeout = (fn, n) => timer(fn, n === 15000 ? 10 : n);
          let m = "";
          try {
            await fetchCwaDataset("O-A0001-001");
          } catch (e) {
            m = e.message;
          }
          if (!m.includes(msg)) throw Error(mode + " " + m);
        }
        if (!cwaRetryAt || Date.now() >= cwaRetryAt) throw Error("retry");
        window.fetch = orig;
        window.setTimeout = timer;
      });
      assert.deepEqual(errors, []);
      console.log("PASS", run);
      await p.close();
    }
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
