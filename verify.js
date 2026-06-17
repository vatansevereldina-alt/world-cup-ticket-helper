const assert = require("assert");
const { normalizeSporttery } = require("./server");

const raw = {
  value: {
    matchInfoList: [
      {
        subMatchList: [
          {
            matchId: "m1",
            matchNumStr: "周一013",
            homeTeamAllName: "西班牙",
            awayTeamAllName: "佛得角",
            matchDate: "2026-06-16 00:00",
            crs: {
              s03s00: "4.75",
              s04s00: "6.50"
            },
            ttg: {
              s3: "3.95"
            },
            hhad: {
              goalLine: "-2",
              h: "1.52"
            },
            poolList: [
              {
                poolCode: "CRS",
                oddsList: [
                  { name: "3:0", odds: "4.75" },
                  { name: "4:0", odds: "6.50" }
                ]
              },
              {
                poolCode: "TTG",
                oddsList: [{ name: "3球", odds: "3.95" }]
              },
              {
                poolCode: "HHAD",
                oddsList: [{ name: "主胜", odds: "1.52" }]
              }
            ]
          }
        ]
      }
    ]
  }
};

const normalized = normalizeSporttery(raw);

assert.strictEqual(normalized.matches.length, 1);
assert.strictEqual(normalized.candidates.length, 5);
assert(normalized.candidates.some((candidate) => candidate.market === "比分" && candidate.pick === "3:0"));
assert(normalized.candidates.some((candidate) => candidate.market === "总进球数" && candidate.pick === "3球"));
assert(normalized.candidates.some((candidate) => candidate.market === "让球胜平负" && candidate.pick === "让-2 胜"));
assert(
  normalized.candidates
    .filter((candidate) => candidate.market === "让球胜平负")
    .every((candidate) => candidate.mode === "pass")
);

console.log("Verification passed.");
