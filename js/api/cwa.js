// 氣象署測站、行政區定位、週預報及時段解析。
let cwaStationsCache = null;
let cwaLastFetchTime = 0;

// CWA 週預報按縣市取得，依行政界線定位，不以最近的鄉鎮公所代替。
const countyNames =
  "宜蘭縣 桃園市 新竹縣 苗栗縣 彰化縣 南投縣 雲林縣 嘉義縣 屏東縣 台東縣 花蓮縣 澎湖縣 基隆市 新竹市 嘉義市 台北市 高雄市 新北市 台中市 台南市 連江縣 金門縣".split(
    " ",
  );
const twName = (v) =>
  String(v || "")
    .trim()
    .replaceAll("臺", "台");
const twStamp = (ms) => new Date(ms).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false });
const weeks = new Map(),
  districts = new Map(),
  cwaPending = new Map(),
  cwaFailures = new Map();
let boundaryTask,
  cwaRetryAt = 0,
  stationEpoch = 0,
  stationWarning = "";

function decodeTowns(data) {
  const { scale, translate } = data.transform;
  const arcs = data.arcs.map((points) => {
    let x = 0,
      y = 0;
    return points.map(([dx, dy]) => [
      (x += dx) * scale[0] + translate[0],
      (y += dy) * scale[1] + translate[1],
    ]);
  });
  return data.objects.towns.geometries.map((g) => {
    const polys = (g.type === "Polygon" ? [g.arcs] : g.arcs).map((poly) =>
      poly.map((ring) => ring.flatMap((i) => (i < 0 ? arcs[~i].slice().reverse() : arcs[i]))),
    );
    return { county: twName(g.properties.COUNTYNAME), town: twName(g.properties.TOWNNAME), polys };
  });
}
function insideRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i],
      [c, d] = ring[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) inside = !inside;
  }
  return inside;
}
async function resolveTown(spot) {
  const key = compareSpotKey(spot);
  if (districts.has(key)) return districts.get(key);
  if (!boundaryTask)
    boundaryTask = fetch("https://cdn.jsdelivr.net/npm/taiwan-atlas@2021.9.20/towns-10t.json", {
      signal: AbortSignal.timeout(12000),
      referrerPolicy: "no-referrer",
    })
      .then((r) => r.json())
      .then(decodeTowns)
      .catch(() => {
        boundaryTask = null;
        throw Error("行政界線下載失敗");
      });
  const towns = await boundaryTask;
  const matches = towns.filter((t) =>
    t.polys.some((p) => p.reduce((v, r) => v !== insideRing(r, spot.lon, spot.lat), false)),
  );
  const d = matches[0],
    idx = countyNames.indexOf(d?.county);
  if (matches.length !== 1 || idx < 0) throw Error("座標無法確認鄉鎮");
  const result = {
    county: d.county,
    town: d.town,
    id: "F-D0047-" + String(idx * 4 + 3).padStart(3, "0"),
  };
  districts.set(key, result);
  return result;
}

function getCwaElement(location, keys) {
  return (location.WeatherElement || location.weatherElement || []).find((e) =>
    keys.includes(e.ElementName || e.elementName),
  );
}

function nextCwaIssue(ms) {
  const cycle = 21600000,
    offset = 19800000;
  return (Math.floor((ms - offset) / cycle) + 1) * cycle + offset;
}
async function loadCwaWeekForecast(spot, signal) {
  const epoch = stationEpoch;
  const district = await resolveTown(spot);
  if (signal.aborted || epoch !== stationEpoch) return;
  const { id, county, town } = district;
  for (const [other, job] of cwaPending)
    if (other.startsWith("F-") && other !== id) job.controller.abort();
  let entry = weeks.get(id);
  if (!entry || Date.now() >= entry.expires) {
    const list = await fetchCwaDataset(id);
    if (signal.aborted || epoch !== stationEpoch) return;
    const received = Date.now();
    entry = { list, received, expires: nextCwaIssue(received) };
    weeks.set(id, entry);
  }
  if (!entry.list.some((l) => l.county === county && l.locationName === town))
    throw Error("縣市或鄉鎮未匹配");
  return entry;
}

function parseCwaTaiwanTime(value) {
  const raw = String(value || "").trim();
  if (!raw) return NaN;
  const normalized = raw.includes("T") ? raw : raw.replace(" ", "T");
  return Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(normalized) ? normalized : normalized + "+08:00");
}

