/**
 * tts.js - iOS Safari Offline-Friendly Web Speech API Wrapper
 * Key iOS Safari considerations:
 *   1. Always trigger speak() directly inside a user tap handler.
 *   2. Prefer localService voices (Samantha, Alex, Daniel, Karen, etc.) so it works 100% offline.
 *   3. Call cancel() before speaking to avoid stuck queues on iOS.
 */

let cachedVoices = [];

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

function pickBestVoice(accent = "en-US") {
  const voices = cachedVoices.length ? cachedVoices : loadVoices();
  if (!voices.length) return null;

  const target = accent.toLowerCase();
  const preferredNames =
    target === "en-gb"
      ? ["daniel", "serena", "martha", "arthur", "google uk"]
      : ["samantha", "alex", "ava", "allison", "nicky", "google us"];

  // 1. Local + exact lang + preferred Apple/system name
  for (const name of preferredNames) {
    const v = voices.find(
      (x) =>
        x.lang.toLowerCase().replace("_", "-") === target &&
        x.name.toLowerCase().includes(name)
    );
    if (v) return v;
  }

  // 2. Local + exact lang
  const localExact = voices.find(
    (x) => x.localService && x.lang.toLowerCase().replace("_", "-") === target
  );
  if (localExact) return localExact;

  // 3. Any exact lang
  const exact = voices.find((x) => x.lang.toLowerCase().replace("_", "-") === target);
  if (exact) return exact;

  // 4. Any English voice
  return voices.find((x) => x.lang.toLowerCase().startsWith("en")) || null;
}

export function speak(text, { accent = "en-US", rate = 0.95 } = {}) {
  if (!isTtsSupported() || !text) return false;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = accent;
    utter.rate = Math.min(1.4, Math.max(0.5, Number(rate) || 0.95));
    utter.pitch = 1.0;

    const voice = pickBestVoice(accent);
    if (voice) utter.voice = voice;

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

export function getVoiceSummary() {
  const voices = cachedVoices.length ? cachedVoices : loadVoices();
  const enVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
  const offlineCount = enVoices.filter((v) => v.localService).length;
  return {
    supported: isTtsSupported(),
    totalEnglish: enVoices.length,
    offlineEnglish: offlineCount,
  };
}
