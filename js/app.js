import {
  getAllPersonalVocab,
  replacePersonalVocab,
  getAllProgress,
  saveProgress,
  getAllMistakes,
  putMistake,
  deleteMistake,
  getMeta,
  setMeta,
  bumpDailyStats,
  exportBackup,
  importBackup,
} from "./db.js";
import {
  reviewCard,
  isDue,
  previewIntervals,
  recordMistake,
  recordMistakeCorrect,
} from "./srs.js";
import { speak, stopSpeaking, getVoiceSummary, getEnglishVoices } from "./tts.js";

const RATES = [0.7, 0.85, 1.0, 1.15];

const state = {
  builtinVocab: [],
  personalVocab: [],
  grammarBank: [],
  progressMap: new Map(),
  mistakes: [],
  mistakeFilter: "all",
  settings: {
    theme: "dark",
    accent: "en-US",
    rate: 1.0,
    voiceURI: "system",
  },
  vocabSource: "all",
  vocabCategory: "all",
  vocabQueue: [],
  currentCard: null,
  cardRevealed: false,
  listenMode: "meaning",
  listenRound: [],
  listenIdx: 0,
  listenScore: 0,
  listenAnswered: false,
  gramRound: [],
  gramIdx: 0,
  gramScore: 0,
  gramAnswered: false,
  drillQueue: [],
  drillIdx: 0,
};

const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2200);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getAllVocab() {
  return [...state.personalVocab, ...state.builtinVocab];
}

function getSourceVocab() {
  if (state.vocabSource === "personal") return state.personalVocab;
  if (state.vocabSource === "builtin") return state.builtinVocab;
  return getAllVocab();
}

function getFilteredVocab() {
  return getSourceVocab().filter((item) => {
    if (state.vocabCategory !== "all" && (item.category || "多益綜合") !== state.vocabCategory) {
      return false;
    }
    return true;
  });
}

function populateCategoryOptions() {
  const select = $("select-vocab-category");
  if (!select) return;
  const counts = new Map();
  for (const item of getSourceVocab()) {
    const cat = item.category || "多益綜合";
    counts.set(cat, (counts.get(cat) || 0) + 1);
  }
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  const prev = state.vocabCategory;
  select.innerHTML = `<option value="all">全部分類 (${getSourceVocab().length})</option>`;
  for (const [cat, cnt] of sorted) {
    const opt = document.createElement("option");
    opt.value = cat;
    opt.textContent = `${cat} (${cnt})`;
    select.appendChild(opt);
  }
  if (prev !== "all" && counts.has(prev)) {
    select.value = prev;
  } else {
    state.vocabCategory = "all";
    select.value = "all";
  }
}

/* ==================== Service Worker ==================== */
function registerSW() {
  const badge = $("offline-badge");
  const dot = $("offline-dot");
  if (!("serviceWorker" in navigator)) {
    badge.textContent = "不支援離線";
    return;
  }
  navigator.serviceWorker
    .register("./sw.js")
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      badge.textContent = "離線就緒";
      dot.className = "status-dot dot-ok";
    })
    .catch(() => {
      badge.textContent = "預覽模式";
      dot.className = "status-dot dot-warn";
    });
}

/* ==================== Header & Theme ==================== */
async function renderDailySummary() {
  const today = new Date().toISOString().slice(0, 10);
  const stats = (await getMeta("dailyStats", {})) || {};
  const d = stats[today] || { reviewed: 0, grammarDone: 0, listeningDone: 0 };
  const total = (d.reviewed || 0) + (d.grammarDone || 0) + (d.listeningDone || 0);
  $("daily-summary").textContent = `今日 ${total}`;
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  $("btn-toggle-theme").textContent = theme === "dark" ? "淺色模式" : "深色模式";
}

function speakWithSettings(text, isSentence = false) {
  return speak(text, {
    accent: state.settings.accent,
    rate: state.settings.rate,
    voiceURI: state.settings.voiceURI,
    isSentence,
  });
}

