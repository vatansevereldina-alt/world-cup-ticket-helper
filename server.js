const http = require("http");
const path = require("path");
const fs = require("fs/promises");
const os = require("os");

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "";
const ROOT = __dirname;
const CACHE_TTL_MS = Number(process.env.ODDS_CACHE_TTL_MS || 10 * 60_000);
const FETCH_TIMEOUT_MS = Number(process.env.ODDS_FETCH_TIMEOUT_MS || 8_000);
const MAX_MATCHES = Number(process.env.ODDS_MAX_MATCHES || 6);
const CACHE_FILE = process.env.ODDS_CACHE_FILE || path.join(os.tmpdir(), "world-cup-ticket-helper-odds.json");
const SOURCE_URL =
  process.env.SPORTTERY_ODDS_URL ||
  "https://webapi.sporttery.cn/gateway/uniform/football/getMatchCalculatorV1.qry?channel=c&poolCode=had,hhad,crs,ttg,hafu";
const HEADER_PROFILES = [
  {
    accept: "application/json,text/plain,*/*",
    referer: "https://www.sporttery.cn/jc/jsq/zqbf/",
    "user-agent":
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.49"
  },
  {
    accept: "application/json,text/plain,*/*",
    referer: "https://www.sporttery.cn/jc/zqszsc/",
    "user-agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36"
  }
];

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml; charset=utf-8"
};

let oddsCache = {
  fetchedAt: 0,
  payload: null,
  error: null
};
let refreshPromise = null;

function json(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(JSON.stringify(body));
}

async function fetchSportteryRaw() {
  const errors = [];

  for (const headers of HEADER_PROFILES) {
    try {
      return await fetchSportteryRawWithHeaders(headers);
    } catch (error) {
      errors.push(error.message);
    }
  }

  throw new Error(`Sporttery fetch failed: ${errors.join(" / ")}`);
}

async function fetchSportteryRawWithHeaders(headers) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(SOURCE_URL, {
      signal: controller.signal,
      headers
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    const wafHint = text.includes("WAF") || text.includes("请求已中断") ? "WAF blocked" : "not JSON";
    throw new Error(wafHint);
  }
}

async function getOddsPayload(force = false) {
  const now = Date.now();
  await hydrateCacheFromDisk();

  if (!force && oddsCache.payload && now - oddsCache.fetchedAt < CACHE_TTL_MS) {
    return withCacheMeta(oddsCache.payload, now);
  }

  if (!force && oddsCache.payload) {
    refreshOddsInBackground();
    return withCacheMeta(
      {
        ...oddsCache.payload,
        ok: false,
        stale: true,
        refreshing: true,
        error: oddsCache.error || "正在后台刷新盘口，先展示缓存数据。"
      },
      now
    );
  }

  try {
    return withCacheMeta(await refreshOdds(), now);
  } catch (error) {
    oddsCache.error = error.message;
    if (oddsCache.payload) {
      return withCacheMeta({
        ...oddsCache.payload,
        ok: false,
        stale: true,
        error: error.message
      }, now);
    }
    throw error;
  }
}

async function refreshOdds() {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    const raw = await fetchSportteryRaw();
    const normalized = normalizeSporttery(raw);
    const payload = {
      ok: true,
      sourceUrl: SOURCE_URL,
      fetchedAt: new Date().toISOString(),
      matchCount: normalized.matches.length,
      optionCount: normalized.candidates.length,
      ...normalized
    };
    oddsCache = {
      fetchedAt: Date.now(),
      payload,
      error: null
    };
    await persistCache();
    return payload;
  })();

  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

function refreshOddsInBackground() {
  if (refreshPromise) return;
  refreshOdds().catch((error) => {
    oddsCache.error = error.message;
  });
}

async function hydrateCacheFromDisk() {
  if (oddsCache.payload) return;

  try {
    const cached = JSON.parse(await fs.readFile(CACHE_FILE, "utf8"));
    if (!cached || !cached.payload || !cached.fetchedAt) return;
    oddsCache = {
      fetchedAt: Number(cached.fetchedAt),
      payload: cached.payload,
      error: null
    };
  } catch {
    // No disk cache yet. The first successful sync will create one.
  }
}

async function persistCache() {
  try {
    await fs.writeFile(
      CACHE_FILE,
      JSON.stringify({ fetchedAt: oddsCache.fetchedAt, payload: oddsCache.payload }),
      "utf8"
    );
  } catch {
    // Memory cache is still useful if the temporary disk cache cannot be written.
  }
}

