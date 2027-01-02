#!/usr/bin/env python3
"""مزامنة data.json لتطبيق «آبار المحطات» من قاعدة بيانات Scimitar (Production DB).

- المصدر: ملف Production DB العام على Google Drive (قراءة فقط).
- البيانات المتغيّرة بس بتتحدث: المعدلات والحالة وWHP والحرارة وInjP والوحدة والبلوك.
- هيكل الصفحة (توزيع الآبار على محطة 2 / محطة 3 / IS-99 / IS-7، وآبار الأحواض،
  والآبار المعلّقة اللي أرقامها متسابة بطلب المستخدم) بيتقرأ من data.json نفسه
  ومن tools/manual_overrides.json ومش بيتغيّر.
- مفيش كتابة خالص لو تاريخ بيانات الملف المصدر لسه زي تاريخ الصفحة.

الاستخدام:
  python3 tools/sync_data.py             # مزامنة (بيكتب بس لو التاريخ اتقدم)
  python3 tools/sync_data.py --force     # إعادة بناء وتكتب حتى لو نفس التاريخ (للاختبار)
  python3 tools/sync_data.py --dry-run   # يعرض اللي هيتغير من غير كتابة
"""
import argparse
import json
import os
import re
import sys
import tempfile
import urllib.request
import zipfile
import xml.etree.ElementTree as ET

DRIVE_ID = "1tyKKdy6jrxnEaITtnO-N6s9bn-i-ovOi"
DRIVE_URLS = [
    "https://drive.usercontent.google.com/download?id=%s&export=download&confirm=t" % DRIVE_ID,
    "https://drive.google.com/uc?export=download&id=%s&confirm=t" % DRIVE_ID,
]
AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
             "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
RELNS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def log(*a):
    print(*a, flush=True)


# ---------- قراءة ملف الإكسل (بدون أي مكتبات خارجية) ----------

def download_workbook(path):
    last = None
    for url in DRIVE_URLS:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "cpf-data-sync/1.0"})
            with urllib.request.urlopen(req, timeout=180) as r:
                data = r.read()
            if not data or data[:2] != b"PK":
                raise RuntimeError("Google Drive رجّع صفحة HTML مش ملف إكسل (الملف مش متاح للقراءة العامة؟)")
            with open(path, "wb") as fh:
                fh.write(data)
            log("تم تنزيل قاعدة البيانات: %.1f MB" % (len(data) / 1048576.0))
            return path
        except Exception as e:  # noqa: BLE001
            last = e
            log("فشل التنزيل من", url, "-", e)
    raise RuntimeError("مش قادر أنزّل قاعدة البيانات: %s" % last)


def sheet_paths(z):
    wb = ET.fromstring(z.read("xl/workbook.xml"))
    rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
    relmap = {}
    for rel in rels:
        relmap[rel.get("Id")] = "xl/" + rel.get("Target").lstrip("/").replace("xl/", "", 1) \
            if not rel.get("Target").startswith("xl/") else rel.get("Target")
    out = {}
    for sh in wb.iter(NS + "sheet"):
        rid = sh.get(RELNS + "id")
        if rid in relmap:
            out[sh.get("name")] = relmap[rid]
    return out


def shared_strings(z):
    try:
        raw = z.read("xl/sharedStrings.xml")
    except KeyError:
        return []
    out = []
    for si in ET.fromstring(raw).iter(NS + "si"):
        out.append("".join(t.text or "" for t in si.iter(NS + "t")))
    return out