function populateVoiceOptions() {
  const select = $("select-voice");
  if (!select) return;
  const voices = getEnglishVoices();
  select.innerHTML = `
    <option value="system">跟隨 iPhone 系統預設（套用 Zoe 等已勾選語音）</option>
    <option value="auto">自動從網頁清單選最佳</option>
  `;
  for (const v of voices) {
    const opt = document.createElement("option");
    opt.value = v.voiceURI;
    const isHigh = /premium|enhanced|高音質|增強|siri/i.test(v.name);
    opt.textContent = `${isHigh ? "⭐ " : ""}${v.name} (${v.lang})`;
    select.appendChild(opt);
  }
  select.value = state.settings.voiceURI || "system";
  const vs = getVoiceSummary(state.settings.accent, state.settings.voiceURI);
  $("active-voice-label").textContent = `目前語音：${vs.activeName}`;
  $("voice-diag").textContent = vs.supported
    ? `網頁可見 ${vs.totalEnglish} 個英文語音（iOS 會隱藏部分已下載的高音質語音，建議選「跟隨系統預設」）`
    : "此瀏覽器不支援語音朗讀";
}

function syncAudioPills() {
  $("btn-toggle-accent").textContent = state.settings.accent === "en-GB" ? "UK" : "US";
  $("btn-cycle-rate").textContent = `${state.settings.rate}x`;
  if ($("active-voice-label")) {
    const vs = getVoiceSummary(state.settings.accent, state.settings.voiceURI);
    $("active-voice-label").textContent = `目前語音：${vs.activeName}`;
  }
}

/* ==================== TAB 1: Flashcards (SRS) ==================== */
function buildVocabQueue() {
  const pool = getFilteredVocab();
  const now = Date.now();
  const due = [];
  const upcoming = [];

  for (const item of pool) {
    if (isDue(state.progressMap.get(item.id), now)) due.push(item);
    else upcoming.push(item);
  }

  state.vocabQueue = due.length ? shuffle(due) : shuffle(upcoming);
  state.currentCard = state.vocabQueue[0] || null;
  state.cardRevealed = false;
  renderFlashcard(due.length, pool.length);
}

function renderFlashcard(dueCount = null, totalPool = null) {
  const pool = getFilteredVocab();
  const total = totalPool ?? pool.length;
  const due =
    dueCount ?? pool.filter((x) => isDue(state.progressMap.get(x.id))).length;

  $("vocab-queue-info").textContent = `待複習 ${due} / ${total}`;

  const card = state.currentCard;
  if (!card) {
    $("fc-meta-text").textContent = "";
    $("fc-word").textContent =
      state.vocabSource === "personal" ? "尚未匯入講義" : "無符合單字";
    $("fc-pos").textContent =
      state.vocabSource === "personal" ? "請點右上角 ⚙️ 匯入 personal-pack.json" : "";
    $("fc-tap-hint").classList.add("hidden");
    $("fc-back").classList.add("hidden");
    $("fc-rate-wrap").classList.add("hidden");
    return;
  }

  const srcTag = card.source === "personal" ? "講義" : "擴充";
  $("fc-meta-text").textContent = `${card.category || "多益綜合"} · ${srcTag}`;
  $("fc-word").textContent = card.word;
  $("fc-pos").textContent = card.pos || "";
  $("fc-meaning").textContent = card.meaning;

  if (card.synonyms && card.synonyms.length) {
    $("fc-synonyms-wrap").classList.remove("hidden");
    $("fc-synonyms").innerHTML = card.synonyms
      .map((s) => `<span class="syn-chip">${escapeHtml(s)}</span>`)
      .join("");
  } else {
    $("fc-synonyms-wrap").classList.add("hidden");
  }

  if (card.example) {
    $("fc-example-wrap").classList.remove("hidden");
    $("fc-example-en").textContent = card.example;
    $("fc-example-zh").textContent = card.exampleZh || "";
  } else {
    $("fc-example-wrap").classList.add("hidden");
  }

  const labels = previewIntervals(state.progressMap.get(card.id));
  labels.forEach((lbl, idx) => {
    $(`iv-${idx}`).textContent = idx === 0 ? "重出" : lbl;
  });

  if (state.cardRevealed) {
    $("fc-back").classList.remove("hidden");
    $("fc-tap-hint").classList.add("hidden");
    $("fc-rate-wrap").classList.remove("hidden");
  } else {
    $("fc-back").classList.add("hidden");
    $("fc-tap-hint").classList.remove("hidden");
    $("fc-rate-wrap").classList.add("hidden");
  }
}

