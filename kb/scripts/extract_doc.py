#!/usr/bin/env python3
"""
Robust batch heterogeneous document extractor for @sbot/kb.
Supports .pdf, .docx, .xlsx, .pptx, .html/.htm.
Reads JSON array of file paths from stdin, outputs JSON array of
{path, ok, text, headings, meta, error} to stdout.
"""
import os, sys, re, json, zipfile, xml.etree.ElementTree as ET
from pathlib import Path
from bs4 import BeautifulSoup

def extract_docx(p: Path):
    with zipfile.ZipFile(p) as z:
        root = ET.fromstring(z.read("word/document.xml"))
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    lines, headings = [], []
    tables = 0
    body = root.find("w:body", ns)
    if body is None:
        return "", [], {"tables": 0}
    for child in body:
        tag = child.tag.split("}")[-1]
        if tag == "p":
            s = "".join(t.text for t in child.findall(".//w:t", ns) if t.text).strip()
            if not s:
                continue
            pstyle = child.find("./w:pPr/w:pStyle", ns)
            st = pstyle.attrib.get(f"{{{ns['w']}}}val", "") if pstyle is not None else ""
            if re.search(r"Heading|标题|^[1-4]$", st, re.I) and len(s) <= 120:
                lines.append(f"## {s}")
                headings.append(s)
            else:
                lines.append(s)
        elif tag == "tbl":
            tables += 1
            for row in child.findall(".//w:tr", ns):
                cells = [
                    "".join(t.text for t in tc.findall(".//w:t", ns) if t.text).strip().replace("\n", " ")
                    for tc in row.findall(".//w:tc", ns)
                ]
                if any(cells):
                    lines.append("| " + " | ".join(cells[:12]) + " |")
    return "\n".join(lines), headings[:60], {"tables": tables}

def extract_xlsx(p: Path):
    import openpyxl
    wb = openpyxl.load_workbook(p, data_only=False)
    parts, headings = [], []
    total_rows = 0
    for name in wb.sheetnames:
        ws = wb[name]
        headings.append(f"Sheet: {name}")
        rows_out = [f"## Sheet: {name}"]
        r_cnt = 0
        for row in ws.iter_rows(values_only=True):
            vals = [str(v).strip().replace("\n", " ") if v is not None else "" for v in row]
            if not any(vals):
                continue
            r_cnt += 1
            if r_cnt <= 200:
                rows_out.append("| " + " | ".join(vals[:15]) + " |")
        total_rows += r_cnt
        parts.append("\n".join(rows_out))
    wb.close()
    return "\n\n".join(parts), headings[:40], {"sheets": len(headings), "rows": total_rows}

def resolve_ocr_bin() -> Path:
    env_bin = os.environ.get("UNTREAD_KB_OCR_BIN", "").strip()
    if env_bin:
        return Path(env_bin).expanduser()
    return Path(__file__).resolve().parent.parent / "data" / "vision-ocr"

def extract_pdf(p: Path):
    import fitz, subprocess
    doc = fitz.open(p)
    parts = []
    low_text = 0
    total_pages = len(doc)
    max_pages = min(total_pages, 80)
    for i in range(max_pages):
        txt = doc[i].get_text("text").strip()
        if len(txt) < 20:
            low_text += 1
        if txt:
            parts.append(f"## Page {i + 1}\n{txt}")
    toc = [str(item[1]).strip() for item in doc.get_toc()[:50] if len(item) >= 2]
    doc.close()
    joined = "\n\n".join(parts)
    ocr_used = False
    ocr_bin = resolve_ocr_bin()
    if len(joined) < 40 and total_pages > 0 and ocr_bin.exists():
        try:
            r = subprocess.run([str(ocr_bin), str(p), str(min(total_pages, 8))], capture_output=True, text=True, timeout=25)
            if r.returncode == 0 and len(r.stdout.strip()) >= 20:
                joined = r.stdout.strip()
                ocr_used = True
        except Exception:
            pass
    return joined, toc, {"pages": total_pages, "low_text_pages": low_text, "toc": len(toc), "ocr": ocr_used}

def extract_pptx(p: Path):
    from pptx import Presentation
    prs = Presentation(p)
    parts, headings = [], []
    empty = 0
    for i, slide in enumerate(prs.slides, 1):
        stexts, title = [], ""
        for sh in slide.shapes:
            if sh.has_text_frame:
                txt = sh.text_frame.text.strip()
                if txt:
                    if not title and (sh == slide.shapes.title or len(txt) < 80):
                        title = txt.replace("\n", " ")
                    stexts.append(txt)
            elif sh.has_table:
                for row in sh.table.rows:
                    stexts.append("| " + " | ".join(c.text.strip().replace("\n", " ") for c in row.cells) + " |")
        if not stexts:
            empty += 1
        else:
            h = f"Slide {i}: {title}" if title else f"Slide {i}"
            headings.append(h)
            parts.append(f"## {h}\n" + "\n".join(stexts))
    return "\n\n".join(parts), headings[:60], {"slides": len(prs.slides), "empty_slides": empty}

def extract_html(p: Path):
    raw = p.read_text(encoding="utf-8", errors="ignore")[:800000]
    soup = BeautifulSoup(raw, "lxml")
    for tag in soup(["script", "style", "noscript", "svg"]):
        tag.decompose()
    title = soup.title.string.strip() if soup.title and soup.title.string else p.stem
    headings = [h.get_text(" ", strip=True)[:100] for h in soup.find_all(["h1", "h2", "h3"])[:40] if h.get_text(strip=True)]
    lines = [l.strip() for l in soup.get_text("\n").splitlines() if l.strip()]
    text = f"# {title}\n\n" + "\n".join(lines)
    return text, headings, {"title": title[:80]}

def main():
    raw = sys.stdin.read()
    paths = json.loads(raw) if raw.strip() else []
    results = []
    for fp in paths:
        p = Path(fp)
        ext = p.suffix.lower()
        try:
            if ext == ".docx":
                text, headings, meta = extract_docx(p)
            elif ext == ".xlsx":
                text, headings, meta = extract_xlsx(p)
            elif ext == ".pdf":
                text, headings, meta = extract_pdf(p)
            elif ext == ".pptx":
                text, headings, meta = extract_pptx(p)
            elif ext in (".html", ".htm"):
                text, headings, meta = extract_html(p)
            else:
                text, headings, meta = "", [], {}
            results.append({"path": fp, "ok": True, "text": text[:200000], "headings": headings, "meta": meta})
        except Exception as e:
            results.append({"path": fp, "ok": False, "text": "", "headings": [], "meta": {}, "error": str(e)[:180]})
    sys.stdout.write(json.dumps(results, ensure_ascii=False))

if __name__ == "__main__":
    main()
