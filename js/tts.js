/**
 * tts.js - iOS Safari Offline-Friendly Web Speech API Wrapper
 * Priorities:
 *   1. Explicit user-selected voiceURI (if saved in settings)
 *   2. Highest-naturalness local voice matching accent:
 *      Premium / Neural > Enhanced > Siri > Modern Apple voices > Compact fallback
 *   3. Excludes Apple novelty voices (Zarvox, Bubbles, Whisper, etc.)
 */

let cachedVoices = [];

const NOVELTY_VOICES = new Set([
  "albert", "bad news", "bahh", "bells", "boing", "bubbles", "cellos",
  "eddy", "flo", "fred", "good news", "grandma", "grandpa", "jester",
  "junior", "kathy", "organ", "ralph", "reed", "rocko", "sandy",
  "shelley", "superstar", "trinoids", "whisper", "wobble", "zarvox",
]);

const NATURAL_US = ["zoe", "ava", "evan", "nathan", "nicky", "aaron", "allison", "samantha", "alex"];
const NATURAL_GB = ["jamie", "serena", "stephanie", "martha", "arthur", "oliver", "kate", "daniel"];

function loadVoices() {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  cachedVoices = window.speechSynthesis.getVoices() || [];
  return cachedVoices;
}

if (typeof window !== "undefined" && "speechSynthesis" in window) {
  loadVoices();
  window.speechSynthesis.onvoiceschanged = () => {
    loadVoices();
  };
}

export function isTtsSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

function isNovelty(voice) {
  const base = voice.name.toLowerCase().split("(")[0].trim();
  return NOVELTY_VOICES.has(base);
}

function scoreVoice(voice, targetAccent) {
  if (isNovelty(voice)) return -1000;
  const lang = voice.lang.toLowerCase().replace("_", "-");
  const name = voice.name.toLowerCase();
  let score = 0;

  // Language match
  if (lang === targetAccent) score += 60;
  else if (lang.startsWith("en-")) score += 10;
  else return -500;

  // Offline localService preference
  if (voice.localService) score += 25;

  // Quality tier (biggest impact on sentence intonation!)
  if (name.includes("premium") || name.includes("高音質") || name.includes("neural") || name.includes("natural")) {
    score += 140;
  } else if (name.includes("enhanced") || name.includes("增強")) {
    score += 95;
  } else if (name.includes("siri")) {
    score += 75;
  }

  // Natural-sounding Apple voices
  const list = targetAccent === "en-gb" ? NATURAL_GB : NATURAL_US;
  const idx = list.findIndex((n) => name.includes(n));
  if (idx !== -1) {
    score += Math.max(10, 40 - idx * 3);
  }

  return score;
}

export function getEnglishVoices() {
  const voices = cachedVoices.length ? cachedVoices : loadVoices();
  return voices
    .filter((v) => v.lang.toLowerCase().startsWith("en") && !isNovelty(v))
    .sort((a, b) => scoreVoice(b, "en-us") - scoreVoice(a, "en-us"));
}

export function pickBestVoice(accent = "en-US", voiceURI = "") {
  const voices = cachedVoices.length ? cachedVoices : loadVoices();
  if (!voices.length) return null;

  if (voiceURI) {
    const manual = voices.find((v) => v.voiceURI === voiceURI);
    if (manual) return manual;
  }

  const target = accent.toLowerCase().replace("_", "-");
  let best = null;
  let bestScore = -9999;
  for (const v of voices) {
    const s = scoreVoice(v, target);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return best;
}

export function speak(text, { accent = "en-US", rate = 0.95, voiceURI = "", isSentence = false } = {}) {
  if (!isTtsSupported() || !text) return false;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();

    const cleaned = String(text).trim();
    const utter = new SpeechSynthesisUtterance(cleaned);
    utter.lang = accent;

    // Slightly gentler cadence for full sentences so iOS pauses naturally at punctuation
    const baseRate = Number(rate) || 0.95;
    const effectiveRate = isSentence ? Math.max(0.65, baseRate * 0.94) : baseRate;
    utter.rate = Math.min(1.35, Math.max(0.55, effectiveRate));
    utter.pitch = 1.0;

    const voice = pickBestVoice(accent, voiceURI);
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    }

    synth.speak(utter);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking() {
  if (isTtsSupported()) {
    window.speechSynthesis.cancel();
  }
}

export function getVoiceSummary(accent = "en-US", voiceURI = "") {
  const enVoices = getEnglishVoices();
  const offlineCount = enVoices.filter((v) => v.localService).length;
  const active = pickBestVoice(accent, voiceURI);
  return {
    supported: isTtsSupported(),
    totalEnglish: enVoices.length,
    offlineEnglish: offlineCount,
    activeName: active ? `${active.name} (${active.lang})` : "系統預設",
  };
}