function revealCard() {
  if (!state.currentCard || state.cardRevealed) return;
  state.cardRevealed = true;
  renderFlashcard();
}

async function handleRateCard(rating) {
  const card = state.currentCard;
  if (!card) return;

  const prev = state.progressMap.get(card.id);
  const next = reviewCard(
    prev
      ? { ...prev }
      : { id: card.id, reps: 0, interval: 0, ease: 2.5, lapses: 0, nextReviewAt: 0, lastReviewAt: 0 },
    rating
  );
  next.id = card.id;
  state.progressMap.set(card.id, next);
  await saveProgress(next);
  await bumpDailyStats("reviewed", 1);

  state.vocabQueue.shift();
  if (rating === 0) {
    const key = `vocab:${card.id}`;
    const existing = state.mistakes.find((m) => m.key === key);
    const posPrefix = card.pos ? `(${card.pos}) ` : "";
    await putMistake(
      recordMistake(existing, {
        key,
        type: "vocab",
        itemId: card.id,
        label: card.word,
        detail: `${posPrefix}${card.meaning}`,
      })
    );
    state.mistakes = await getAllMistakes();
    renderMistakeHub();
    state.vocabQueue.splice(Math.min(3, state.vocabQueue.length), 0, card);
    showToast("已收入錯題本");
  }

  if (state.vocabQueue.length === 0) {
    showToast("本輪複習完成！");
    buildVocabQueue();
  } else {
    state.currentCard = state.vocabQueue[0];
    state.cardRevealed = false;
    renderFlashcard();
  }
  await renderDailySummary();
}

/* ==================== TAB 2: Listening ==================== */
function startListeningRound() {
  const pool = getAllVocab();
  if (pool.length < 4) return;
  state.listenRound = shuffle(pool).slice(0, 10);
  state.listenIdx = 0;
  state.listenScore = 0;
  state.listenAnswered = false;
  renderListeningQuestion();
}

function renderListeningQuestion() {
  const total = state.listenRound.length;
  if (state.listenIdx >= total) {
    $("listen-progress").textContent = "完成";
    $("listen-score").textContent = `${state.listenScore} / ${total}`;
    $("listen-options").innerHTML = "";
    $("listen-result-bar").classList.remove("hidden");
    $("listen-feedback").innerHTML = `<strong>本回合完成！</strong> 答對 ${state.listenScore} / ${total} 題。`;
    $("btn-listen-next").textContent = "再練 10 題";
    return;
  }

  const target = state.listenRound[state.listenIdx];
  $("listen-progress").textContent = `${state.listenIdx + 1} / ${total}`;
  $("listen-score").textContent = `得分 ${state.listenScore}`;
  $("listen-result-bar").classList.add("hidden");
  $("btn-listen-next").textContent = "下一題";
  state.listenAnswered = false;

  const others = shuffle(getAllVocab().filter((x) => x.id !== target.id)).slice(0, 3);
  const choices = shuffle([target, ...others]);

  const container = $("listen-options");
  container.innerHTML = "";
  choices.forEach((choice) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "opt-btn";
    btn.textContent = state.listenMode === "meaning" ? choice.meaning : choice.word;
    btn.addEventListener("click", () => handleListeningAnswer(btn, choice, target));
    container.appendChild(btn);
  });
}

