"""Build speaking-850 handbook data from the PDF.

Usage:
    python build_data.py "path/to/pdf"
"""
import json
import os
import re
import sys

from pypdf import PdfReader

PDF = sys.argv[1] if len(sys.argv) > 1 else r"C:\Users\Junwei\Documents\Codex\2026-12-15\new-chat-2\output\pdf\英语口语850词与小麦研究语块_三场景中英手册.pdf"
BASE = os.path.dirname(os.path.abspath(__file__))

FOOT = {"口语练习手册", "目 录", "面试问答", "小麦研究", "A-Z 词索引"}
ENTRY_RE = re.compile(r"^(?:\d{3}|W\d{2})$")
SCENARIO_LABELS = {
    "博士面试", "雅思口语", "校园交流", "海外生活", "朋友交谈", "出行途中",
    "职场沟通", "餐饮购物", "居家生活", "实验现场", "通俗讲解", "课题组会",
}


def cjk(s):
    return len(re.findall(r"[\u4e00-\u9fff]", s))


def latin(s):
    return len(re.findall(r"[A-Za-z]", s))


def is_zh_line(s):
    s = s.strip()
    if not s:
        return True
    if re.search(r"[。，：；？！、]", s):
        return True
    if re.match(r"[\u4e00-\u9fff]", s):
        return True
    return cjk(s) > latin(s)


def join_lines(ls):
    if not ls:
        return ""
    out = ls[0].strip()
    for line in ls[1:]:
        line = line.strip()
        if not line:
            continue
        if out and re.match(r"[\u4e00-\u9fff]", out[-1]) and re.match(r"[\u4e00-\u9fff]", line[0]):
            out += line
        else:
            out += " " + line
    out = re.sub(r"\s+", " ", out).strip()
    out = re.sub(r"\s+([.,;!?])", r"\1", out)
    return out


def page_lines(reader, page_no):
    raw = reader.pages[page_no - 1].extract_text() or ""
    out = []
    for l in raw.splitlines():
        l = l.strip()
        if not l or l in FOOT:
            continue
        if re.fullmatch(r"\d{3}\s*/\s*200", l):
            continue
        out.append(l)
    return out


def parse_entries(reader):
    entries = []
    for pn in range(7, 192):
        lines = page_lines(reader, pn)
        idxs = [i for i, l in enumerate(lines) if ENTRY_RE.match(l)]
        if len(idxs) != 5:
            raise RuntimeError(f"page {pn}: expected 5 entries, got {len(idxs)}")
        header = lines[:idxs[0]]
        is_wheat = pn >= 177
        if is_wheat:
            category, section, range_label = "小麦研究", header[0], header[1]
            headwords = [""] * 5
        else:
            category, section, range_label = header[0], "", header[2]
            headwords = [w.strip() for w in re.split(r"\s*/\s*", header[1]) if w.strip()]
            if len(headwords) != 5:
                raise RuntimeError(f"page {pn}: headwords {headwords}")
        for j, i in enumerate(idxs):
            end = idxs[j + 1] if j + 1 < len(idxs) else len(lines)
            block = lines[i:end]
            code = block[0]
            label_pos = [(k, l) for k, l in enumerate(block[1:], start=1) if l in SCENARIO_LABELS]
            if len(label_pos) != 3:
                raise RuntimeError(f"{code} labels={label_pos} block={block[:12]}")
            first = label_pos[0][0]
            pre = block[1:first]
            zi = next((k for k, l in enumerate(pre) if is_zh_line(l)), None)
            if zi is None:
                raise RuntimeError(f"{code}: no meaning line {pre}")
            pattern = join_lines(pre[:zi])
            meaning = join_lines(pre[zi:])
            examples = []
            for k in range(3):
                s = label_pos[k][0] + 1
                e = label_pos[k + 1][0] if k + 1 < 3 else len(block)
                seg = block[s:e]
                zi2 = next((m for m, l in enumerate(seg) if is_zh_line(l)), None)
                if zi2 is None:
                    raise RuntimeError(f"{code}: scenario {label_pos[k][1]} has no translation")
                en = join_lines(seg[:zi2])
                zh = join_lines(seg[zi2:])
                examples.append({"label": label_pos[k][1], "en": en, "zh": zh})
            entries.append({
                "code": code,
                "page": pn,
                "category": category,
                "section": section,
                "range": range_label,
                "headword": headwords[j],
                "pattern": pattern,
                "meaning": meaning,
                "examples": examples,
            })
    return entries


def parse_index(reader):
    rows = []
    for pn in range(192, 200):
        lines = page_lines(reader, pn)
        for i in range(len(lines) - 2):
            a, b, c = lines[i], lines[i + 1], lines[i + 2]
            if re.fullmatch(r"[A-Za-z][A-Za-z' -]*", a) and re.fullmatch(r"\d{1,3}", c) and re.search(r"[\u4e00-\u9fff]", b):
                rows.append({"w": a, "zh": b, "page": int(c)})
    return rows


