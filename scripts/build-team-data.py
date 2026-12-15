"""Materialise the appointment sheets of Data/Tracker.xlsx as JSON.

'Team Appointment' drives the org tree; 'Lok Sabha Pravasi' supplies the
cluster/pravasi statuses that live on a separate sheet. The source workbook is
deliberately excluded from Git (and from GitHub Pages), so this script is a
local maintenance tool: run it after the tracker changes and commit the
generated public/team-appointments.json and public/tracker-summary.json.

Only the Python standard library is used: XLSX is a ZIP of XML parts.
"""

import json
import re
import zipfile
import xml.etree.ElementTree as ET
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "Data" / "Tracker.xlsx"
TARGET = ROOT / "public" / "team-appointments.json"
SUMMARY_TARGET = ROOT / "public" / "tracker-summary.json"
MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
NS = {"m": MAIN_NS}
REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


def shared_strings(archive):
    if "xl/sharedStrings.xml" not in archive.namelist():
        return []
    root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
    return [
        "".join(node.text or "" for node in item.iter(f"{{{MAIN_NS}}}t"))
        for item in root.findall("m:si", NS)
    ]


def cell_value(cell, strings):
    ref = cell.attrib.get("r", "")
    match = re.match(r"([A-Z]+)", ref)
    if not match:
        return "", ""
    column = match.group(1)
    kind = cell.attrib.get("t")
    value = cell.find("m:v", NS)
    inline = cell.find("m:is", NS)
    if kind == "s" and value is not None:
        text = strings[int(value.text)]
    elif kind == "inlineStr" and inline is not None:
        text = "".join(node.text or "" for node in inline.iter(f"{{{MAIN_NS}}}t"))
    elif value is not None:
        text = value.text or ""
    else:
        text = ""
    return column, text.strip()


def normalise_mobile(value):
    if not value:
        return ""
    try:
        return format(Decimal(value), "f").split(".")[0]
    except Exception:
        return value


def as_text(value):
    return "" if value in {"-", "—", "NaN"} else value


def load_sheet(name):
    with zipfile.ZipFile(SOURCE) as archive:
        strings = shared_strings(archive)
        workbook = ET.fromstring(archive.read("xl/workbook.xml"))
        rels = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
        targets = {item.attrib["Id"]: item.attrib["Target"] for item in rels}
        sheets = list(workbook.find("m:sheets", NS))
        sheet = next(item for item in sheets if item.attrib.get("name") == name)
        target = targets[sheet.attrib[REL_NS]].lstrip("/")
        if not target.startswith("xl/"):
            target = "xl/" + target
        return strings, ET.fromstring(archive.read(target))


def load_rows():
    strings, sheet_root = load_sheet("Team Appointment")

    rows = []
    for row in sheet_root.find("m:sheetData", NS):
        number = int(row.attrib.get("r", 0))
        if number < 4:
            continue
        cells = {}
        for cell in row.findall("m:c", NS):
            column, value = cell_value(cell, strings)
            if value:
                cells[column] = value
        rows.append(cells)
    return rows


def load_lok_sabha_posts():
    """Read the 20 cluster and 80 Lok Sabha Pravasi posts from their own sheet.

    These were moved out of 'Team Appointment' but the workbook's Summary sheet
    still counts them from 'Lok Sabha Pravasi'. Reading the same sheet keeps the
    cluster/pravasi status (including the 3 pending seats) current.
    """
    sheet_name = None
    for name in ("Cluster & Lok Sabha Pravasi", "Lok Sabha Pravasi"):
        try:
            strings, sheet_root = load_sheet(name)
            sheet_name = name
            break
        except StopIteration:
            continue
    else:
        raise KeyError("Could not find Lok Sabha Pravasi sheet in tracker")

    # Locate columns by header so the parser survives tracker column shifts.
    header = {}
    status_col = saral_col = None
    for row in sheet_root.find("m:sheetData", NS):
        number = int(row.attrib.get("r", 0))
        if number != 1:
            continue
        for cell in row.findall("m:c", NS):
            column, value = cell_value(cell, strings)
            if value:
                header[column] = value.strip().lower()
        break
    for column, value in header.items():
        if value == "status":
            status_col = column
        elif "entered on saral" in value:
            saral_col = column
    # Fallback to known layouts when headers are missing/unexpected.
    if not status_col or not saral_col:
        if sheet_name == "Cluster & Lok Sabha Pravasi":
            status_col, saral_col = "M", "N"
        else:
            status_col, saral_col = "K", "L"

    posts = []
    for row in sheet_root.find("m:sheetData", NS):
        number = int(row.attrib.get("r", 0))
        if number < 3:
            continue
        cells = {}
        for cell in row.findall("m:c", NS):
            column, value = cell_value(cell, strings)
            if value:
                cells[column] = value
        kind = cells.get("B", "")
        if kind == "Lok Sabha Cluster Pravasi":
            level = "Lok Sabha Cluster"
        elif kind == "Lok Sabha Pravasi":
            level = "Lok Sabha Pravasi"
        else:
            continue
        posts.append({
            "level": level,
            "status": cells.get(status_col, ""),
            "saral": cells.get(saral_col, ""),
        })
    return posts