function getCwaPeriod(location, spot, date, period) {
  const elements = location?.weatherElement || location?.WeatherElement || [];
  const times = elements
    .flatMap((e) => e.Time || e.time || [])
    .filter((t) => {
      const span =
        parseCwaTaiwanTime(t.EndTime || t.endTime) - parseCwaTaiwanTime(t.StartTime || t.startTime);
      return span > 0 && span <= 43200000;
    });
  const crossings = findDailyCrossing(spot.lat, spot.lon, date, getSunPosition, -0.833);
  const event =
    typeof period === "number" ? { min: period } : period === "dusk" ? crossings.set : crossings.rise;
  if (!event) return null;
  const eventMs = Date.parse(date + "T00:00:00+08:00") + event.min * 60000;
  return (
    times.find((t) => {
      const start = parseCwaTaiwanTime(t.startTime || t.StartTime || "");
      const end = parseCwaTaiwanTime(t.endTime || t.EndTime || "");
      return Number.isFinite(start) && Number.isFinite(end) && eventMs >= start && eventMs < end;
    }) || null
  );
}

function cwaValue(location, keys, slot, field, unit = "", min = -50, max = 60) {
  const el = getCwaElement(location, keys);
  const t = (el?.Time || el?.time || []).find((x) =>
    ["StartTime", "EndTime"].every((k) => {
      const alt = k[0].toLowerCase() + k.slice(1);
      return parseCwaTaiwanTime(x[k] || x[alt]) === parseCwaTaiwanTime(slot[k] || slot[alt]);
    }),
  );
  const values = t?.ElementValue || t?.elementValue;
  const first = Array.isArray(values) ? values[0] : values;
  const raw = first?.[field] ?? first?.value ?? first?.Value;
  const v = String(raw ?? "").trim();
  if (!v || ["-", "--", "-99", "-999", "-9999", "X"].includes(v)) return "暫無資料";
  if (!unit) return escapeHtmlStr(v);
  return Number.isFinite(+v) && +v >= min && +v <= max ? Number(v) + unit : "暫無資料";
}

function normalizeCwaKey(raw) {
  const s = (raw || "").trim();
  const m = s.match(/(CW[AB]-[A-Za-z0-9-]{20,})/i);
  return m ? m[1] : s;
}

function fetchCwaDataset(id) {
  if (cwaPending.has(id)) return cwaPending.get(id).promise;
  const controller = new AbortController();
  const promise = requestCwa(id, controller).finally(() => {
    if (cwaPending.get(id)?.controller === controller) cwaPending.delete(id);
  });
  cwaPending.set(id, { controller, promise });
  return promise;
}
async function requestCwa(id, controller) {
  const key = normalizeCwaKey(cwaApiKey);
  if (!key) throw Error("尚未設定 CWA 授權碼");
  if (Date.now() < cwaRetryAt) throw Error("HTTP 429 限流，請於 " + twStamp(cwaRetryAt) + " 後重試");
  const previous = cwaFailures.get(id);
  if (previous?.until > Date.now()) throw Error(previous.reason);
  const timeout = setTimeout(() => controller.abort("timeout"), 15000);
  try {
    const response = await fetch(
      "https://opendata.cwa.gov.tw/api/v1/rest/datastore/" +
        id +
        "?Authorization=" +
        encodeURIComponent(key) +
        "&format=JSON",
      { signal: controller.signal, cache: "no-store", referrerPolicy: "no-referrer" },
    );
    if (response.status === 429) {
      cwaRetryAt = Math.max(cwaRetryAt, retryDeadline(response));
      throw Error("HTTP 429 限流至 " + twStamp(cwaRetryAt));
    }
    if (!response.ok)
      throw Error(
        "HTTP " + response.status + ([401, 403].includes(response.status) ? " 授權被拒" : " 服務錯誤"),
      );
    const json = await response.json();
    if (String(json?.success) === "false") throw Error("CWA 拒絕查詢");
    const rec = json?.records,
      groups = rec?.Locations || rec?.locations;
    const list = id.startsWith("O-")
      ? rec?.Station || rec?.station
      : Array.isArray(groups)
        ? groups.flatMap((g) =>
            (g.Location || g.location || []).map((l) => ({
              ...l,
              county: twName(g.LocationsName || g.locationsName),
              locationName: twName(l.LocationName || l.locationName),
            })),
          )
        : null;
    if (!Array.isArray(list)) throw Error("CWA 格式不符");
    if (!list.length) throw Error("暫無資料");
    cwaFailures.delete(id);
    return list;
  } catch (err) {
    if (controller.signal.aborted && controller.signal.reason !== "timeout") throw Error("已取消");
    const reason = controller.signal.aborted
      ? "連線逾時"
      : err instanceof SyntaxError
        ? "JSON 解析失敗"
        : err instanceof TypeError
          ? "網路或跨域連線失敗"
          : err.message;
    cwaFailures.set(id, { reason, until: Date.now() + 30000 });
    throw Error(reason);
  } finally {
    clearTimeout(timeout);
  }
}

async function loadStationReports() {
  return Promise.allSettled(["O-A0001-001", "O-A0003-001"].map(fetchCwaDataset));
}