function withCacheMeta(payload, now = Date.now()) {
  return {
    ...payload,
    cacheAgeSeconds: oddsCache.fetchedAt ? Math.max(Math.round((now - oddsCache.fetchedAt) / 1000), 0) : 0,
    cacheTtlSeconds: Math.round(CACHE_TTL_MS / 1000)
  };
}

function normalizeSporttery(raw) {
  const matchObjects = findMatchObjects(raw)
    .filter(isSellingMatch)
    .slice(0, MAX_MATCHES);
  const matches = [];
  const candidates = [];

  matchObjects.forEach((matchObject, matchIndex) => {
    const matchNo = pickValue(matchObject, [
      "matchNumStr",
      "matchNo",
      "matchNum",
      "matchSerial",
      "gameNo",
      "num"
    ]);
    const home = pickValue(matchObject, [
      "homeTeamAllName",
      "homeTeamName",
      "homeTeamAbbName",
      "homeName",
      "h_cn",
      "h"
    ]);
    const away = pickValue(matchObject, [
      "awayTeamAllName",
      "awayTeamName",
      "awayTeamAbbName",
      "awayName",
      "a_cn",
      "a"
    ]);
    const matchTime = pickValue(matchObject, [
      "matchDate",
      "matchTime",
      "date",
      "businessDate",
      "sellEndTime"
    ]);
    const matchName = home && away ? `${home} vs ${away}` : pickValue(matchObject, ["matchName", "name"]);
    const id = pickValue(matchObject, ["matchId", "id", "issueNum"]) || `match-${matchIndex}`;

    if (!matchName) return;

    const match = {
      id: String(id),
      matchNo: String(matchNo || ""),
      match: String(matchName),
      home: String(home || ""),
      away: String(away || ""),
      matchTime: String(matchTime || "")
    };
    matches.push(match);

    getOfficialCalculatorOptions(matchObject).forEach((option) => {
      candidates.push(toCandidate(match, option));
    });

    const pools = findPoolObjects(matchObject);
    pools.forEach((pool) => {
      const market = marketName(pool);
      const options = findOddOptions(pool);

      options.forEach((option) => {
        if (!option.pick || !option.sp || option.sp <= 1) return;
        candidates.push(toCandidate(match, { market, ...option }));
      });
    });
  });

  return {
    matches,
    candidates: uniqueCandidates(candidates),
    sourceLastUpdateTime: raw?.value?.lastUpdateTime || ""
  };
}

function isSellingMatch(matchObject) {
  const status = String(matchObject.matchStatus || matchObject.poolStatus || "").toLowerCase();
  if (status && status !== "selling") return false;
  if (matchObject.sellStatus !== undefined && Number(matchObject.sellStatus) === 0) return false;
  return true;
}

function toCandidate(match, option) {
  const mode = option.mode || (option.market === "让球胜平负" ? "pass" : "single");
  return {
    id: `${match.id}-${option.market}-${option.pick}-${option.sp}`.replace(/\s+/g, "-"),
    matchNo: match.matchNo,
    match: match.match,
    market: option.market,
    pick: option.pick,
    sp: option.sp,
    confidence: inferConfidence(option.sp),
    lane: option.sp >= 100 ? "cold" : "value",
    mode,
    note: "官方盘口自动提取，信心值需人工复核。"
  };
}

function getOfficialCalculatorOptions(matchObject) {
  const options = [];
  addThreeWay(options, "胜平负", matchObject.had, ["胜", "平", "负"]);
  addThreeWay(options, "让球胜平负", matchObject.hhad, [
    `让${formatGoalLine(matchObject.hhad?.goalLine)} 胜`,
    `让${formatGoalLine(matchObject.hhad?.goalLine)} 平`,
    `让${formatGoalLine(matchObject.hhad?.goalLine)} 负`
  ], "pass");
  addScoreOptions(options, matchObject.crs);
  addTotalGoalOptions(options, matchObject.ttg);
  addHalfFullOptions(options, matchObject.hafu);
  return options;
}

function addThreeWay(options, market, pool, labels, mode) {
  if (!pool || typeof pool !== "object") return;
  [
    ["h", labels[0]],
    ["d", labels[1]],
    ["a", labels[2]]
  ].forEach(([key, pick]) => pushOption(options, market, pick, pool[key], mode));
}