def build_summary(rows, lok_sabha_posts):
    """Derive the headline numbers from the full appointment sheets.

    The workbook's Summary sheet uses COUNTIFS over short ranges ($B$4:$B24 and
    $F$4:$F24) that were never extended as the team grew past 1,200 rows. Its
    cached values are therefore stale (e.g. 0/20 clusters while the sheet has
    all 20 appointed). Computing from the same rows that drive the map keeps
    every number in sync, and the cluster/pravasi posts are read from their own
    'Lok Sabha Pravasi' sheet because they no longer sit in 'Team Appointment'.
    """
    appointed = [row for row in rows if "appoint" in row["status"].lower()]
    appointed_posts = [row for row in lok_sabha_posts if "appoint" in row["status"].lower()]

    def at(level, appointed_only=False):
        source = appointed if appointed_only else rows
        return [row for row in source if row["level"] == level]

    def saral_count(items):
        return sum(1 for row in items if str(row.get("saral", "")).strip().lower() == "yes")

    def entry(target, posts, persons, saral):
        return {
            "target": target,
            "appointed": posts,
            "pending": max(0, target - posts),
            "personsAppointed": persons,
            "enteredSaral": saral,
        }

    zone_rows = at("Zone", True)
    cluster_rows = [row for row in appointed_posts if row["level"] == "Lok Sabha Cluster"]
    pravasi_rows = [row for row in appointed_posts if row["level"] == "Lok Sabha Pravasi"]
    vs_appointed = at("Vidhan Sabha", True)

    # A Vidhan Sabha team is counted once its संयोजक is appointed; the
    # सह-संयोजक rows are the additional persons in that team.
    vs_teams = {
        row["ac"]
        for row in vs_appointed
        if row["ac"] and row["role"] == "संयोजक"
    }

    zone = entry(6, len(zone_rows), len(zone_rows), saral_count(zone_rows))
    cluster = entry(20, len(cluster_rows), len(cluster_rows), saral_count(cluster_rows))
    pravasi = entry(80, len(pravasi_rows), len(pravasi_rows), saral_count(pravasi_rows))
    vidhan_sabha = entry(403, len(vs_teams), len(vs_appointed), saral_count(vs_appointed))

    total_posts = (
        zone["appointed"]
        + cluster["appointed"]
        + pravasi["appointed"]
        + vidhan_sabha["appointed"]
    )
    # The headline total counts only the four appointment levels above
    # (6 + 20 + 77 + 1219 = 1322). Counting every Appointed row would also
    # pick up the Pradesh and zone Pravasi names that sit outside those
    # targets, so keep the total level-wise.
    persons = (
        zone["personsAppointed"]
        + cluster["personsAppointed"]
        + pravasi["personsAppointed"]
        + vidhan_sabha["personsAppointed"]
    )
    saral = (
        zone["enteredSaral"]
        + cluster["enteredSaral"]
        + pravasi["enteredSaral"]
        + vidhan_sabha["enteredSaral"]
    )
    total = entry(509, total_posts, persons, saral)

    return {
        "zone": zone,
        "cluster": cluster,
        "pravasi": pravasi,
        "vidhanSabha": vidhan_sabha,
        "total": total,
    }


def build():
    raw_rows = load_rows()
    lok_sabha_posts = load_lok_sabha_posts()
    level = zone = zila = ac = ""
    rows = []
    zone_order = []
    for cells in raw_rows:
        if cells.get("B"):
            level = cells["B"]
        if cells.get("C"):
            zone = as_text(cells["C"])
        if cells.get("D"):
            zila = as_text(cells["D"])
        if cells.get("E"):
            ac = as_text(cells["E"])

        name = cells.get("G", "")
        if not name:
            continue
        if level == "Zone" and zone and zone not in zone_order:
            zone_order.append(zone)

        rows.append({
            "level": level,
            "zone": zone,
            "zila": zila,
            "ac": ac,
            "role": cells.get("F", ""),
            "name": name,
            "status": cells.get("H", ""),
            "callingStatus": as_text(cells.get("I", "")),
            "verification": cells.get("J", ""),
            "dutyInfo": as_text(cells.get("K", "")),
            "designation": cells.get("L", ""),
            "mobile": normalise_mobile(cells.get("M", "")),
            "saral": cells.get("N", ""),
        })

    assembly_rows = [row for row in rows if row["level"] == "Vidhan Sabha"]
    appointed = sum(1 for row in rows if "appoint" in row["status"].lower())
    totals = {
        "names": len(rows),
        "appointed": appointed,
        "pending": len(rows) - appointed,
        "zones": sum(1 for row in rows if row["level"] == "Zone"),
        "zoneTarget": 6,
        "zilas": len({row["zila"] for row in assembly_rows if row["zila"]}),
        "acs": len({row["ac"] for row in assembly_rows if row["ac"]}),
        "acsTarget": 403,
        "contacted": sum(1 for row in rows if row["callingStatus"] == "संपर्क हुआ"),
        "verified": sum(1 for row in rows if row["verification"] == "Verified"),
        "notVerified": sum(1 for row in rows if row["verification"] == "Not Verified"),
        "dutyYes": sum(1 for row in rows if row["dutyInfo"] == "हाँ"),
    }

    payload = {"totals": totals, "zoneOrder": zone_order, "rows": rows}
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{TARGET.relative_to(ROOT)}: {len(rows)} rows, {totals['acs']} Vidhan Sabha teams")

    summary = build_summary(rows, lok_sabha_posts)
    SUMMARY_TARGET.write_text(
        json.dumps(summary, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    print(
        f"{SUMMARY_TARGET.relative_to(ROOT)}: "
        f"{summary['zone']['appointed']}/{summary['zone']['target']} zones, "
        f"{summary['cluster']['appointed']}/{summary['cluster']['target']} clusters, "
        f"{summary['pravasi']['appointed']}/{summary['pravasi']['target']} pravasi, "
        f"{summary['vidhanSabha']['appointed']}/{summary['vidhanSabha']['target']} "
        f"Vidhan Sabha, {summary['total']['personsAppointed']} persons appointed"
    )


if __name__ == "__main__":
    build()