def col_index(ref):
    letters = re.match(r"[A-Z]+", ref).group(0)
    n = 0
    for ch in letters:
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def read_rows(z, path, sst, max_col=60):
    """يقرأ الشيت كصفوف {index: value} من غير ما يحمّل الشيت كله في الذاكرة."""
    rows = {}
    with z.open(path) as fh:
        row = None
        cells = {}
        for event, el in ET.iterparse(fh, events=("end",)):
            tag = el.tag
            if tag == NS + "c":
                ref = el.get("r") or ""
                idx = col_index(ref) if ref else None
                if idx is not None and idx <= max_col:
                    t = el.get("t")
                    v = el.find(NS + "v")
                    if t == "inlineStr":
                        val = "".join(x.text or "" for x in el.iter(NS + "t"))
                    elif v is None:
                        val = None
                    elif t == "s":
                        val = sst[int(v.text)]
                    elif t == "str":
                        val = v.text
                    elif t == "b":
                        val = v.text == "1"
                    else:
                        try:
                            val = float(v.text)
                        except (TypeError, ValueError):
                            val = v.text
                    if val is not None and val != "":
                        cells[idx] = val
                el.clear()
            elif tag == NS + "row":
                rn = int(el.get("r") or 0)
                if cells:
                    rows[rn] = cells
                cells = {}
                el.clear()
    return rows


def excel_date(serial):
    if not isinstance(serial, (int, float)):
        return None
    import datetime
    return (datetime.date(1899, 12, 30) + datetime.timedelta(days=int(serial))).isoformat()


def num(v):
    if v is None or v == "":
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def r1(x):
    return None if x is None else round(float(x), 1)


RAW_WATER_SECTIONS = ("cpf3", "blocks")

FIELDS = ["date", "well", "hrs", "bfpd", "wc", "bopd", "bwpd", "whp", "wht", "dfl",
          "pump", "unit", "amp", "slspm", "hp", "formation", "block", "status",
          "salinity", "type", "injRate", "injP"]


def row_obj(cells, off):
    o = {}
    for i, f in enumerate(FIELDS):
        o[f] = cells.get(i + off)
    o["date"] = excel_date(o["date"])
    return o


def parse_workbook(path):
    z = zipfile.ZipFile(path)
    paths = sheet_paths(z)
    for need in ("Today Data", "Cum", "Production"):
        if need not in paths:
            raise RuntimeError('شيت "%s" مش موجود في الملف — شكل الملف اتغير' % need)
    sst = shared_strings(z)
    today_rows = read_rows(z, paths["Today Data"], sst, max_col=47)
    head = today_rows.get(1, {})
    today_date = excel_date(head.get(3))
    yesterday_date = excel_date(head.get(28))
    today, yesterday = {}, {}
    for rn, cells in today_rows.items():
        if rn < 3:
            continue
        w = cells.get(1)
        if w:
            o = row_obj(cells, 0)
            today[str(w).strip().upper()] = o
        w2 = cells.get(26)
        if w2:
            yesterday[str(w2).strip().upper()] = row_obj(cells, 25)
    cum = {}
    for rn, cells in read_rows(z, paths["Cum"], sst, max_col=4).items():
        if rn < 2:
            continue
        w = cells.get(0)
        if w:
            cum[str(w).strip().upper()] = {"oil": num(cells.get(1)) or 0,
                                           "water": num(cells.get(2)) or 0,
                                           "steam": num(cells.get(3)) or 0}
    last_update = None
    prod = read_rows(z, paths["Production"], sst, max_col=27)
    last_update = excel_date((prod.get(1) or {}).get(26))
    if not today_date:
        raise RuntimeError("مش لاقي تاريخ اليوم في شيت Today Data")
    return {"today": today, "yesterday": yesterday, "cum": cum,
            "today_date": today_date, "yesterday_date": yesterday_date,
            "last_update": last_update}


# ---------- بناء data.json ----------

def norm(name):
    n = str(name).upper().replace(" ", "")
    return re.sub(r"^CSS-", "CS-", re.sub(r"^ISS-", "IS-", n))


def ar_date(iso):
    y, m, d = iso.split("-")
    return "%d %s %s" % (int(d), AR_MONTHS[int(m) - 1], y)


def load_overrides(path):
    if not os.path.exists(path):
        return {"hold_values": [], "comment": ""}
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def value_fields(t, cum_steam):
    """القيم المعروضة للبئر من سجل اليوم."""
    bf = r1(num(t.get("bfpd")))
    bo = r1(num(t.get("bopd")))
    water = None
    if bf is not None and bo is not None:
        water = round(bf - bo, 1)
    wc = num(t.get("wc"))
    wht = num(t.get("wht"))
    return {
        "bfpd": bf,
        "bopd": bo,
        "water": water,
        "wc": None if wc is None else round(wc * 100, 1),
        "status": t.get("status"),
        "temp": r1(wht),
        "whp": t.get("whp"),
        "injP": t.get("injP"),
        "steam": None if cum_steam is None else round(cum_steam),
        "unit": t.get("unit"),
        "block": t.get("block"),
        "recordDate": t.get("date"),
    }


