/**
 * db.js - Offline IndexedDB wrapper for Camp English PWA
 * Stores:
 *   - personalVocab: imported user handouts (never uploaded to public GitHub)
 *   - srsProgress:   SM-2 state per vocab id
 *   - mistakes:      wrong answers across vocab / listening / grammar
 *   - meta:          settings, daily stats, pack info
 */

const DB_NAME = "camp-english-db";
const DB_VERSION = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains("personalVocab")) {
        db.createObjectStore("personalVocab", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("srsProgress")) {
        db.createObjectStore("srsProgress", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("mistakes")) {
        db.createObjectStore("mistakes", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(storeName, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    try {
      result = fn(store);
    } catch (err) {
      reject(err);
      return;
    }
    tx.oncomplete = () => {
      resolve(result instanceof IDBRequest ? result.result : result);
      db.close();
    };
    tx.onerror = () => {
      reject(tx.error);
      db.close();
    };
  });
}

export async function getAllPersonalVocab() {
  return withStore("personalVocab", "readonly", (s) => s.getAll());
}

export async function replacePersonalVocab(items, packMeta = {}) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["personalVocab", "meta"], "readwrite");
    const vStore = tx.objectStore("personalVocab");
    vStore.clear();
    for (const item of items) {
      vStore.put({
        ...item,
        source: "personal",
        level: item.level || "700",
        synonyms: Array.isArray(item.synonyms) ? item.synonyms : [],
      });
    }
    tx.objectStore("meta").put({
      key: "personalPackInfo",
      value: {
        packName: packMeta.packName || "個人講義包",
        importedAt: new Date().toISOString(),
        count: items.length,
      },
    });
    tx.oncomplete = () => {
      db.close();
      resolve(items.length);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getAllProgress() {
  const list = await withStore("srsProgress", "readonly", (s) => s.getAll());
  const map = new Map();
  for (const item of list) map.set(item.id, item);
  return map;
}

export async function saveProgress(record) {
  return withStore("srsProgress", "readwrite", (s) => s.put(record));
}

export async function getAllMistakes() {
  const list = await withStore("mistakes", "readonly", (s) => s.getAll());
  return list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function putMistake(record) {
  return withStore("mistakes", "readwrite", (s) => s.put(record));
}

export async function deleteMistake(key) {
  return withStore("mistakes", "readwrite", (s) => s.delete(key));
}

export async function getMeta(key, fallback = null) {
  const row = await withStore("meta", "readonly", (s) => s.get(key));
  return row ? row.value : fallback;
}

export async function setMeta(key, value) {
  return withStore("meta", "readwrite", (s) => s.put({ key, value }));
}

export async function bumpDailyStats(field = "reviewed", delta = 1) {
  const today = new Date().toISOString().slice(0, 10);
  const stats = (await getMeta("dailyStats", {})) || {};
  if (!stats[today]) {
    stats[today] = { reviewed: 0, grammarDone: 0, listeningDone: 0 };
  }
  stats[today][field] = (stats[today][field] || 0) + delta;
  await setMeta("dailyStats", stats);
  return stats[today];
}

export async function exportBackup() {
  const [personalVocab, progressMap, mistakes, settings, dailyStats, personalPackInfo] =
    await Promise.all([
      getAllPersonalVocab(),
      getAllProgress(),
      getAllMistakes(),
      getMeta("settings", {}),
      getMeta("dailyStats", {}),
      getMeta("personalPackInfo", null),
    ]);

  return {
    backupVersion: 1,
    exportedAt: new Date().toISOString(),
    settings,
    dailyStats,
    personalPackInfo,
    personalVocab,
    srsProgress: Array.from(progressMap.values()),
    mistakes,
  };
}

export async function importBackup(data) {
  if (!data || typeof data !== "object") {
    throw new Error("無效的備份檔案格式");
  }
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      ["personalVocab", "srsProgress", "mistakes", "meta"],
      "readwrite"
    );

    if (Array.isArray(data.personalVocab)) {
      const s = tx.objectStore("personalVocab");
      s.clear();
      for (const item of data.personalVocab) s.put(item);
    }
    if (Array.isArray(data.srsProgress)) {
      const s = tx.objectStore("srsProgress");
      s.clear();
      for (const item of data.srsProgress) s.put(item);
    }
    if (Array.isArray(data.mistakes)) {
      const s = tx.objectStore("mistakes");
      s.clear();
      for (const item of data.mistakes) s.put(item);
    }
    const m = tx.objectStore("meta");
    if (data.settings) m.put({ key: "settings", value: data.settings });
    if (data.dailyStats) m.put({ key: "dailyStats", value: data.dailyStats });
    if (data.personalPackInfo) {
      m.put({ key: "personalPackInfo", value: data.personalPackInfo });
    }

    tx.oncomplete = () => {
      db.close();
      resolve(true);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