def parse_scenario(reader, pn, sid):
    lines = page_lines(reader, pn)
    # skip banner lines 0,1
    title, subtitle, intro = lines[2], lines[3], lines[4]
    try_i = next(i for i, l in enumerate(lines) if l == "换你来说")
    ref_i = next(i for i, l in enumerate(lines) if l == "参考开头")
    back_i = next(i for i, l in enumerate(lines) if l == "回到语块")
    q_nums = [i for i in range(5, try_i) if re.fullmatch(r"\d{2}", lines[i])]
    questions = []
    for k, qi in enumerate(q_nums):
        q = lines[qi + 1]
        q_zh = lines[qi + 2]
        end = q_nums[k + 1] if k + 1 < len(q_nums) else try_i
        rest = lines[qi + 3:end]
        runs = []
        for l in rest:
            kind = "zh" if is_zh_line(l) else "en"
            if runs and runs[-1][0] == kind:
                runs[-1][1].append(l)
            else:
                runs.append((kind, [l]))
        answers = []
        for m in range(0, len(runs) - 1, 2):
            answers.append({"en": join_lines(runs[m][1]), "zh": join_lines(runs[m + 1][1])})
        questions.append({"n": lines[qi], "q": q, "qZh": q_zh, "answers": answers})
    try_text = lines[try_i + 1]
    reference = lines[ref_i + 1]
    links = [l for l in lines[back_i + 1:] if re.fullmatch(r"(?:\d{3}|W\d{2})", l)]
    return {
        "id": sid,
        "title": title,
        "subtitle": subtitle,
        "intro": intro,
        "questions": questions,
        "try": try_text,
        "reference": reference,
        "links": links,
    }


def parse_guide(reader):
    lines = page_lines(reader, 3)
    title, subtitle, intro = lines[2], lines[3], lines[4]
    ex_code, ex_pattern, ex_meaning = lines[5], lines[6], lines[7]
    note_i = next(i for i, l in enumerate(lines) if l.startswith("斜线提示"))
    variants = []
    labels = ["谈数据", "聊爱好", "问账单"]
    for k, lab in enumerate(labels):
        si = lines.index(lab)
        ei = lines.index(labels[k + 1]) if k + 1 < len(labels) else note_i
        variants.append({"label": lab, "en": join_lines(lines[si + 1:ei])})
    note = lines[note_i]
    steps_title = "一轮练习大约 5 分钟"
    steps = []
    step_start = next(i for i, l in enumerate(lines) if l == "01" and i > note_i)
    step_end = next(i for i, l in enumerate(lines) if l == "按任务选练习")
    for i in range(step_start, step_end):
        if re.fullmatch(r"0[123]", lines[i]):
            steps.append({"n": lines[i], "title": lines[i + 1], "text": lines[i + 2]})
    notice_start = lines.index("口语例句可以改写成自己的版本")
    notice_lines = lines[notice_start:notice_start + 3]
    return {
        "title": title,
        "subtitle": subtitle,
        "intro": intro,
        "example": {"code": ex_code, "pattern": ex_pattern, "meaning": ex_meaning, "variants": variants, "note": note},
        "stepsTitle": steps_title,
        "steps": steps,
        "notice": notice_lines,
    }


def parse_references(reader):
    lines = page_lines(reader, 200)
    title, subtitle, intro = lines[2], lines[3], lines[4]
    reading = []
    i = 5
    while i + 2 < len(lines) and re.fullmatch(r"\d{2}", lines[i]):
        reading.append({"n": lines[i], "title": lines[i + 1], "source": lines[i + 2]})
        i += 3
    abbr_title = lines[i]
    abbrs = []
    j = i + 1
    while j + 2 < len(lines) and re.fullmatch(r"[A-Z][A-Z/0-9]*", lines[j]):
        abbrs.append({"abbr": lines[j], "full": lines[j + 1], "zh": lines[j + 2]})
        j += 3
    note = lines[j]
    return {"title": title, "subtitle": subtitle, "intro": intro, "reading": reading,
            "abbrTitle": abbr_title, "abbrs": abbrs, "note": note}


def main():
    reader = PdfReader(PDF)
    entries = parse_entries(reader)
    index_rows = parse_index(reader)

    # map index word -> entry code via (page, headword)
    by_page_headword = {}
    for e in entries:
        if e["headword"]:
            by_page_headword[(e["page"], e["headword"].lower())] = e["code"]
    index_miss = 0
    for r in index_rows:
        code = by_page_headword.get((r["page"], r["w"].lower()), "")
        r["code"] = code
        if not code:
            index_miss += 1

    data = {
        "meta": {
            "title": "开口说英语 · 850 基础词与小麦研究语块",
            "subtitle": "博士面试 / 雅思口语 / 海外生活",
            "source": os.path.basename(PDF),
            "totalEntries": len(entries),
            "baseWords": sum(1 for e in entries if e["headword"]),
            "wheatChunks": sum(1 for e in entries if e["code"].startswith("W")),
            "totalExamples": sum(len(e["examples"]) for e in entries),
            "totalIndex": len(index_rows),
        },
        "guide": parse_guide(reader),
        "scenarios": [
            parse_scenario(reader, 4, "phd"),
            parse_scenario(reader, 5, "ielts"),
            parse_scenario(reader, 6, "life"),
        ],
        "entries": entries,
        "wordIndex": index_rows,
        "references": parse_references(reader),
    }

    out = os.path.join(BASE, "data", "handbook.json")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)

    print("entries:", data["meta"]["totalEntries"],
          "base:", data["meta"]["baseWords"],
          "wheat:", data["meta"]["wheatChunks"],
          "examples:", data["meta"]["totalExamples"],
          "index:", data["meta"]["totalIndex"],
          "index_miss:", index_miss)
    print("json KB:", round(os.path.getsize(out) / 1024, 1))
    codes = [e["code"] for e in entries]
    expected = [f"{i:03d}" for i in range(1, 851)] + [f"W{i:02d}" for i in range(1, 76)]
    print("sequence ok:", codes == expected)


if __name__ == "__main__":
    main()