function addScoreOptions(options, pool) {
  if (!pool || typeof pool !== "object") return;
  [
    ["s01s00", "1:0"],
    ["s02s00", "2:0"],
    ["s02s01", "2:1"],
    ["s03s00", "3:0"],
    ["s03s01", "3:1"],
    ["s03s02", "3:2"],
    ["s04s00", "4:0"],
    ["s04s01", "4:1"],
    ["s04s02", "4:2"],
    ["s05s00", "5:0"],
    ["s05s01", "5:1"],
    ["s05s02", "5:2"],
    ["s1sh", "胜其它"],
    ["s00s00", "0:0"],
    ["s01s01", "1:1"],
    ["s02s02", "2:2"],
    ["s03s03", "3:3"],
    ["s1sd", "平其它"],
    ["s00s01", "0:1"],
    ["s00s02", "0:2"],
    ["s01s02", "1:2"],
    ["s00s03", "0:3"],
    ["s01s03", "1:3"],
    ["s02s03", "2:3"],
    ["s00s04", "0:4"],
    ["s01s04", "1:4"],
    ["s02s04", "2:4"],
    ["s00s05", "0:5"],
    ["s01s05", "1:5"],
    ["s02s05", "2:5"],
    ["s1sa", "负其它"]
  ].forEach(([key, pick]) => pushOption(options, "比分", pick, pool[key]));
}

function addTotalGoalOptions(options, pool) {
  if (!pool || typeof pool !== "object") return;
  [
    ["s0", "0球"],
    ["s1", "1球"],
    ["s2", "2球"],
    ["s3", "3球"],
    ["s4", "4球"],
    ["s5", "5球"],
    ["s6", "6球"],
    ["s7", "7+球"]
  ].forEach(([key, pick]) => pushOption(options, "总进球数", pick, pool[key]));
}

function addHalfFullOptions(options, pool) {
  if (!pool || typeof pool !== "object") return;
  [
    ["hh", "胜胜"],
    ["hd", "胜平"],
    ["ha", "胜负"],
    ["dh", "平胜"],
    ["dd", "平平"],
    ["da", "平负"],
    ["ah", "负胜"],
    ["ad", "负平"],
    ["aa", "负负"]
  ].forEach(([key, pick]) => pushOption(options, "半全场胜平负", pick, pool[key]));
}

function pushOption(options, market, pick, value, mode) {
  const sp = Number(value);
  if (!pick || !Number.isFinite(sp) || sp <= 1) return;
  options.push({ market, pick, sp, mode });
}

function formatGoalLine(value) {
  if (value === undefined || value === null || value === "") return "";
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  return numeric > 0 ? `+${numeric}` : String(numeric);
}

function findMatchObjects(value) {
  const matches = [];
  walk(value, (node) => {
    if (!node || Array.isArray(node) || typeof node !== "object") return;

    const keys = Object.keys(node);
    const hasHome = keys.some((key) => /home|h_cn|homeTeam/i.test(key));
    const hasAway = keys.some((key) => /away|a_cn|awayTeam/i.test(key));
    const hasPools = keys.some((key) => /pool|odds|had|hhad|crs|ttg|hafu/i.test(key));

    if (hasHome && hasAway && hasPools) {
      matches.push(node);
    }
  });
  return uniqueObjects(matches);
}

function findPoolObjects(matchObject) {
  const pools = [];
  walk(matchObject, (node) => {
    if (!node || Array.isArray(node) || typeof node !== "object") return;

    const keys = Object.keys(node);
    const hasPoolCode = keys.some((key) => /poolCode|pool|code|lottery/i.test(key));
    const hasOdds = keys.some((key) => /odds|sp|fixed|rate/i.test(key));

    if (hasPoolCode && hasOdds) {
      pools.push(node);
    }
  });
  return uniqueObjects(pools);
}

function findOddOptions(pool) {
  const direct = [];
  const knownKeys = ["oddsList", "spList", "optionList", "itemList", "fixedOdds"];
  for (const key of knownKeys) {
    if (Array.isArray(pool[key])) direct.push(...pool[key]);
  }

  const objects = direct.length ? direct : Object.values(pool).filter((value) => value && typeof value === "object");
  const options = [];

  objects.forEach((item) => {
    if (Array.isArray(item)) {
      item.forEach((nested) => options.push(...findOddOptions(nested)));
      return;
    }

    const option = parseOddOption(item);
    if (option) options.push(option);
  });

  return uniqueOptions(options);
}

