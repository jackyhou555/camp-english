#!/usr/bin/env python3
r"""
extract_materials.py
Scans f:\My Drive\多益英文 (or --source dir) for .docx and .pdf study materials,
extracts vocabulary, phrases, synonyms, and Chinese meanings, deduplicates them,
and outputs a clean JSON pack to local-data/personal-pack.json for offline import
into the Camp English PWA.
"""

import argparse
import json
import os
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone

try:
    import pypdf
except ImportError:
    pypdf = None

NS = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}

CJK_RE = re.compile(r"[\u4e00-\u9fff\u3400-\u4dbf]")
LATIN_RE = re.compile(r"[A-Za-z]")
ANSWER_KEY_RE = re.compile(r"^\d+\s*[-~]\s*\d+\s+[A-D]{2,5}\b", re.I)
DATE_LINE_RE = re.compile(r"^\d{4}[/\-\.]\d{1,2}[/\-\.]\d{1,2}$")
NOISE_PHRASES = (
    "本講義為",
    "版權及使用權",
    "授課教師",
    "菁英國際",
    "TOEIC字彙整理",
    "多益 TOEIC 字彙整理",
    "Unit ",
    "題型介紹",
)


def has_cjk(text: str) -> bool:
    return bool(CJK_RE.search(text))


def has_latin(text: str) -> bool:
    return bool(LATIN_RE.search(text))


