#!/usr/bin/env python3
"""Apply standing manual overrides to data.json after every sync/export.

Run this as the last step of every 12-hour sync, after data.json is
regenerated from the sheets/Scimitar and before publishing:

    python3 tools/apply_manual_overrides.py            # rewrite data.json
    python3 tools/apply_manual_overrides.py --check    # validate only

Standing override (user order 2026-12-31):
  IS-377 (recorded ISS-377) returned to operation on station 2 with no
  rates yet. It must stay visible in the station-2 partition (and in
  blocks / field SRP / search under both IS-377 and ISS-377), marked
  "تشغيل على محطة 2 — معدلاتها لسه ما ظهرتش", with zero rates, no
  "واقف WO" and no manual-stopped flag in any partition. While its
  gross is zero it stays out of the working count and station strength;
  the return is a transfer back, never a production increase. As soon
  as a sync brings gross > 0 the awaiting mark is dropped and the well
  enters the working count/strength naturally from its source rates.
  A sync must never bring back the WO stop or delete the well.
"""
import argparse
import json
import os
import sys
import tempfile

NAMES = {"IS-377", "ISS-377"}
STATUS = "تشغيل على محطة 2 — معدلاتها لسه ما ظهرتش"
NOTE = ("رجع تشغيل على محطة 2 في 2026-12-31 من غير معدلات — "
        "برّه عدد الشغالة والقوة لحد ما تظهر معدلاته، ورجوعه مش زيادة إنتاج")
# Partitions that carry the well. blocks_previous / top30_substitutions
# are historical comparison data and are left untouched.
SECTIONS = ["cpf2", "is99", "is7", "blocks", "top30", "srp_field"]
MANUAL_STOP_KEYS = ("manual_status", "manual_status_ar", "manual_note")


def is_377(row):
    return isinstance(row, dict) and row.get("name") in NAMES


def gross(row):
    try:
        return float(row.get("bfpd") or 0)
    except (TypeError, ValueError):
        return 0.0


def fix_row(row):
    """Strip the WO stop; mark awaiting-rates while gross is zero."""
    for key in MANUAL_STOP_KEYS:
        row.pop(key, None)
    if gross(row) > 0:
        # Rates have appeared: enter naturally, keep the source status
        # unless it still carries the old WO / awaiting wording.
        row.pop("awaiting_rates", None)
        row.pop("awaiting_note", None)
        status = row.get("status") or ""
        if "WO" in status or "لسه ما ظهرتش" in status:
            row["status"] = "Producer"
    else:
        row["bfpd"] = 0
        row["bopd"] = 0
        if "water" in row:
            row["water"] = 0
        if "bwpd" in row:
            row["bwpd"] = 0
        row["wc"] = None
        row["status"] = STATUS
        row["awaiting_rates"] = True
        row["awaiting_note"] = NOTE
    return row


def apply(data):
    # Station 2 is its home: never leave a copy on station 3.
    if isinstance(data.get("cpf3"), list):
        data["cpf3"] = [r for r in data["cpf3"] if not is_377(r)]

    found = {}
    for section in SECTIONS:
        rows = data.get(section)
        if not isinstance(rows, list):
            continue
        for row in rows:
            if is_377(row):
                fix_row(row)
                found[section] = row

    if "cpf2" not in found:
        # A sync dropped it: re-add to station 2 (West) from any other
        # partition's row, or as a zero-rate awaiting row.
        source = next(iter(found.values()), {})
        row = {
            "name": "ISS-377",
            "group": "West",
            "bfpd": source.get("bfpd", 0),
            "bopd": source.get("bopd", 0),
            "water": source.get("water", source.get("bwpd", 0)),
            "wc": source.get("wc"),
            "status": source.get("status", STATUS),
            "temp": source.get("temp"),
            "steam": source.get("steam"),
            "whp": source.get("whp"),
            "injP": source.get("injP"),
        }
        data.setdefault("cpf2", []).append(fix_row(row))
    return data


def strength(data):
    """Working station-2 wells exactly as app.js classify() counts them."""
    work = []
    for r in data.get("cpf2", []):
        s = (r.get("status") or "").lower()
        if r.get("awaiting_rates") or r.get("basin"):
            continue
        if any(k in s for k in ("steaming", "venting", "soaking")):
            continue
        if "producer" in s and gross(r) > 0:
            work.append(r)
    bf = sum(gross(r) for r in work)
    bo = sum(float(r.get("bopd") or 0) for r in work)
    return len(work), bf / 24 / 6.2898, bo / 24 / 6.2898


def check(data):
    problems = []
    if not any(is_377(r) for r in data.get("cpf2", [])):
        problems.append("ISS-377 missing from cpf2 partition")
    if any(is_377(r) for r in data.get("cpf3", [])):
        problems.append("ISS-377 present in cpf3 partition")
    for section in SECTIONS + ["cpf3"]:
        for row in data.get(section, []) if isinstance(data.get(section), list) else []:
            if not is_377(row):
                continue
            blob = json.dumps(row, ensure_ascii=False)
            if "واقف WO" in blob or "stopped_wo" in blob:
                problems.append(f"{section}: WO stop still present")
            if gross(row) == 0 and not row.get("awaiting_rates"):
                problems.append(f"{section}: zero gross without awaiting_rates")
            if gross(row) > 0 and row.get("awaiting_rates"):
                problems.append(f"{section}: rates present but still awaiting")
    return problems


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("path", nargs="?", default=os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "..", "data.json"))
    ap.add_argument("--check", action="store_true", help="validate only")
    args = ap.parse_args()
    path = os.path.normpath(args.path)

    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)

    if not args.check:
        apply(data)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(data, fh, ensure_ascii=False)
            os.chmod(tmp, 0o644)
            os.replace(tmp, path)
        except BaseException:
            if os.path.exists(tmp):
                os.unlink(tmp)
            raise

    problems = check(data)
    count, gross_m3h, oil_m3h = strength(data)
    print(f"cpf2 working={count} gross={gross_m3h:.2f} m3/h oil={oil_m3h:.2f} m3/h")
    for section in SECTIONS:
        for row in data.get(section, []) if isinstance(data.get(section), list) else []:
            if is_377(row):
                print(f"{section}: {row.get('name')} status={row.get('status')!r} "
                      f"bfpd={row.get('bfpd')} awaiting={bool(row.get('awaiting_rates'))}")
    if problems:
        print("PROBLEMS:", *problems, sep="\n  ")
        return 1
    print("OK: IS-377/ISS-377 returned on station 2, no WO stop anywhere")
    return 0


if __name__ == "__main__":
    sys.exit(main())
