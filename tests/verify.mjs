import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createInitialProgress,
  reviewCard,
  isDue,
  previewIntervals,
  recordMistake,
  recordMistakeCorrect,
} from "../js/srs.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

// 1. Validate built-in vocab bank (6,000+ requirement)
const vocab = JSON.parse(fs.readFileSync(path.join(root, "data/vocab-core.json"), "utf8"));
assert.ok(Array.isArray(vocab) && vocab.length >= 6000, `Expected >= 6000 built-in vocab items, got ${vocab.length}`);
const categories = new Map();
const vocabIds = new Set();
for (const v of vocab) {
  assert.ok(v.id && v.word && v.meaning && v.category, `Missing fields on ${v.id}`);
  assert.ok(!vocabIds.has(v.id), `Duplicate vocab id ${v.id}`);
  vocabIds.add(v.id);
  categories.set(v.category, (categories.get(v.category) || 0) + 1);
}
assert.ok(categories.size >= 10, `Expected >= 10 categories, got ${categories.size}`);

// 2. Validate built-in grammar bank
const grammar = JSON.parse(fs.readFileSync(path.join(root, "data/grammar-bank.json"), "utf8"));
assert.ok(Array.isArray(grammar) && grammar.length >= 30, "Expected at least 30 grammar items");
for (const g of grammar) {
  assert.ok(g.id && g.prompt && Array.isArray(g.options) && g.options.length === 4, `Invalid grammar ${g.id}`);
  assert.ok(g.answer >= 0 && g.answer <= 3, `Invalid answer index on ${g.id}`);
  assert.ok(g.explanation && g.tag && g.level, `Missing metadata on ${g.id}`);
}

// 3. Validate extracted personal pack (local-data/personal-pack.json)
const personalPath = path.join(root, "local-data/personal-pack.json");
assert.ok(fs.existsSync(personalPath), "Expected local-data/personal-pack.json to exist");
const personal = JSON.parse(fs.readFileSync(personalPath, "utf8"));
assert.ok(Array.isArray(personal.vocab) && personal.vocab.length > 1000, "Expected >1000 extracted personal items");

// 4. Validate SM-2 SRS progression
const t0 = 1_700_000_000_000;
let card = createInitialProgress("core-501");
assert.equal(isDue(card, t0), true);
card = reviewCard(card, 2, t0); // Good #1 -> 1 day
assert.equal(card.reps, 1);
assert.equal(card.interval, 1);
assert.equal(isDue(card, t0 + 1000), false);
card = reviewCard(card, 2, t0); // Good #2 -> 6 days
assert.equal(card.interval, 6);
card = reviewCard(card, 2, t0); // Good #3 -> round(6 * 2.5) = 15 days
assert.equal(card.interval, 15);
card = reviewCard(card, 0, t0); // Again -> reset reps=0, lapses=1, interval=1
assert.equal(card.reps, 0);
assert.equal(card.lapses, 1);
assert.equal(card.interval, 1);
const previews = previewIntervals(createInitialProgress("x"));
assert.equal(previews.length, 4);

// 5. Validate Mistake Notebook graduation rule (2 consecutive passes)
let m = recordMistake(null, { key: "vocab:core-501", type: "vocab", itemId: "core-501", label: "schedule", detail: "行程表" }, t0);
assert.equal(m.wrongCount, 1);
assert.equal(m.streak, 0);
let step1 = recordMistakeCorrect(m, t0 + 1000);
assert.equal(step1.graduated, false);
assert.equal(step1.record.streak, 1);
let step2 = recordMistakeCorrect(step1.record, t0 + 2000);
assert.equal(step2.graduated, true);
assert.equal(step2.record, null);

// 6. Validate Service Worker precache asset list all exist on disk
const swText = fs.readFileSync(path.join(root, "sw.js"), "utf8");
const assetMatches = [...swText.matchAll(/"\.\/([^"]+)"/g)].map((m) => m[1]);
assert.ok(assetMatches.length >= 10, "Expected precache assets in sw.js");
for (const rel of assetMatches) {
  assert.ok(fs.existsSync(path.join(root, rel)), `SW precache asset missing: ${rel}`);
}

console.log("✅ ALL CHECKS PASSED:", {
  builtinVocab: vocab.length,
  categoriesCount: categories.size,
  grammarQuestions: grammar.length,
  personalExtracted: personal.vocab.length,
  swAssetsVerified: assetMatches.length,
});