async function handleListeningAnswer(clickedBtn, choice, target) {
  if (state.listenAnswered) return;
  state.listenAnswered = true;
  const isCorrect = choice.id === target.id;

  const matchText = state.listenMode === "meaning" ? target.meaning : target.word;
  $("listen-options").querySelectorAll(".opt-btn").forEach((b) => {
    if (b.textContent === matchText) b.classList.add("correct");
  });

  const posPrefix = target.pos ? `(${target.pos}) ` : "";
  if (isCorrect) {
    state.listenScore += 1;
  } else {
    clickedBtn.classList.add("wrong");
    const key = `listening:${target.id}`;
    const existing = state.mistakes.find((m) => m.key === key);
    await putMistake(
      recordMistake(existing, {
        key,
        type: "listening",
        itemId: target.id,
        label: target.word,
        detail: `${posPrefix}${target.meaning}`,
      })
    );
    state.mistakes = await getAllMistakes();
    renderMistakeHub();
  }

  await bumpDailyStats("listeningDone", 1);
  await renderDailySummary();

  const posHtml = target.pos ? `<span class="pos-tag">${escapeHtml(target.pos)}</span>` : "";
  $("listen-feedback").innerHTML = `
    <strong>${isCorrect ? "✓ 正確" : "✕ 答錯（已收錯題本）"}</strong><br/>
    <strong>${escapeHtml(target.word)}</strong> ${posHtml} ${escapeHtml(target.meaning)}
  `;
  $("listen-result-bar").classList.remove("hidden");
}

/* ==================== TAB 3: Grammar ==================== */
function startGrammarRound() {
  const pool = state.grammarBank;
  state.gramRound = shuffle(pool).slice(0, Math.min(5, pool.length));
  state.gramIdx = 0;
  state.gramScore = 0;
  state.gramAnswered = false;
  renderGrammarQuestion();
}

function renderGrammarQuestion() {
  const total = state.gramRound.length;
  if (state.gramIdx >= total) {
    $("gram-progress").textContent = "完成";
    $("gram-meta-text").textContent = "文法快刷";
    $("gram-prompt").textContent = `本回合答對 ${state.gramScore} / ${total} 題`;
    $("gram-options").innerHTML = "";
    $("gram-result-bar").classList.remove("hidden");
    $("gram-feedback").innerHTML = "準備好就可以開始下一組 5 題快刷！";
    $("btn-gram-next").textContent = "再刷 5 題";
    return;
  }

  const q = state.gramRound[state.gramIdx];
  $("gram-progress").textContent = `${state.gramIdx + 1} / ${total}`;
  $("gram-meta-text").textContent = `${q.part} · ${q.tag}`;
  $("gram-prompt").textContent = q.prompt;
  $("gram-result-bar").classList.add("hidden");
  $("btn-gram-next").textContent = "下一題";
  state.gramAnswered = false;

  const letters = ["A", "B", "C", "D"];
  const container = $("gram-options");
  container.innerHTML = "";
  q.options.forEach((opt, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "opt-btn";
    btn.textContent = `(${letters[idx]}) ${opt}`;
    btn.addEventListener("click", () => handleGrammarAnswer(btn, idx, q));
    container.appendChild(btn);
  });
}

async function handleGrammarAnswer(clickedBtn, idx, q) {
  if (state.gramAnswered) return;
  state.gramAnswered = true;
  const isCorrect = idx === q.answer;
  const buttons = $("gram-options").querySelectorAll(".opt-btn");
  buttons[q.answer]?.classList.add("correct");

  if (isCorrect) {
    state.gramScore += 1;
  } else {
    clickedBtn.classList.add("wrong");
    const key = `grammar:${q.id}`;
    const existing = state.mistakes.find((m) => m.key === key);
    await putMistake(
      recordMistake(existing, {
        key,
        type: "grammar",
        itemId: q.id,
        label: `[${q.tag}] ${q.prompt.slice(0, 36)}...`,
        detail: `正解：${q.options[q.answer]}｜${q.explanation}`,
      })
    );
    state.mistakes = await getAllMistakes();
    renderMistakeHub();
  }

  await bumpDailyStats("grammarDone", 1);
  await renderDailySummary();

  $("gram-feedback").innerHTML = `
    <strong>${isCorrect ? "✓ 正確" : "✕ 答錯（已收錯題本）"}</strong><br/>
    ${escapeHtml(q.explanation)}
  `;
  $("gram-result-bar").classList.remove("hidden");
}

/* ==================== TAB 4: Pure Mistake Notebook ==================== */
function getFilteredMistakes() {
  if (state.mistakeFilter === "all") return state.mistakes;
  return state.mistakes.filter((m) => m.type === state.mistakeFilter);
}