def old_is_none(x):
    return x is None


def apply_values(row, v, fields):
    changed = {}
    for f in fields:
        if f not in row:
            continue
        new = v.get(f)
        if new is None:
            continue
        if new == 0 and old_is_none(row.get(f)):
            continue
        old = row.get(f)
        if isinstance(new, float) or isinstance(old, float):
            try:
                if old is not None and abs(float(old) - float(new)) < 0.05:
                    continue
            except (TypeError, ValueError):
                pass
        if old != new:
            changed[f] = (old, new)
            row[f] = new
    return changed


def apply_status_overrides(data, overrides):
    """حالات بطلب المستخدم — كلمته تغلب حالة المصدر، والمزامنة ما بتمسّهاش."""
    ov = {norm(k): v for k, v in (overrides.get("status_overrides") or {}).items()}
    if not ov:
        return
    for section in ("cpf2", "cpf3", "is99", "is7", "basins", "srp_field", "blocks", "top30"):
        for row in data.get(section, []):
            if not isinstance(row, dict):
                continue
            key = norm(row.get("name", ""))
            if key in ov:
                row["status"] = ov[key]


def build(data, db, overrides, old_snapshot):
    """يرجّع (data جديدة، ملخص التغييرات). مفيش تعديل على data الأصلية."""
    hold = {norm(x) for x in overrides.get("hold_values", [])}
    today = {norm(k): v for k, v in db["today"].items()}
    yesterday = {norm(k): v for k, v in db["yesterday"].items()}
    cum = {norm(k): v for k, v in db["cum"].items()}
    new_date = db["today_date"]
    report = {"refreshed": [], "kept_hold": [], "kept_no_record": [], "added_blocks": []}

    for section in ("cpf2", "cpf3", "is99", "is7", "basins", "srp_field", "blocks"):
        for row in data.get(section, []):
            if row.get("awaiting_rates"):
                continue
            key = norm(row.get("name", ""))
            if key in hold:
                report["kept_hold"].append(row.get("name"))
                continue
            t = today.get(key)
            if not t or t.get("date") != new_date:
                report["kept_no_record"].append(row.get("name"))
                continue
            v = value_fields(t, (cum.get(key) or {}).get("steam"))
            if section in RAW_WATER_SECTIONS:
                raw = r1(num(t.get("bwpd")))
                if raw is not None:
                    v["water"] = raw
            fields = ("bfpd", "bopd", "water", "wc", "status", "temp", "whp", "injP",
                      "steam", "unit", "block", "recordDate")
            ch = apply_values(row, v, fields)
            if section == "blocks" and "bwpd" in row:
                apply_values(row, {"bwpd": v["water"]}, ("bwpd",))
            if ch:
                report["refreshed"].append(row.get("name"))

    # بلوكات جديدة ظهرت في المصدر
    known = {norm(r.get("name", "")) for r in data.get("blocks", [])}
    for key, t in today.items():
        if not any(ch.isdigit() for ch in key) or key in known or t.get("date") != new_date:
            continue
        v = value_fields(t, (cum.get(key) or {}).get("steam"))
        data["blocks"].append({
            "name": t.get("well") or key, "block": t.get("block"), "status": v["status"],
            "recordDate": v["recordDate"], "bfpd": v["bfpd"], "bopd": v["bopd"],
            "bwpd": v["water"], "wc": v["wc"], "temp": v["temp"], "steam": v["steam"],
            "whp": v["whp"], "injP": v["injP"],
        })
        report["added_blocks"].append(t.get("well") or key)

    # سجل اليوم السابق (مؤشرات البلوكات): بناخد اللقطة اللي الصفحة شايلاها دلوقتي
    # قبل التحديث، لأنها هي سجل اليوم اللي بنستبدله.
    prev_rows = []
    for row in old_snapshot.get("blocks", []):
        prev_rows.append({k: row.get(k) for k in
                          ("name", "block", "status", "recordDate", "bfpd", "bopd",
                           "bwpd", "wc", "temp", "steam", "whp", "injP")})
    data["blocks_previous"] = {
        "date": old_snapshot["meta"]["data_date"],
        "date_ar": old_snapshot["meta"].get("data_date_ar") or ar_date(old_snapshot["meta"]["data_date"]),
        "source": "Scimitar قراءة فقط (yesterday)",
        "wells": prev_rows,
    }

    # أفضل 30 بئر + التبديلات
    # تسمية المحطة والاسم المحلي في «أفضل 30»: بنحافظ على اللي موجود في الملف
    # الحالي لنفس البئر، والجديد بس هو اللي بنحسبه من برتشنات الصفحة.
    local = {}
    station = {}
    for row in old_snapshot.get("top30", []):
        k = str(row.get("name", "")).upper()
        local[k] = row.get("local_name")
        station[k] = row.get("station")
    for sec, st in (("cpf2", "CPF2"), ("is99", "CPF2"), ("is7", "CPF2"), ("cpf3", "CPF-3")):
        for row in data.get(sec, []):
            k = str(row.get("name", "")).upper()
            if k in station:
                continue
            station[k] = st
            local[k] = ("IS-" + k[4:]) if k.startswith("ISS-") else \
                       (("CS-" + k[4:]) if k.startswith("CSS-") else None)

    def ranking(rows_by_well):
        items = [(t.get("well") or k, num(t.get("bopd"))) for k, t in rows_by_well.items()
                 if any(ch.isdigit() for ch in k) and num(t.get("bopd")) and num(t.get("bopd")) > 0]
        items.sort(key=lambda x: -x[1])
        return items[:30]

    today_rank = ranking(today)
    yday_rank = ranking(yesterday)
    yday_pos = {k: i + 1 for i, (k, _) in enumerate(yday_rank)}
    yday_bopd = {k: b for k, b in yday_rank}
    top30 = []
    for i, (key, bopd) in enumerate(today_rank):
        t = today[norm(key)]
        v = value_fields(t, (cum.get(key) or {}).get("steam"))
        prev = yday_bopd.get(key)
        diff = None if prev is None else round(r1(bopd) - r1(prev), 1)
        if diff is None:
            comp = "—"
        elif diff > 0:
            comp = "▲ صعود +%.1f" % diff
        elif diff < 0:
            comp = "▼ نزول %.1f" % diff
        else:
            comp = "■ تساوي"
        top30.append({
            "rank": i + 1, "name": key, "local_name": local.get(key), "station": station.get(key),
            "bfpd": v["bfpd"], "bopd": v["bopd"], "compared_bopd": None if prev is None else r1(prev),
            "oil_diff": diff, "comparison": comp, "water": v["water"], "wc": v["wc"],
            "status": v["status"],
        })
    data["top30"] = top30
    today_set = {k for k, _ in today_rank}
    yday_set = {k for k, _ in yday_rank}
    out = [{"rank": yday_pos[k], "name": k, "bopd": r1(b)} for k, b in yday_rank if k not in today_set]
    inn = [{"rank": i + 1, "name": k, "bopd": r1(b)} for i, (k, b) in enumerate(today_rank) if k not in yday_set]
    out.sort(key=lambda r: r["rank"])
    inn.sort(key=lambda r: r["rank"])
    data["top30_substitutions"] = {
        "date": new_date, "previous_date": db["yesterday_date"] or "",
        "pairs": [{"out": o, "in": i} for o, i in zip(out, inn)],
    }

    data["meta"]["data_date"] = new_date
    data["meta"]["data_date_ar"] = ar_date(new_date)
    apply_status_overrides(data, overrides)
    return data, report


