/**
 * tts.js - iOS Safari Offline-Friendly Web Speech API Wrapper
 * Voice modes (voiceURI):
 *   - "system" (default on iOS): Do NOT set utter.voice; only set utter.lang so iOS uses
 *     the user's checked system default voice in Settings > Accessibility > Read & Speak
 *     (even when WebKit anti-fingerprinting hides downloaded Premium/Enhanced voices from getVoices()).
 *   - "auto": Pick highest-scoring visible voice from getVoices().
 *   - "<specific voiceURI>": Use that explicit voice.
 */

let cachedVoices = [];
// Keep module-level reference to prevent WebKit GC cutting off sentences mid-utterance
let activeUtterance = null;

const NOVELTY_VOICES = new Set([
  "albert", "bad news", "bahh", "bells", "boing", "bubbles", "cellos",
  "eddy", "flo", "fred", "good news", "grandma", "grandpa", "jester",
  "junior", "kathy", "organ", "ralph", "reed", "rocko", "sandy",
  "shelley", "superstar", "trinoids", "whisper", "wobble", "zarvox",
]);

const NATURAL_US = ["zoe", "ava", "evan", "nathan", "nicky", "aaron", "allison", "samantha", "alex"];
const NATURAL_GB = ["jamie", "serena", "stephanie", "martha", "arthur", "oliver", "kate", "daniel"];

export function refreshVoices() {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  cachedVoices = window.speechSynthesis.getVoices() || [];
  return cachedVoices;
}

if (typeof window !== "undefined" && "speechSynthesis" in window) {
  refreshVoices();
  window.speechSynthesis.onvoiceschanged = () => {
    refreshVoices();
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

  if (lang === targetAccent) score += 60;
  else if (lang.startsWith("en-")) score += 10;
  else return -500;

  if (voice.localService) score += 25;

  if (name.includes("premium") || name.includes("高音質") || name.includes("neural") || name.includes("natural")) {
    score += 140;
  } else if (name.includes("enhanced") || name.includes("增強")) {
    score += 95;
  } else if (name.includes("siri")) {
    score += 75;
  }

  const list = targetAccent === "en-gb" ? NATURAL_GB : NATURAL_US;
  const idx = list.findIndex((n) => name.includes(n));
  if (idx !== -1) {
    score += Math.max(10, 40 - idx * 3);
  }

  return score;
}

export function getEnglishVoices() {
  const voices = refreshVoices();
  return voices
    .filter((v) => v.lang.toLowerCase().startsWith("en") && !isNovelty(v))
    .sort((a, b) => scoreVoice(b, "en-us") - scoreVoice(a, "en-us"));
}

export function pickBestVoice(accent = "en-US", voiceURI = "system") {
  if (!voiceURI || voiceURI === "system") return null;
  const voices = refreshVoices();
  if (!voices.length) return null;

  if (voiceURI !== "auto") {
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

export function speak(text, { accent = "en-US", rate = 0.95, voiceURI = "system", isSentence = false } = {}) {
  if (!isTtsSupported() || !text) return false;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();

    const cleaned = String(text).trim();
    const utter = new SpeechSynthesisUtterance(cleaned);
    utter.lang = accent;

    const baseRate = Number(rate) || 0.95;
    const effectiveRate = isSentence ? Math.max(0.65, baseRate * 0.94) : baseRate;
    utter.rate = Math.min(1.35, Math.max(0.55, effectiveRate));
    utter.pitch = 1.0;

    // Only assign utter.voice if user is NOT in "system" pass-through mode
    const voice = pickBestVoice(accent, voiceURI);
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    }

    activeUtterance = utter;
    utter.onend = () => {
      if (activeUtterance === utter) activeUtterance = null;
    };
    utter.onerror = () => {
      if (activeUtterance === utter) activeUtterance = null;
    };

    synth.speak(utter);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking() {
  if (isTtsSupported()) {
    window.speechSynthesis.cancel();
    activeUtterance = null;
  }
}

export function getVoiceSummary(accent = "en-US", voiceURI = "system") {
  const enVoices = getEnglishVoices();
  const offlineCount = enVoices.filter((v) => v.localService).length;
  if (!voiceURI || voiceURI === "system") {
    return {
      supported: isTtsSupported(),
      totalEnglish: enVoices.length,
      offlineEnglish: offlineCount,
      activeName: `跟隨系統預設 (${accent})`,
    };
  }
  const active = pickBestVoice(accent, voiceURI);
  return {
    supported: isTtsSupported(),
    totalEnglish: enVoices.length,
    offlineEnglish: offlineCount,
    activeName: active ? `${active.name} (${active.lang})` : `系統預設 (${accent})`,
  };
}