function renderMistakeHub() {
  const totalCount = state.mistakes.length;
  const filtered = getFilteredMistakes();
  $("mistake-count-badge").textContent = `${filtered.length} 題`;
  $("btn-start-mistake-drill").disabled = filtered.length === 0;

  // Live red badge on bottom nav tab
  const navDot = $("nav-mistake-dot");
  if (totalCount > 0) {
    navDot.textContent = totalCount > 99 ? "99+" : String(totalCount);
    navDot.classList.remove("hidden");
  } else {
    navDot.classList.add("hidden");
  }

  const list = $("mistake-list");
  if (!filtered.length) {
    list.innerHTML = `<li class="mistake-item"><span class="mistake-meta">${
      totalCount === 0 ? "目前沒有待克服的錯題，答錯時會自動收錄到這裡。" : "此分類目前沒有錯題。"
    }</span></li>`;
    return;
  }

  const typeLabel = { vocab: "單字", listening: "聽力", grammar: "文法" };
  list.innerHTML = "";
  filtered.forEach((m) => {
    const li = document.createElement("li");
    li.className = "mistake-item";
    li.innerHTML = `
      <div class="mistake-body">
        <div class="mistake-title">
          <span class="count-pill">${typeLabel[m.type] || m.type}</span>
          <strong>${escapeHtml(m.label)}</strong>
        </div>
        <div class="mistake-meta">${escapeHtml(m.detail)}</div>
      </div>
      <div class="mistake-actions">
        ${m.type !== "grammar" ? `<button class="icon-btn icon-btn-sm btn-m-speak" type="button" aria-label="發音">🔊</button>` : ""}
        <span class="count-pill">${m.streak || 0}/2</span>
        <button class="icon-btn icon-btn-sm btn-m-del" type="button" aria-label="移除錯題">✕</button>
      </div>
    `;
    const spk = li.querySelector(".btn-m-speak");
    if (spk) {
      spk.addEventListener("click", () => speakWithSettings(m.label, false));
    }
    li.querySelector(".btn-m-del").addEventListener("click", async () => {
      await deleteMistake(m.key);
      state.mistakes = await getAllMistakes();
      renderMistakeHub();
      showToast("已從錯題本移除");
    });
    list.appendChild(li);
  });
}

function startMistakeDrill() {
  const pool = getFilteredMistakes();
  if (!pool.length) return;
  state.drillQueue = shuffle(pool);
  state.drillIdx = 0;
  $("mistake-drill-box").classList.remove("hidden");
  renderDrillCard();
}

function renderDrillCard() {
  const box = $("mistake-drill-box");
  if (state.drillIdx >= state.drillQueue.length) {
    box.classList.add("hidden");
    showToast("錯題特訓完成！");
    return;
  }

  const m = state.drillQueue[state.drillIdx];
  box.innerHTML = `
    <div class="card-meta-line">
      <span>特訓 ${state.drillIdx + 1} / ${state.drillQueue.length}</span>
      <span>連對 ${m.streak || 0}/2 移出</span>
    </div>
    <div class="example-head">
      <strong style="font-size:1.08rem">${escapeHtml(m.label)}</strong>
      ${m.type !== "grammar" ? `<button id="btn-drill-speak" class="icon-btn icon-btn-sm" type="button">🔊</button>` : ""}
    </div>
    <div id="drill-answer" class="feedback-box hidden">${escapeHtml(m.detail)}</div>
    <button id="btn-drill-show" class="btn-secondary btn-full" type="button">查看解答</button>
    <div id="drill-judge" class="btn-row hidden">
      <button id="btn-drill-miss" class="btn-secondary" type="button">還不熟</button>
      <button id="btn-drill-pass" class="btn-primary" type="button">記住了</button>
    </div>
  `;

  if ($("btn-drill-speak")) {
    $("btn-drill-speak").addEventListener("click", () => speakWithSettings(m.label, false));
  }
  $("btn-drill-show").addEventListener("click", () => {
    $("drill-answer").classList.remove("hidden");
    $("btn-drill-show").classList.add("hidden");
    $("drill-judge").classList.remove("hidden");
  });
  $("btn-drill-miss").addEventListener("click", async () => {
    await putMistake({ ...m, streak: 0, wrongCount: (m.wrongCount || 1) + 1, updatedAt: Date.now() });
    state.mistakes = await getAllMistakes();
    renderMistakeHub();
    state.drillIdx += 1;
    renderDrillCard();
  });
  $("btn-drill-pass").addEventListener("click", async () => {
    const res = recordMistakeCorrect(m);
    if (res.graduated) {
      await deleteMistake(m.key);
      showToast(`已克服「${m.label}」`);
    } else {
      await putMistake(res.record);
    }
    state.mistakes = await getAllMistakes();
    renderMistakeHub();
    state.drillIdx += 1;
    renderDrillCard();
  });
}

