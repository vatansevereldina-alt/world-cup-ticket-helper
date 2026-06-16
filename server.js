const http = require("http");
const path = require("path");
const fs = require("fs/promises");

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "";
const ROOT = __dirname;
const CACHE_TTL_MS = Number(process.env.ODDS_CACHE_TTL_MS || 60_000);
const SOURCE_URL =
  process.env.SPORTTERY_ODDS_URL ||
  "https://webapi.sporttery.cn/gateway/jc/football/getMatchInfoV1.qry?clientCode=3001";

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

function json(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(JSON.stringify(body));
}

async function fetchSportteryRaw() {
  const response = await fetch(SOURCE_URL, {
    headers: {
      accept: "application/json,text/plain,*/*",
      referer: "https://www.sporttery.cn/",
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36"
    }
  });

  if (!response.ok) {
    throw new Error(`Sporttery HTTP ${response.status}`);
  }

  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Sporttery response is not JSON");
  }
}

async function getOddsPayload(force = false) {
  const now = Date.now();
  if (!force && oddsCache.payload && now - oddsCache.fetchedAt < CACHE_TTL_MS) {
    return oddsCache.payload;
  }

  try {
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
      fetchedAt: now,
      payload,
      error: null
    };
    return payload;
  } catch (error) {
    oddsCache.error = error.message;
    if (oddsCache.payload) {
      return {
        ...oddsCache.payload,
        ok: false,
        stale: true,
        error: error.message
      };
    }
    throw error;
  }
}

function normalizeSporttery(raw) {
  const matchObjects = findMatchObjects(raw);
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

    const pools = findPoolObjects(matchObject);
    pools.forEach((pool) => {
      const market = marketName(pool);
      const mode = market === "让球胜平负" ? "pass" : "single";
      const options = findOddOptions(pool);

      options.forEach((option) => {
        if (!option.pick || !option.sp || option.sp <= 1) return;
        candidates.push({
          id: `${match.id}-${market}-${option.pick}-${option.sp}`.replace(/\s+/g, "-"),
          matchNo: match.matchNo,
          match: match.match,
          market,
          pick: option.pick,
          sp: option.sp,
          confidence: inferConfidence(option.sp),
          lane: option.sp >= 100 ? "cold" : "value",
          mode,
          note: "官方盘口自动提取，信心值需人工复核。"
        });
      });
    });
  });

  return { matches, candidates };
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