def clean_space(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def split_eng_chi_line(line: str):
    """
    Parse a single study-note line into (word, synonyms[], meaning) or None.
    Examples:
      'Supervisor=overseer主管/supervise=oversea 監督'
      'Switch 交換 =swap=exchange'
      'enthusiastic 熱心'
      'stubborn / obstinate 固執'
      'Conflict 衝突對立 / friction 摩擦'
      'Quote 報價'
    """
    line = clean_space(line)
    if not line or len(line) < 3 or len(line) > 160:
        return []
    if ANSWER_KEY_RE.match(line) or DATE_LINE_RE.match(line):
        return []
    if any(n in line for n in NOISE_PHRASES):
        return []
    if not (has_latin(line) and has_cjk(line)):
        return []

    # Strip leading numbering like "1." or "12)" or "1 "
    line = re.sub(r"^\d{1,3}\s*[\.\)、]?\s+", "", line).strip()

    # Check if line has multiple independent "eng chi / eng chi" clauses
    # e.g. "Conflict 衝突對立 / friction 摩擦"
    if " / " in line or "/" in line:
        parts = [p.strip() for p in re.split(r"\s*/\s*", line) if p.strip()]
        if len(parts) >= 2 and all(has_latin(p) and has_cjk(p) for p in parts):
            results = []
            for p in parts:
                results.extend(split_eng_chi_line(p))
            return results

    # Pattern A: "Switch 交換 =swap=exchange" (meaning in middle, synonyms after =)
    m_mid = re.match(
        r"^([A-Za-z][A-Za-z0-9\s\-\'\/\(\)\.]+?)\s+([\u4e00-\u9fff][^=]+?)\s*=\s*([A-Za-z][A-Za-z0-9\s\-\'\/=]+)$",
        line,
    )
    if m_mid:
        word = clean_space(m_mid.group(1))
        meaning = clean_space(m_mid.group(2))
        syns = [clean_space(s) for s in re.split(r"[=/,]", m_mid.group(3)) if clean_space(s)]
        return [(word, syns, meaning)]

    # Pattern B: "eng1 = eng2 / eng3 中文釋義"
    m_std = re.match(
        r"^([A-Za-z][A-Za-z0-9\s\-\'\/=\(\)\.\+]+?)\s*([\u4e00-\u9fff].+)$",
        line,
    )
    if m_std:
        eng_part = clean_space(m_std.group(1))
        meaning = clean_space(m_std.group(2))
        # Clean trailing punctuation on eng_part
        eng_part = eng_part.strip(":：-–—=")
        # Split synonyms by = or /
        tokens = [clean_space(t) for t in re.split(r"\s*[=/]\s*", eng_part) if clean_space(t)]
        # Keep only valid English-looking tokens
        tokens = [t for t in tokens if has_latin(t) and len(t) <= 60]
        if not tokens:
            return []
        word = tokens[0]
        syns = tokens[1:]
        # Skip overly long sentences that look like full translations rather than vocab
        if len(word.split()) > 6:
            return []
        return [(word, syns, meaning)]

    return []


def extract_docx(path: str, rel_path: str):
    """Extract vocab entries from a .docx file (both tables and paragraphs)."""
    entries = []
    category = derive_category(rel_path)

    with zipfile.ZipFile(path) as z:
        xml_bytes = z.read("word/document.xml")
    root = ET.fromstring(xml_bytes)

    # Try to find a Chinese title in first few paragraphs
    first_paras = []
    for p in root.findall(".//w:body/w:p", NS)[:5]:
        t = clean_space("".join(x.text or "" for x in p.findall(".//w:t", NS)))
        if t:
            first_paras.append(t)
    for t in first_paras:
        m = re.search(r"字彙整理[：:]\s*(.+)$", t)
        if m:
            category = clean_space(m.group(1))
            break

    # 1. Extract from tables
    tables = root.findall(".//w:tbl", NS)
    for tbl in tables:
        for tr in tbl.findall(".//w:tr", NS):
            cells = []
            for tc in tr.findall("./w:tc", NS):
                txt = clean_space("".join(x.text or "" for x in tc.findall(".//w:t", NS)))
                cells.append(txt)
            # Scan cell groups:
            # Format 1: [num, eng, chi, num, eng, chi] (6 cells) or [num, eng, chi] (3 cells)
            i = 0
            while i < len(cells):
                c = cells[i]
                if re.fullmatch(r"\d{1,3}", c):
                    # Check 3-cell pattern: num | eng | chi
                    if i + 2 < len(cells) and has_latin(cells[i + 1]) and not has_cjk(cells[i + 1]) and has_cjk(cells[i + 2]):
                        eng_raw = cells[i + 1]
                        chi = cells[i + 2]
                        tokens = [clean_space(t) for t in re.split(r"\s*[=/]\s*", eng_raw) if clean_space(t)]
                        if tokens:
                            entries.append((tokens[0], tokens[1:], chi, category, rel_path))
                        i += 3
                        continue
                    # Check 2-cell pattern: num | "eng chi"
                    if i + 1 < len(cells) and has_latin(cells[i + 1]) and has_cjk(cells[i + 1]):
                        for w, syns, m in split_eng_chi_line(cells[i + 1]):
                            entries.append((w, syns, m, category, rel_path))
                        i += 2
                        continue
                else:
                    # Unnumbered cell with "eng chi"
                    if has_latin(c) and has_cjk(c):
                        for w, syns, m in split_eng_chi_line(c):
                            entries.append((w, syns, m, category, rel_path))
                i += 1

    # 2. Extract from non-table body paragraphs (class notes)
    for p in root.findall("./w:body/w:p", NS):
        txt = clean_space("".join(x.text or "" for x in p.findall(".//w:t", NS)))
        if not txt:
            continue
        for w, syns, m in split_eng_chi_line(txt):
            entries.append((w, syns, m, category, rel_path))

    return entries


def extract_pdf(path: str, rel_path: str):
    """Extract vocab entries from text-based PDFs. Returns (entries, status)."""
    if pypdf is None:
        return [], "pypdf_missing"

    reader = pypdf.PdfReader(path)
    full_text_pages = []
    for page in reader.pages:
        txt = (page.extract_text() or "").strip()
        if txt:
            full_text_pages.append(txt)

    if not full_text_pages:
        return [], "scanned_image_no_text"

    full_text = "\n".join(full_text_pages)
    category = derive_category(rel_path)

    m_title = re.search(r"字彙整理[：:]\s*([^\n\r]+)", full_text)
    if m_title:
        category = clean_space(m_title.group(1))

    entries = []
    # Two-column numbered vocab row regex:
    # e.g. "1 trade 貿易 31 swap 交易，交換"
    # or single column: "1 trade 貿易"
    item_re = re.compile(
        r"(?:^|\s)(\d{1,3})\s+([A-Za-z][A-Za-z0-9\s\-\'\/\(\)\.]{1,45}?)\s+([\u4e00-\u9fff][^\n\r\d]{1,35}?)(?=\s+\d{1,3}\s+[A-Za-z]|$)"
    )

    for raw_line in full_text.splitlines():
        line = clean_space(raw_line)
        if not line or any(n in line for n in NOISE_PHRASES):
            continue

        matches = list(item_re.finditer(line))
        if matches:
            for m in matches:
                eng_raw = clean_space(m.group(2))
                chi = clean_space(m.group(3))
                tokens = [clean_space(t) for t in re.split(r"\s*[=/]\s*", eng_raw) if clean_space(t)]
                if tokens and len(tokens[0].split()) <= 5:
                    entries.append((tokens[0], tokens[1:], chi, category, rel_path))
        else:
            # Fallback to general line parser (for notes/phrases PDFs)
            for w, syns, m in split_eng_chi_line(line):
                entries.append((w, syns, m, category, rel_path))

    status = "ok" if entries else "text_but_no_vocab_pairs"
    return entries, status


def derive_category(rel_path: str) -> str:
    parts = rel_path.replace("\\", "/").split("/")
    base = os.path.splitext(parts[-1])[0]
    if base.lower().startswith("new microsoft word"):
        return f"課堂筆記 {parts[0]}" if len(parts) > 1 else "課堂筆記"
    if len(parts) > 1 and parts[0] in ("GEPT", "日常用語", "TOEIC"):
        return f"{parts[0]} - {base}"
    return base


def normalize_key(word: str) -> str:
    return re.sub(r"\s+", " ", word.strip().lower())


def main():
    parser = argparse.ArgumentParser(description="Extract TOEIC study materials into JSON pack")
    parser.add_argument(
        "--source",
        default=os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")),
        help="Root folder containing .docx and .pdf study materials",
    )
    parser.add_argument(
        "--output",
        default=os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "local-data", "personal-pack.json")),
        help="Output JSON file path",
    )
    args = parser.parse_args()

    source_root = os.path.abspath(args.source)
    app_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))

    docx_files = []
    pdf_files = []
    for dirpath, dirnames, filenames in os.walk(source_root):
        # Skip the PWA project directory itself
        if os.path.abspath(dirpath).startswith(app_root):
            dirnames[:] = []
            continue
        for fn in sorted(filenames):
            if fn.startswith("~$"):
                continue
            full = os.path.join(dirpath, fn)
            ext = os.path.splitext(fn)[1].lower()
            if ext == ".docx":
                docx_files.append(full)
            elif ext == ".pdf":
                pdf_files.append(full)

    raw_entries = []
    report = {
        "docx_total": len(docx_files),
        "docx_parsed": 0,
        "pdf_total": len(pdf_files),
        "pdf_parsed": 0,
        "pdf_scanned_skipped": [],
        "pdf_other_no_vocab": [],
        "errors": [],
    }

    for p in docx_files:
        rel = os.path.relpath(p, source_root)
        try:
            ents = extract_docx(p, rel)
            if ents:
                report["docx_parsed"] += 1
                raw_entries.extend(ents)
        except Exception as e:
            report["errors"].append(f"{rel}: {e}")

    for p in pdf_files:
        rel = os.path.relpath(p, source_root)
        try:
            ents, status = extract_pdf(p, rel)
            if status == "ok":
                report["pdf_parsed"] += 1
                raw_entries.extend(ents)
            elif status == "scanned_image_no_text":
                report["pdf_scanned_skipped"].append(rel)
            else:
                report["pdf_other_no_vocab"].append(rel)
        except Exception as e:
            report["errors"].append(f"{rel}: {e}")

    # Deduplicate and merge
    merged = {}
    for word, syns, meaning, category, src in raw_entries:
        word = clean_space(word)
        meaning = clean_space(meaning)
        if not word or not meaning or len(word) < 2:
            continue
        key = normalize_key(word)
        if key not in merged:
            merged[key] = {
                "id": f"personal-{len(merged) + 1:04d}",
                "word": word,
                "pos": "",
                "meaning": meaning,
                "synonyms": list(dict.fromkeys([s for s in syns if s.lower() != key])),
                "example": "",
                "exampleZh": "",
                "category": category,
                "level": "700",
                "source": "personal",
                "sourceFile": src.replace("\\", "/"),
            }
        else:
            item = merged[key]
            # Merge additional synonyms
            existing_syns = {s.lower() for s in item["synonyms"]} | {key}
            for s in syns:
                if s.lower() not in existing_syns:
                    item["synonyms"].append(s)
                    existing_syns.add(s.lower())
            # Append distinct meaning if short
            if meaning not in item["meaning"] and len(item["meaning"]) < 50:
                item["meaning"] = f"{item['meaning']}；{meaning}"

    items = list(merged.values())
    pack = {
        "packVersion": 1,
        "packName": "我的多益講義個人詞庫",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "stats": {
            "totalItems": len(items),
            "docxParsed": f"{report['docx_parsed']}/{report['docx_total']}",
            "pdfParsed": f"{report['pdf_parsed']}/{report['pdf_total']}",
            "scannedPdfSkipped": len(report["pdf_scanned_skipped"]),
        },
        "vocab": items,
    }

    os.makedirs(os.path.dirname(args.output), exist_ok=True)
    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(pack, f, ensure_ascii=False, indent=2)

    print("=== Extraction Summary ===")
    print(f"DOCX parsed: {report['docx_parsed']} / {report['docx_total']}")
    print(f"PDF  parsed: {report['pdf_parsed']} / {report['pdf_total']}")
    print(f"PDF  scanned (image-only, skipped): {len(report['pdf_scanned_skipped'])}")
    print(f"PDF  text but non-vocab (e.g. speaking guide): {len(report['pdf_other_no_vocab'])}")
    print(f"Total unique vocabulary/phrases extracted: {len(items)}")
    print(f"Saved to: {args.output}")
    if report["errors"]:
        print("Errors:", report["errors"])


if __name__ == "__main__":
    main()