async function renderPersonalPackStatus() {
  const info = await getMeta("personalPackInfo", null);
  const el = $("personal-pack-status");
  const optPersonal = $("select-vocab-source")?.querySelector('option[value="personal"]');
  const optBuiltin = $("select-vocab-source")?.querySelector('option[value="builtin"]');
  if (optBuiltin) {
    optBuiltin.textContent = `精選擴充 (${state.builtinVocab.length})`;
  }
  if (info && info.count) {
    el.textContent = `已匯入 ${info.count} 詞`;
    if (optPersonal) optPersonal.textContent = `我的講義 (${info.count})`;
  } else {
    el.textContent = "尚未匯入";
    if (optPersonal) optPersonal.textContent = "我的講義 (未匯入)";
  }
}

/* ==================== Settings Modal ==================== */
function openSettingsModal() {
  populateVoiceOptions();
  $("settings-modal").classList.remove("hidden");
}

function closeSettingsModal() {
  $("settings-modal").classList.add("hidden");
}

/* ==================== Event Bindings ==================== */
function bindEvents() {
  // Settings modal
  $("btn-open-settings").addEventListener("click", openSettingsModal);
  $("btn-close-settings").addEventListener("click", closeSettingsModal);
  $("settings-modal").addEventListener("click", (e) => {
    if (e.target === $("settings-modal")) closeSettingsModal();
  });

  // Bottom tabs
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      stopSpeaking();
      const tab = btn.dataset.tab;
      document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
      $(`view-${tab}`).classList.add("active");

      if (tab === "listening" && state.listenRound.length === 0) startListeningRound();
      if (tab === "grammar" && state.gramRound.length === 0) startGrammarRound();
    });
  });

  // Vocab controls
  $("select-vocab-source").addEventListener("change", (e) => {
    state.vocabSource = e.target.value;
    populateCategoryOptions();
    buildVocabQueue();
  });

  $("select-vocab-category").addEventListener("change", (e) => {
    state.vocabCategory = e.target.value;
    buildVocabQueue();
  });

  $("flashcard-stage").addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    revealCard();
  });

  $("btn-speak-word").addEventListener("click", (e) => {
    e.stopPropagation();
    if (state.currentCard) {
      speakWithSettings(state.currentCard.word, false);
    }
  });

  $("btn-speak-example").addEventListener("click", (e) => {
    e.stopPropagation();
    if (state.currentCard?.example) {
      speakWithSettings(state.currentCard.example, true);
    }
  });

  $("fc-rate-wrap").addEventListener("click", (e) => {
    const btn = e.target.closest(".rate-btn");
    if (!btn) return;
    handleRateCard(Number(btn.dataset.rating));
  });

  // Listening controls
  $("listen-mode-chips").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    $("listen-mode-chips").querySelectorAll(".seg-btn").forEach((c) => c.classList.remove("active"));
    btn.classList.add("active");
    state.listenMode = btn.dataset.lmode;
    startListeningRound();
  });

  $("btn-toggle-accent").addEventListener("click", async () => {
    state.settings.accent = state.settings.accent === "en-US" ? "en-GB" : "en-US";
    syncAudioPills();
    await setMeta("settings", state.settings);
    showToast(state.settings.accent === "en-GB" ? "已切換英式發音 (UK)" : "已切換美式發音 (US)");
  });

  $("btn-cycle-rate").addEventListener("click", async () => {
    const idx = RATES.indexOf(state.settings.rate);
    state.settings.rate = RATES[(idx + 1) % RATES.length];
    syncAudioPills();
    await setMeta("settings", state.settings);
    showToast(`語速已設為 ${state.settings.rate}x`);
  });

  $("btn-listen-play").addEventListener("click", () => {
    const item = state.listenRound[state.listenIdx];
    if (item) speakWithSettings(item.word, false);
  });

  $("btn-listen-next").addEventListener("click", () => {
    if (state.listenIdx >= state.listenRound.length) startListeningRound();
    else {
      state.listenIdx += 1;
      renderListeningQuestion();
    }
  });

  // Grammar controls
  $("btn-gram-next").addEventListener("click", () => {
    if (state.gramIdx >= state.gramRound.length) startGrammarRound();
    else {
      state.gramIdx += 1;
      renderGrammarQuestion();
    }
  });

  // Mistake filters & drill
  $("mistake-filter-chips").addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    $("mistake-filter-chips").querySelectorAll(".seg-btn").forEach((c) => c.classList.remove("active"));
    btn.classList.add("active");
    state.mistakeFilter = btn.dataset.mtype;
    $("mistake-drill-box").classList.add("hidden");
    renderMistakeHub();
  });

  $("btn-start-mistake-drill").addEventListener("click", startMistakeDrill);

  // Settings actions
  $("input-import-pack").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const list = Array.isArray(parsed) ? parsed : parsed.vocab;
      if (!Array.isArray(list) || list.length === 0) throw new Error("無有效詞彙");
      const count = await replacePersonalVocab(list, parsed);
      state.personalVocab = await getAllPersonalVocab();
      await renderPersonalPackStatus();
      populateCategoryOptions();
      buildVocabQueue();
      showToast(`已匯入 ${count} 筆講義單字`);
    } catch (err) {
      showToast(`匯入失敗：${err.message}`);
    } finally {
      e.target.value = "";
    }
  });

  $("select-voice").addEventListener("change", async (e) => {
    state.settings.voiceURI = e.target.value;
    await setMeta("settings", state.settings);
    syncAudioPills();
    showToast("已更新朗讀語音");
  });

  $("btn-test-voice").addEventListener("click", () => {
    speakWithSettings(
      "The meeting will be followed by a brief networking reception.",
      true
    );
  });

  $("btn-toggle-theme").addEventListener("click", async () => {
    state.settings.theme = state.settings.theme === "dark" ? "light" : "dark";
    applyTheme(state.settings.theme);
    await setMeta("settings", state.settings);
  });

  $("btn-export-backup").addEventListener("click", async () => {
    const data = await exportBackup();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `camp-english-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("已匯出進度");
  });

  $("input-import-backup").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await importBackup(JSON.parse(await file.text()));
      await loadLocalState();
      populateCategoryOptions();
      buildVocabQueue();
      renderMistakeHub();
      await renderPersonalPackStatus();
      await renderDailySummary();
      showToast("已還原進度");
    } catch (err) {
      showToast(`還原失敗：${err.message}`);
    } finally {
      e.target.value = "";
    }
  });
}

async function loadLocalState() {
  const [personalVocab, progressMap, mistakes, savedSettings] = await Promise.all([
    getAllPersonalVocab(),
    getAllProgress(),
    getAllMistakes(),
    getMeta("settings", null),
  ]);
  state.personalVocab = personalVocab || [];
  state.progressMap = progressMap || new Map();
  state.mistakes = mistakes || [];
  if (savedSettings) state.settings = { ...state.settings, ...savedSettings };
  applyTheme(state.settings.theme);
  syncAudioPills();
}

async function init() {
  registerSW();
  bindEvents();

  const [vocabRes, gramRes] = await Promise.all([
    fetch("./data/vocab-core.json").then((r) => r.json()),
    fetch("./data/grammar-bank.json").then((r) => r.json()),
  ]);
  state.builtinVocab = vocabRes;
  state.grammarBank = gramRes;

  await loadLocalState();
  await renderDailySummary();
  await renderPersonalPackStatus();
  populateCategoryOptions();
  renderMistakeHub();
  buildVocabQueue();

  populateVoiceOptions();
  setTimeout(populateVoiceOptions, 600);
  if ("speechSynthesis" in window) {
    window.speechSynthesis.addEventListener?.("voiceschanged", populateVoiceOptions);
  }
}

init();
