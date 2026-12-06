#!/usr/bin/env python3
r"""
build_vocab_bank.py
Downloads the open-source Traditional Chinese TOEIC vocabulary dataset
(kknono668/toeic-vocab-tw, ~11,200+ entries with categories & bilingual examples),
cleans/deduplicates it, merges any existing curated synonyms, and writes a compact
offline-ready JSON file to data/vocab-core.json.
"""

import json
import os
import re
import urllib.request
from collections import Counter

DATASET_URL = (
    "https://huggingface.co/datasets/kknono668/toeic-vocab-tw/resolve/main/data/toeic_vocabulary.json"
)

POS_MAP = {
    "noun": "n.",
    "verb": "v.",
    "adjective": "adj.",
    "adverb": "adv.",
    "preposition": "prep.",
    "conjunction": "conj.",
    "pronoun": "pron.",
    "phrase": "phr.",
    "idiom": "phr.",
    "interjection": "interj.",
    "auxiliary": "aux.",
}


def format_pos(pos_list):
    if not pos_list:
        return ""
    out = []
    for p in pos_list:
        k = str(p).strip().lower()
        mapped = POS_MAP.get(k, k)
        if mapped and mapped not in out:
            out.append(mapped)
    return "/".join(out[:3])


def clean(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def main():
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    out_path = os.path.join(root, "data", "vocab-core.json")

    # Preserve existing curated 90 items' synonyms if present
    existing_syns = {}
    if os.path.exists(out_path):
        try:
            with open(out_path, encoding="utf-8") as f:
                old = json.load(f)
            for item in old:
                w = clean(item.get("word", "")).lower()
                if w and item.get("synonyms"):
                    existing_syns[w] = item["synonyms"]
        except Exception:
            pass

    print("Downloading open-source TOEIC Traditional Chinese dataset...")
    req = urllib.request.Request(DATASET_URL, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=45) as resp:
        raw_items = json.loads(resp.read().decode("utf-8"))

    print(f"Downloaded {len(raw_items)} raw records.")

    merged = {}
    cat_counter = Counter()

    for idx, row in enumerate(raw_items):
        word = clean(row.get("english_word"))
        meaning = clean(row.get("chinese_definition"))
        if not word or not meaning:
            continue
        key = word.lower()
        if key in merged:
            continue

        category = clean(row.get("category")) or "多益綜合"
        pos = format_pos(row.get("parts_of_speech"))
        examples = row.get("examples") or []
        ex_en = ""
        ex_zh = ""
        if examples and isinstance(examples[0], dict):
            ex_en = clean(examples[0].get("english"))
            ex_zh = clean(examples[0].get("chinese"))

        entry = {
            "id": f"toeic-{len(merged) + 1:05d}",
            "word": word,
            "pos": pos,
            "meaning": meaning,
            "category": category,
            "source": "builtin",
        }
        if ex_en:
            entry["example"] = ex_en
        if ex_zh:
            entry["exampleZh"] = ex_zh
        if key in existing_syns:
            entry["synonyms"] = existing_syns[key]

        merged[key] = entry
        cat_counter[category] += 1

    final_list = list(merged.values())
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(final_list, f, ensure_ascii=False, separators=(",", ":"))

    size_mb = os.path.getsize(out_path) / (1024 * 1024)
    print(f"Saved {len(final_list)} unique TOEIC entries to {out_path} ({size_mb:.2f} MB)")
    print("Top categories:")
    for cat, cnt in cat_counter.most_common(20):
        print(f"  {cat}: {cnt}")


if __name__ == "__main__":
    main()
