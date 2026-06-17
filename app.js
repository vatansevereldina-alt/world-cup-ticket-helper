const STORAGE_KEY = "wc-ticket-helper-v2";

const markets = ["比分", "总进球数", "半全场胜平负", "胜平负", "让球胜平负"];
const lanes = [
  ["value", "价值"],
  ["cold", "冷门"]
];
const modes = [
  ["single", "可单买"],
  ["pass", "仅串关"]
];

const sampleCandidates = [
  {
    id: "s1",
    matchNo: "周一013",
    match: "西班牙 vs 佛得角",
    market: "总进球数",
    pick: "3球",
    sp: 3.95,
    confidence: 4,
    lane: "value",
    mode: "single",
    note: "强弱分明，主线偏3:0/2:1。"
  },
  {
    id: "s2",
    matchNo: "周一014",
    match: "比利时 vs 埃及",
    market: "总进球数",
    pick: "3球",
    sp: 3.2,
    confidence: 4,
    lane: "value",
    mode: "single",
    note: "比利时主胜方向，3球覆盖2:1/3:0。"
  },
  {
    id: "s3",
    matchNo: "周一015",
    match: "沙特 vs 乌拉圭",
    market: "比分",
    pick: "0:2",
    sp: 5.1,
    confidence: 4,
    lane: "value",
    mode: "single",
    note: "乌拉圭强度更高，客胜低到中比分。"
  },
  {
    id: "s4",
    matchNo: "周一016",
    match: "伊朗 vs 新西兰",
    market: "比分",
    pick: "1:0",
    sp: 5.1,
    confidence: 3,
    lane: "value",
    mode: "single",
    note: "伊朗胜面更大，但进球数不宜拉高。"
  },
  {
    id: "s5",
    matchNo: "周一014",
    match: "比利时 vs 埃及",
    market: "比分",
    pick: "0:3",
    sp: 120,
    confidence: 1,
    lane: "cold",
    mode: "single",
    note: "极小仓位冷门，只做赔率覆盖。"
  },
  {
    id: "s6",
    matchNo: "周一014",
    match: "比利时 vs 埃及",
    market: "让球胜平负",
    pick: "让-1 平",
    sp: 3.42,
    confidence: 3,
    lane: "value",
    mode: "pass",
    note: "让球项默认只放串关。"
  }
];

const els = {
  bankroll: document.querySelector("#bankroll"),
  unitStake: document.querySelector("#unit-stake"),
  maxTickets: document.querySelector("#max-tickets"),
  coldFloor: document.querySelector("#cold-floor"),
  captureTime: document.querySelector("#capture-time"),
  strategy: document.querySelector("#strategy"),
  syncOdds: document.querySelector("#sync-odds"),
  syncStatus: document.querySelector("#sync-status"),
  confirmOdds: document.querySelector("#confirm-odds"),
  generatePlan: document.querySelector("#generate-plan"),
  copyAll: document.querySelector("#copy-all"),
  loadSample: document.querySelector("#load-sample"),
  addCandidate: document.querySelector("#add-candidate"),
  clearCandidates: document.querySelector("#clear-candidates"),
  candidateTable: document.querySelector("#candidate-table"),
  bossBoard: document.querySelector("#boss-board"),
  profitBoard: document.querySelector("#profit-board"),
  slipList: document.querySelector("#slip-list"),
  summaryChip: document.querySelector("#summary-chip"),
  oddsStatus: document.querySelector("#odds-status"),
  actualReturn: document.querySelector("#actual-return"),
  reviewNote: document.querySelector("#review-note"),
  reviewSummary: document.querySelector("#review-summary")
};

const fallbackState = {
  settings: {
    bankroll: 50,
    unitStake: 2,
    maxTickets: 5,
    coldFloor: 100,
    captureTime: "2026-06-15 19:51",
    strategy: "parlayBoost"
  },
  confirmed: false,
  candidates: structuredClone(sampleCandidates),
  tickets: [],
  actualReturn: 0,
  reviewNote: ""
};

let state = loadState();