def validate(old, new, db):
    problems = []
    new_date = db["today_date"]
    today_n = {norm(k): v for k, v in db["today"].items()}
    for section in ("cpf2", "cpf3", "is99", "is7"):
        before = {str(r.get("name")) for r in old.get(section, [])}
        after = {str(r.get("name")) for r in new.get(section, [])}
        if before - after:
            problems.append("%s: آبار اختفت %s" % (section, sorted(before - after)[:5]))
        for row in new.get(section, []):
            bf, bo, wc = num(row.get("bfpd")), num(row.get("bopd")), num(row.get("wc"))
            if bf is not None and bf < 0:
                problems.append("%s: جروس سالب" % row.get("name"))
            if bf is not None and bo is not None and bo > bf + 0.5 and bf > 0:
                problems.append("%s: زيت أكبر من الجروس (%.1f > %.1f)" % (row.get("name"), bo, bf))
            if wc is not None and not (0 <= wc <= 100):
                problems.append("%s: واتر كات برّه 0-100" % row.get("name"))
    if len(new.get("top30", [])) not in (0, 30):
        problems.append("أفضل 30 فيه %d صف" % len(new.get("top30", [])))
    if len(new.get("blocks", [])) < 250:
        problems.append("البلوكات ناقصة (%d صف)" % len(new.get("blocks", [])))
    if not db["today"]:
        problems.append("مفيش آبار في سجل اليوم")
    # أي بئر اتغير لازم يكون سجله بتاريخ اليوم الجديد
    for section in ("cpf2", "cpf3", "is99", "is7", "srp_field"):
        oldmap = {str(r.get("name")): r for r in old.get(section, [])}
        for row in new.get(section, []):
            o = oldmap.get(str(row.get("name")))
            if not o:
                continue
            if o.get("bfpd") != row.get("bfpd") or o.get("bopd") != row.get("bopd"):
                t = today_n.get(norm(row.get("name", "")))
                if not t or t.get("date") != new_date:
                    problems.append("%s: اتغير من غير سجل بتاريخ %s" % (row.get("name"), new_date))
    return problems


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    ap.add_argument("--force", action="store_true", help="اكتب حتى لو التاريخ ما اتقدمش (للاختبار)")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    root = os.path.abspath(args.root)
    data_path = os.path.join(root, "data.json")
    overrides = load_overrides(os.path.join(root, "tools", "manual_overrides.json"))
    with open(data_path, encoding="utf-8") as fh:
        old_text = fh.read()
    old = json.loads(old_text)
    old_date = old["meta"]["data_date"]

    local_file = os.environ.get("LOCAL_FILE")
    if local_file:
        db = parse_workbook(local_file)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            wb_path = download_workbook(os.path.join(tmp, "prod.xlsm"))
            db = parse_workbook(wb_path)
    log("تاريخ قاعدة البيانات: %s (السابق %s) — آخر تحديث في الملف: %s"
        % (db["today_date"], old_date, db["last_update"]))
    if db["today_date"] < old_date:
        log("تحذير: تاريخ المصدر أقدم من تاريخ الصفحة — مفيش كتابة")
        return 0
    if db["today_date"] == old_date and not args.force:
        log("مفيش جديد: الصفحة أصلاً على نفس تاريخ المصدر")
        return 0

    new, report = build(json.loads(old_text), db, overrides, old)
    problems = validate(old, new, db)
    log("آبار اتحدثت: %d · معلّقة بأرقامها: %d · من غير سجل جديد: %d · بلوكات جديدة: %d"
        % (len(set(report["refreshed"])), len(set(report["kept_hold"])),
           len(set(report["kept_no_record"])), len(report["added_blocks"])))
    if problems:
        log("مش هكتب — فيه مشاكل في البيانات:")
        for p in problems[:20]:
            log("  -", p)
        return 2
    text = json.dumps(new, ensure_ascii=False)
    if text == old_text:
        log("مفيش أي تغيير في الملف")
        return 0
    if args.dry_run:
        log("dry-run: الملف هيتغير (%.0f بايت -> %.0f بايت)" % (len(old_text.encode()), len(text.encode())))
        return 0
    with open(data_path, "w", encoding="utf-8") as fh:
        fh.write(text)
    log("تم تحديث data.json لتاريخ %s" % db["today_date"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