function parseOddOption(item) {
  if (!item || typeof item !== "object") return null;

  const sp = Number(
    pickValue(item, ["odds", "sp", "value", "fixedOdds", "award", "rate", "oddsValue"])
  );
  if (!Number.isFinite(sp) || sp <= 1) return null;

  const pick =
    pickValue(item, ["name", "bettingOption", "option", "codeName", "result", "score", "valueName"]) ||
    codeToPick(pickValue(item, ["code", "betCode", "poolResult"]));

  if (!pick) return null;

  return {
    pick: String(pick).replace("胜平负_", ""),
    sp
  };
}

function marketName(pool) {
  const code = String(
    pickValue(pool, ["poolCode", "code", "pool", "lottery", "gameType", "bettingType"]) || ""
  ).toUpperCase();

  if (code.includes("HHAD")) return "让球胜平负";
  if (code.includes("HAD")) return "胜平负";
  if (code.includes("CRS")) return "比分";
  if (code.includes("TTG")) return "总进球数";
  if (code.includes("HAFU") || code.includes("HF")) return "半全场胜平负";

  const label = pickValue(pool, ["poolName", "name", "marketName"]);
  if (label) return String(label);
  return "未知玩法";
}

function inferConfidence(sp) {
  if (sp < 2.2) return 4;
  if (sp < 4.5) return 3;
  if (sp < 9) return 2;
  return 1;
}

function codeToPick(code) {
  const value = String(code || "").toUpperCase();
  const map = {
    H: "胜",
    D: "平",
    A: "负",
    W: "胜",
    L: "负"
  };
  return map[value] || value;
}

function pickValue(object, keys) {
  for (const key of keys) {
    if (object && object[key] !== undefined && object[key] !== null && object[key] !== "") {
      return object[key];
    }
  }
  return "";
}

function walk(value, visit, seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  visit(value);

  if (Array.isArray(value)) {
    value.forEach((item) => walk(item, visit, seen));
    return;
  }

  Object.values(value).forEach((item) => walk(item, visit, seen));
}

function uniqueObjects(items) {
  return [...new Set(items)];
}

function uniqueOptions(options) {
  const seen = new Set();
  return options.filter((option) => {
    const key = `${option.pick}-${option.sp}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function uniqueCandidates(candidates) {
  const seen = new Set();
  return candidates.filter((candidate) => {
    const key = `${candidate.matchNo}-${candidate.match}-${candidate.market}-${candidate.pick}-${candidate.sp}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const safePath = path
    .normalize(decodeURIComponent(url.pathname))
    .replace(/^(\.\.[/\\])+/, "")
    .replace(/^[/\\]/, "");
  const filePath = path.join(ROOT, safePath || "index.html");

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const stat = await fs.stat(filePath);
    const finalPath = stat.isDirectory() ? path.join(filePath, "index.html") : filePath;
    const ext = path.extname(finalPath).toLowerCase();
    const content = await fs.readFile(finalPath);
    res.writeHead(200, {
      "content-type": mimeTypes[ext] || "application/octet-stream",
      "cache-control": ext === ".html" ? "no-store" : "public, max-age=300"
    });
    res.end(content);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/api/health") {
    json(res, 200, { ok: true, sourceUrl: SOURCE_URL });
    return;
  }

  if (url.pathname === "/api/odds") {
    try {
      const payload = await getOddsPayload(url.searchParams.get("force") === "1");
      json(res, payload.ok ? 200 : 206, payload);
    } catch (error) {
      json(res, 502, {
        ok: false,
        sourceUrl: SOURCE_URL,
        error: error.message
      });
    }
    return;
  }

  await serveStatic(req, res);
});

function startServer() {
  const listenArgs = HOST ? [PORT, HOST] : [PORT];

  server.on("error", (error) => {
    console.error(`Server failed to start: ${error.message}`);
    process.exitCode = 1;
  });

  server.listen(...listenArgs, () => {
    const hostLabel = HOST || "localhost";
    console.log(`Ticket helper running at http://${hostLabel}:${PORT}`);
    console.log(`Sporttery source: ${SOURCE_URL}`);
  });
}

if (require.main === module) {
  startServer();
}

module.exports = {
  normalizeSporttery,
  marketName,
  findMatchObjects,
  findPoolObjects,
  findOddOptions,
  server,
  startServer
};