function loadState() {
  try {
    const cached = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!cached || !Array.isArray(cached.candidates)) return structuredClone(fallbackState);
    return {
      ...structuredClone(fallbackState),
      ...cached,
      settings: { ...fallbackState.settings, ...cached.settings }
    };
  } catch {
    return structuredClone(fallbackState);
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function numberValue(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function evenFloor(value, unit) {
  const safeUnit = Math.max(numberValue(unit, 2), 1);
  return Math.max(Math.floor(numberValue(value, 0) / safeUnit) * safeUnit, 0);
}

function formatMoney(value) {
  const rounded = Math.round((numberValue(value, 0) + Number.EPSILON) * 100) / 100;
  return `${rounded.toFixed(rounded % 1 === 0 ? 0 : 2)}元`;
}

function formatSp(value) {
  const num = numberValue(value, 0);
  return num >= 100 ? num.toFixed(0) : num.toFixed(2).replace(/0$/, "").replace(/\.$/, "");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function optionList(options, selected) {
  return options
    .map((option) => {
      const value = Array.isArray(option) ? option[0] : option;
      const label = Array.isArray(option) ? option[1] : option;
      return `<option value="${escapeHtml(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(label)}</option>`;
    })
    .join("");
}

function applyStateToInputs() {
  els.bankroll.value = state.settings.bankroll;
  els.unitStake.value = state.settings.unitStake;
  els.maxTickets.value = state.settings.maxTickets;
  els.coldFloor.value = state.settings.coldFloor;
  els.captureTime.value = state.settings.captureTime;
  els.strategy.value = state.settings.strategy;
  els.actualReturn.value = state.actualReturn;
  els.reviewNote.value = state.reviewNote;
  updateOddsStatus();
}

function readSettings() {
  const unitStake = numberValue(els.unitStake.value, 2);
  state.settings = {
    bankroll: evenFloor(els.bankroll.value, unitStake),
    unitStake,
    maxTickets: Math.max(numberValue(els.maxTickets.value, 5), 1),
    coldFloor: numberValue(els.coldFloor.value, 100),
    captureTime: els.captureTime.value.trim() || "未填写",
    strategy: els.strategy.value
  };
  els.bankroll.value = state.settings.bankroll;
}

function renderCandidates() {
  const head = `
    <div class="candidate-head" role="row">
      <span>场次</span>
      <span>比赛</span>
      <span>玩法</span>
      <span>选择</span>
      <span>SP</span>
      <span>信心</span>
      <span>类型</span>
      <span>票型</span>
      <span></span>
    </div>
  `;

  const rows = state.candidates
    .map(
      (candidate) => `
        <div class="candidate-row" role="row" data-id="${candidate.id}">
          <input aria-label="场次" data-field="matchNo" value="${escapeHtml(candidate.matchNo)}" />
          <input aria-label="比赛" data-field="match" value="${escapeHtml(candidate.match)}" />
          <select aria-label="玩法" data-field="market">${optionList(markets, candidate.market)}</select>
          <input aria-label="选择" data-field="pick" value="${escapeHtml(candidate.pick)}" />
          <input aria-label="SP" data-field="sp" type="number" min="1" step="0.01" value="${escapeHtml(candidate.sp)}" />
          <select aria-label="信心" data-field="confidence">
            ${[1, 2, 3, 4, 5].map((score) => `<option value="${score}" ${score === Number(candidate.confidence) ? "selected" : ""}>${score}</option>`).join("")}
          </select>
          <select aria-label="类型" data-field="lane">${optionList(lanes, candidate.lane)}</select>
          <select aria-label="票型" data-field="mode">${optionList(modes, candidate.mode)}</select>
          <button class="delete-row" type="button" data-action="delete" aria-label="删除">×</button>
        </div>
      `
    )
    .join("");

  els.candidateTable.innerHTML = head + rows;
}

function setSyncStatus(message, type = "") {
  els.syncStatus.textContent = message;
  els.syncStatus.classList.remove("ok", "bad");
  if (type) els.syncStatus.classList.add(type);
}

async function syncOfficialOdds() {
  if (window.location.protocol === "file:") {
    setSyncStatus("当前是直接打开本地文件，自动同步需要先运行 server.js 后从 http://localhost:8787 访问。", "bad");
    showToast("请先启动服务端");
    return;
  }

  setSyncStatus("正在同步中国体彩网公开盘口...", "");

  try {
    const response = await fetch("/api/odds", { cache: "no-store" });
    const payload = await response.json();

    if (!payload.ok && !payload.stale) {
      throw new Error(payload.error || "同步失败");
    }

    if (!Array.isArray(payload.candidates) || payload.candidates.length === 0) {
      throw new Error("接口已返回，但没有识别到可用盘口候选");
    }

    state.candidates = payload.candidates;
    state.tickets = [];
    state.confirmed = false;
    state.settings.captureTime = payload.sourceLastUpdateTime || formatFetchedTime(payload.fetchedAt);
    els.captureTime.value = state.settings.captureTime;

    renderCandidates();
    renderPlan();
    updateOddsStatus();
    saveState();

    const staleText = payload.stale
      ? `，当前展示缓存数据${payload.refreshing ? "，后台刷新中" : ""}`
      : "";
    const cacheText = payload.cacheAgeSeconds ? `，缓存${Math.round(payload.cacheAgeSeconds / 60)}分钟前` : "";
    setSyncStatus(
      `已同步：${payload.matchCount}场，${payload.optionCount}个候选${cacheText}。来源：${payload.sourceUrl}${staleText}`,
      payload.stale ? "bad" : "ok"
    );
    showToast("官方盘口已同步");
  } catch (error) {
    setSyncStatus(`同步失败：${error.message}。不使用假盘口，请稍后重试或检查服务端网络。`, "bad");
    showToast("同步失败");
  }
}

function formatFetchedTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "未填写";
  const pad = (part) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function candidateById(id) {
  return state.candidates.find((candidate) => candidate.id === id);
}

function updateCandidate(event) {
  const row = event.target.closest(".candidate-row");
  if (!row) return;

  const candidate = candidateById(row.dataset.id);
  if (!candidate) return;

  const field = event.target.dataset.field;
  if (!field) return;

  if (field === "sp") {
    candidate[field] = numberValue(event.target.value, 0);
  } else if (field === "confidence") {
    candidate[field] = numberValue(event.target.value, 3);
  } else {
    candidate[field] = event.target.value;
  }

  saveState();
}

function addCandidate() {
  state.candidates.push({
    id: `c${Date.now()}`,
    matchNo: "",
    match: "",
    market: "比分",
    pick: "",
    sp: 1,
    confidence: 3,
    lane: "value",
    mode: "single",
    note: ""
  });
  renderCandidates();
  saveState();
}

function deleteCandidate(id) {
  state.candidates = state.candidates.filter((candidate) => candidate.id !== id);
  renderCandidates();
  saveState();
}

function cleanCandidate(candidate) {
  return {
    ...candidate,
    matchNo: String(candidate.matchNo || "").trim(),
    match: String(candidate.match || "").trim(),
    market: String(candidate.market || "").trim(),
    pick: String(candidate.pick || "").trim(),
    sp: numberValue(candidate.sp, 0),
    confidence: numberValue(candidate.confidence, 3)
  };
}

function validCandidates() {
  return state.candidates
    .map(cleanCandidate)
    .filter((candidate) => candidate.match && candidate.pick && candidate.sp > 1);
}

function valueScore(candidate) {
  const spPart = Math.min(candidate.sp, 8) * 5;
  const modeBonus = candidate.mode === "single" ? 2 : 0;
  return candidate.confidence * 20 + spPart + modeBonus;
}

function coldScore(candidate) {
  return candidate.confidence * 25 + Math.min(candidate.sp, 300) / 5;
}

function matchKey(candidate) {
  return candidate.matchNo || candidate.match;
}

function sortedValueCandidates(candidates) {
  return [...candidates].sort((a, b) => valueScore(b) - valueScore(a));
}

function sortedColdCandidates(candidates) {
  return [...candidates].sort((a, b) => coldScore(b) - coldScore(a));
}

function splitStake(total, count, unit) {
  if (count <= 0) return [];
  const units = Math.floor(total / unit);
  const base = Math.floor(units / count);
  const extra = units % count;
  return Array.from({ length: count }, (_, index) => (base + (index < extra ? 1 : 0)) * unit);
}

function findParlayPair(candidates) {
  const ranked = sortedValueCandidates(candidates);
  for (let i = 0; i < ranked.length; i += 1) {
    for (let j = i + 1; j < ranked.length; j += 1) {
      if (matchKey(ranked[i]) !== matchKey(ranked[j])) {
        return [ranked[i], ranked[j]];
      }
    }
  }
  return [];
}

function createTicket(kind, selections, stake, lane) {
  const spProduct = selections.reduce((product, selection) => product * selection.sp, 1);
  return {
    id: `t${Date.now()}${Math.random().toString(16).slice(2)}`,
    kind,
    lane,
    selections,
    stake,
    spProduct,
    potential: stake * spProduct
  };
}

function generatePlan() {
  readSettings();

  const { bankroll, unitStake, maxTickets, coldFloor, strategy } = state.settings;
  const candidates = validCandidates();
  const valuePool = candidates.filter((candidate) => candidate.lane !== "cold" && candidate.sp < coldFloor);
  const singlePool = valuePool.filter((candidate) => candidate.mode === "single");
  const coldPool = candidates.filter((candidate) => candidate.sp >= coldFloor || candidate.lane === "cold");

  const tickets = [];
  const coldPick = sortedColdCandidates(coldPool.filter((candidate) => candidate.sp >= coldFloor))[0];
  const coldCount = coldPick ? 1 : 0;
  const useParlay = strategy === "parlayBoost" && maxTickets >= 3;
  const parlayPair = useParlay ? findParlayPair(valuePool) : [];
  const parlayCount = parlayPair.length === 2 ? 1 : 0;
  const singleCount = Math.max(Math.min(maxTickets - coldCount - parlayCount, singlePool.length), 0);
  const minimumNeeded = (singleCount + coldCount + parlayCount) * unitStake;

  if (bankroll < minimumNeeded) {
    state.tickets = [];
    renderPlan();
    showToast("本金不足以生成当前票数，请减少票数或增加本金");
    return;
  }

  const coldStake = coldPick ? unitStake : 0;
  const parlayStake = parlayCount ? unitStake * 2 : 0;
  const remainingForSingles = Math.max(bankroll - coldStake - parlayStake, 0);
  const singles = sortedValueCandidates(singlePool).slice(0, singleCount);
  const singleStakes = splitStake(remainingForSingles, singles.length, unitStake);

  singles.forEach((candidate, index) => {
    tickets.push(createTicket("single", [candidate], singleStakes[index], "价值票"));
  });

  if (parlayCount) {
    tickets.push(createTicket("parlay", parlayPair, parlayStake, "二串一"));
  }

  if (coldPick) {
    tickets.push(createTicket("single", [coldPick], coldStake, "冷门票"));
  }

  state.tickets = tickets.slice(0, maxTickets);
  saveState();
  renderPlan();
}

function ticketTitle(ticket) {
  if (ticket.kind === "parlay") return "混合过关 二串一";
  return ticket.selections[0].market;
}

function selectionText(selection) {
  return `${selection.matchNo} ${selection.match}｜${selection.market}｜${selection.pick}`;
}

function bossBoardText() {
  const invested = totalInvested();
  if (!state.tickets.length) return "先确认盘口，再生成出票方案。";

  const lines = [
    "【出票看板】",
    `盘口时间：${state.settings.captureTime}`,
    `本金：${formatMoney(invested)}｜每注：${formatMoney(state.settings.unitStake)}｜共${state.tickets.length}票`,
    ""
  ];

  state.tickets.forEach((ticket, index) => {
    lines.push(`${index + 1}.【${ticket.lane}】${ticketTitle(ticket)}`);
    if (ticket.kind === "parlay") {
      ticket.selections.forEach((selection, selectionIndex) => {
        const prefix = selectionIndex === 0 ? "   " : " × ";
        lines.push(`${prefix}${selectionText(selection)}`);
      });
    } else {
      const selection = ticket.selections[0];
      lines.push(`   ${selection.matchNo} ${selection.match}`);
      lines.push(`   玩法：${selection.market}`);
      lines.push(`   选项：${selection.pick}`);
    }
    lines.push(`   金额：${formatMoney(ticket.stake)}`);
    lines.push("");
  });

  return lines.join("\n").trim();
}

function profitBoardText() {
  const invested = totalInvested();
  if (!state.tickets.length) return "生成方案后这里会显示 SP、返奖和净赚。";

  const maxReturn = state.tickets.reduce((sum, ticket) => sum + ticket.potential, 0);
  const lines = [
    "【收益看板】",
    `盘口时间：${state.settings.captureTime}`,
    `合计投入：${formatMoney(invested)}`,
    `票面理论最高返奖：${formatMoney(maxReturn)}`,
    `票面理论最高净赚：${formatMoney(maxReturn - invested)}`,
    ""
  ];

  state.tickets.forEach((ticket, index) => {
    const spText =
      ticket.kind === "parlay"
        ? `${ticket.selections.map((selection) => formatSp(selection.sp)).join(" × ")} = ${formatSp(ticket.spProduct)}`
        : formatSp(ticket.spProduct);
    lines.push(`${index + 1}. ${ticket.lane}｜${ticketTitle(ticket)}`);
    ticket.selections.forEach((selection) => {
      lines.push(`   ${selectionText(selection)}`);
    });
    lines.push(`   SP：${spText}`);
    lines.push(`   投入：${formatMoney(ticket.stake)}｜命中返奖：${formatMoney(ticket.potential)}｜若仅此票命中净盈亏：${formatMoney(ticket.potential - invested)}`);
    lines.push("");
  });

  lines.push("备注：返奖按截图/录入 SP 粗算，出票后以体彩店票面固定奖金为准。");
  return lines.join("\n").trim();
}

function totalInvested() {
  return state.tickets.reduce((sum, ticket) => sum + ticket.stake, 0);
}

function renderPlan() {
  els.bossBoard.textContent = bossBoardText();
  els.profitBoard.textContent = profitBoardText();

  const invested = totalInvested();
  const maxReturn = state.tickets.reduce((sum, ticket) => sum + ticket.potential, 0);
  els.summaryChip.value = `投入 ${formatMoney(invested)}｜最高返 ${formatMoney(maxReturn)}`;

  if (!state.tickets.length) {
    els.slipList.innerHTML = `<div class="slip-card"><p class="slip-title">还没有方案</p><p class="slip-detail">录入候选后点击“生成 5票方案”。</p></div>`;
    updateReview();
    return;
  }

  els.slipList.innerHTML = state.tickets
    .map((ticket, index) => {
      const detail = ticket.selections.map(selectionText).join(" / ");
      return `
        <article class="slip-card ${ticket.lane === "冷门票" ? "cold" : ""}">
          <div class="slip-index">${index + 1}</div>
          <div>
            <p class="slip-title">${escapeHtml(ticket.lane)}｜${escapeHtml(ticketTitle(ticket))}</p>
            <p class="slip-detail">${escapeHtml(detail)}</p>
          </div>
          <div class="slip-money">
            <strong>${formatMoney(ticket.potential)}</strong>
            <span>投入 ${formatMoney(ticket.stake)} · SP ${formatSp(ticket.spProduct)}</span>
          </div>
        </article>
      `;
    })
    .join("");

  updateReview();
}

function updateOddsStatus() {
  const strong = els.oddsStatus.querySelector("strong");
  if (state.confirmed) {
    els.oddsStatus.classList.add("confirmed");
    strong.textContent = "已确认";
    return;
  }
  els.oddsStatus.classList.remove("confirmed");
  strong.textContent = "待确认";
}

function updateReview() {
  const invested = totalInvested();
  const actualReturn = numberValue(els.actualReturn.value, 0);
  state.actualReturn = actualReturn;
  state.reviewNote = els.reviewNote.value;
  const net = actualReturn - invested;
  els.reviewSummary.value = `净盈亏 ${formatMoney(net)}`;
  saveState();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    textarea.remove();
  }
  showToast("已复制");
}

function showToast(message) {
  const oldToast = document.querySelector(".toast");
  if (oldToast) oldToast.remove();

  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  document.body.appendChild(toast);
  window.setTimeout(() => toast.remove(), 1800);
}

function resetSample() {
  state.candidates = structuredClone(sampleCandidates);
  state.tickets = [];
  state.confirmed = false;
  renderCandidates();
  renderPlan();
  updateOddsStatus();
  saveState();
}

function bindEvents() {
  const settingsInputs = [
    els.bankroll,
    els.unitStake,
    els.maxTickets,
    els.coldFloor,
    els.captureTime,
    els.strategy
  ];

  settingsInputs.forEach((input) => {
    input.addEventListener("input", () => {
      readSettings();
      saveState();
    });
    input.addEventListener("change", () => {
      readSettings();
      saveState();
    });
  });

  els.confirmOdds.addEventListener("click", () => {
    readSettings();
    state.confirmed = true;
    updateOddsStatus();
    saveState();
    showToast("盘口已确认");
  });

  els.syncOdds.addEventListener("click", syncOfficialOdds);

  els.generatePlan.addEventListener("click", () => {
    if (!state.confirmed) showToast("盘口还未确认，已先按当前录入生成");
    generatePlan();
  });

  els.copyAll.addEventListener("click", () => {
    copyText(`${bossBoardText()}\n\n${profitBoardText()}`);
  });

  document.querySelectorAll("[data-copy-target]").forEach((button) => {
    button.addEventListener("click", () => {
      const target = document.querySelector(`#${button.dataset.copyTarget}`);
      copyText(target.textContent);
    });
  });

  els.loadSample.addEventListener("click", resetSample);
  els.addCandidate.addEventListener("click", addCandidate);
  els.clearCandidates.addEventListener("click", () => {
    state.candidates = [];
    state.tickets = [];
    renderCandidates();
    renderPlan();
    saveState();
  });

  els.candidateTable.addEventListener("input", updateCandidate);
  els.candidateTable.addEventListener("change", updateCandidate);
  els.candidateTable.addEventListener("click", (event) => {
    if (event.target.dataset.action !== "delete") return;
    deleteCandidate(event.target.closest(".candidate-row").dataset.id);
  });

  els.actualReturn.addEventListener("input", updateReview);
  els.reviewNote.addEventListener("input", updateReview);
}

applyStateToInputs();
renderCandidates();
renderPlan();
bindEvents();
