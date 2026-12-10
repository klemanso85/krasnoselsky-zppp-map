#!/usr/bin/env python3
"""Import and geocode all shelters from ПланУкрытия (.xlsx) for Krasnoselsky District (SPb).

Strictly excludes Managing Company (col H), internal status notes (col E),
and Excel comments. Uses fast tiled Overpass building lookup (maps.mail.ru)
plus Nominatim fallback with local cache.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

# Main Krasnoselsky District bounding box + Khvoyny exclave bounding box
MAIN_BBOX = (59.67, 59.90, 30.00, 30.29)
KHVOYNY_BBOX = (59.62, 59.68, 29.95, 30.10)
COMBINED_VIEWBOX = "29.95,59.90,30.29,59.62"

OVERPASS_URL = "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
OVERPASS_TILES = [
    ("Юго-Запад / Балтийская жемчужина", (59.835, 30.11, 59.885, 30.26)),
    ("Солнечный город / Английская миля (СЗ)", (59.840, 30.05, 59.875, 30.115)),
    ("Сосновая Поляна / Урицк / Сергиево", (59.80, 30.05, 59.845, 30.25)),
    ("Горелово / Торики", (59.755, 30.08, 59.805, 30.22)),
    ("Красное Село / Дудергоф", (59.68, 30.03, 59.76, 30.16)),
    ("Хвойный", (59.62, 29.96, 59.68, 30.06)),
]

STREET_STOPWORDS = {
    "улица", "ул", "проспект", "пр", "шоссе", "ш", "бульвар", "переулок", "пер",
    "набережная", "наб", "санкт", "петербург", "город", "красное", "село", "горелово",
    "хвойный", "торики", "дудергоф", "сергиево", "дом", "д", "я", "й", "го",
}

TYPE_LABELS = {
    "shelter": "Убежище (ЗС ГО)",
    "pru": "ПРУ (ЗС ГО)",
    "group2_parking": "2 группа — Паркинг",
    "group2_basement": "2 группа — Подвал",
    "group3_parking": "3 группа — Паркинг",
    "group3_basement": "3 группа — Подвал",
}


def in_krasnoselsky(lat: float, lon: float) -> bool:
    in_main = MAIN_BBOX[0] <= lat <= MAIN_BBOX[1] and MAIN_BBOX[2] <= lon <= MAIN_BBOX[3]
    in_khv = KHVOYNY_BBOX[0] <= lat <= KHVOYNY_BBOX[1] and KHVOYNY_BBOX[2] <= lon <= KHVOYNY_BBOX[3]
    return in_main or in_khv


def clean_ws(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").replace("\xa0", " ")).strip()


def expand_col_range(ref: str) -> tuple[str, int]:
    m = re.match(r"^([A-Z]+)(\d+)$", ref)
    if not m:
        return "", 0
    return m.group(1), int(m.group(2))


def col_to_idx(col: str) -> int:
    val = 0
    for ch in col:
        val = val * 26 + (ord(ch) - ord("A") + 1)
    return val


def idx_to_col(idx: int) -> str:
    out = []
    while idx > 0:
        idx, rem = divmod(idx - 1, 26)
        out.append(chr(ord("A") + rem))
    return "".join(reversed(out))


def load_xlsx_sheet(xlsx_path: Path) -> dict[int, dict[str, str]]:
    ns = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(xlsx_path) as z:
        sst: list[str] = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root.findall("x:si", ns):
                sst.append("".join(t.text or "" for t in si.findall(".//x:t", ns)))

        sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
        rows: dict[int, dict[str, str]] = {}
        for row in sheet.findall(".//x:sheetData/x:row", ns):
            rnum = int(row.attrib["r"])
            vals: dict[str, str] = {}
            for c in row.findall("x:c", ns):
                col, _ = expand_col_range(c.attrib["r"])
                t = c.attrib.get("t")
                if t == "inlineStr":
                    is_el = c.find("x:is", ns)
                    if is_el is not None:
                        vals[col] = "".join(x.text or "" for x in is_el.findall(".//x:t", ns))
                else:
                    v = c.find("x:v", ns)
                    if v is not None and v.text is not None:
                        if t == "s":
                            vals[col] = sst[int(v.text)]
                        else:
                            vals[col] = v.text
            rows[rnum] = vals

        # Propagate merged cells (e.g., P1096:P1098)
        for mc in sheet.findall(".//x:mergeCells/x:mergeCell", ns):
            ref = mc.attrib.get("ref", "")
            if ":" not in ref:
                continue
            start_ref, end_ref = ref.split(":", 1)
            sc, sr = expand_col_range(start_ref)
            ec, er = expand_col_range(end_ref)
            if sr < 9 or not sc or not ec:
                continue
            top_val = rows.get(sr, {}).get(sc, "")
            if not top_val:
                continue
            for r in range(sr, er + 1):
                row_dict = rows.setdefault(r, {})
                for ci in range(col_to_idx(sc), col_to_idx(ec) + 1):
                    c_name = idx_to_col(ci)
                    if not row_dict.get(c_name):
                        row_dict[c_name] = top_val

    return rows


def clean_display_address(raw: str) -> str:
    s = clean_ws(raw)
    s = re.sub(r"^Санкт-Петербург,\s*", "", s, flags=re.IGNORECASE)
    # Remove duplicate "литера А, литера А" or "проспект проспект"
    s = re.sub(r"\bпроспект\s+проспект\b", "проспект", s, flags=re.IGNORECASE)
    s = re.sub(r",\s*литера\s+([А-Яа-яA-Za-z0-9]+),\s*литера\s+\1\b", r", литера \1", s, flags=re.IGNORECASE)
    s = re.sub(r"\s*,\s*", ", ", s)
    return s.strip(" ,")


def infer_district_part(raw_addr: str) -> str:
    low = raw_addr.lower()
    if "красное село" in low and "хвойный" in low:
        return "Хвойный"
    if "красное село" in low:
        return "Красное Село"
    if "горелово" in low:
        return "Горелово"
    if "торики" in low:
        return "Торики"
    if any(k in low for k in ("трибуца", "кононова", "коновалова", "катерников", "черокова", "матисова", "патриотов", "дудергофского канала")):
        return "Балтийская жемчужина"
    if any(k in low for k in ("героев", "балтийский", "ленинский", "кузнецова", "захарова", "казакова", "десантников", "доблести", "котина", "рихарда зорге", "брестский")):
        return "Юго-Запад"
    if any(k in low for k in ("пилютова", "тамбасова", "гарькавого", "пограничника", "новобелицкая", "пионерстроя", "2-я комсомольская", "добровольцев", "отважных", "чекистов")):
        return "Сосновая Поляна"
    if any(k in low for k in ("партизана германа", "авангардная", "ветеранов", "народного ополчения")):
        return "Урицк / Сосновая Поляна"
    if any(k in low for k in ("буденного", "кравченко", "лихолетова", "пчелинцева", "куликова", "павлинская", "стрельнинское")):
        return "Сергиево / Новосергиево"
    return "Красносельский район"


def format_assigned_house(row: dict[str, str]) -> dict[str, Any] | None:
    street = clean_ws(row.get("J", ""))
    house = clean_ws(row.get("K", ""))
    corp = clean_ws(row.get("L", ""))
    lit = clean_ws(row.get("M", ""))
    entr = clean_ws(row.get("N", ""))
    cap_raw = clean_ws(row.get("O", ""))
    cap = int(float(cap_raw)) if re.match(r"^\d+(\.0+)?$", cap_raw) else 0

    if not street and not house and not entr and cap == 0:
        return None
    if not street and not house:
        return None

    street = re.sub(r"\bпроспект\s+проспект\b", "проспект", street, flags=re.IGNORECASE)
    parts = [street]
    if house:
        parts.append(f"д. {house}")
    if corp:
        if "строение" in corp.lower() or "стр" in corp.lower():
            parts.append(corp)
        else:
            parts.append(f"корп. {corp}")
    if lit:
        if "строение" in lit.lower() or "стр" in lit.lower() or "литер" in lit.lower():
            parts.append(lit)
        elif re.match(r"^\d+$", lit):
            parts.append(f"стр. {lit}")
        else:
            parts.append(f"лит. {lit}")

    item: dict[str, Any] = {
        "address": ", ".join(parts),
        "count": cap,
    }
    if entr:
        item["entrances"] = entr
    return item


def parse_int_val(raw: str) -> int:
    s = clean_ws(raw)
    if re.match(r"^\d+(\.0+)?$", s):
        return int(float(s))
    return 0


def parse_excel_shelters(xlsx_path: Path) -> list[dict[str, Any]]:
    rows = load_xlsx_sheet(xlsx_path)
    records: list[dict[str, Any]] = []
    current: dict[str, Any] | None = None

    for r in range(9, 1145):
        v = rows.get(r, {})
        if not v:
            continue
        col_b = clean_ws(v.get("B", ""))
        col_c = clean_ws(v.get("C", ""))
        col_d = clean_ws(v.get("D", ""))
        col_f = clean_ws(v.get("F", ""))
        col_g = clean_ws(v.get("G", ""))
        col_n = clean_ws(v.get("N", ""))
        col_p = clean_ws(v.get("P", ""))
        cap = parse_int_val(v.get("O", ""))

        if col_b.lower() == "повтор":
            continue

        if col_d:
            if "в том числе" in col_c.lower():
                # Embedded ПРУ or Убежище inside parent building
                if current is not None:
                    inc_type = "Убежище" if "убеж" in col_f.lower() else "ПРУ"
                    # Extract room / location detail after building address
                    room = ""
                    m_room = re.search(r"(пом\.?\s*.*|\d+\s*н\.?ч\.?.*)$", col_d, flags=re.IGNORECASE)
                    if m_room:
                        room = clean_ws(m_room.group(1))
                    current["includedStructures"].append({
                        "type": inc_type,
                        "inventoryNumber": col_g,
                        "room": room,
                        "entrances": col_n,
                        "capacity": cap,
                    })
                    current["capacity"] += cap
                    if col_n and not current["entrances"]:
                        current["entrances"] = col_n
                    if col_p and col_p not in current["note"]:
                        current["note"] = f"{current['note']}; {col_p}".strip("; ")
                    ah = format_assigned_house(v)
                    if ah:
                        current["assignedHouses"].append(ah)
                continue

            # Start new main shelter record
            addr_clean = clean_display_address(col_d)
            plan_num = col_b or col_c
            is_inv = bool(re.search(r"\d", col_g))

            current = {
                "id": f"ZPPP-{len(records) + 1:04d}",
                "planNumber": plan_num,
                "address": addr_clean,
                "rawAddress": clean_ws(col_d),
                "districtPart": infer_district_part(col_d),
                "group": col_f,
                "objectKind": ("Убежище" if "убеж" in col_f.lower() else ("ПРУ" if "пру" in col_f.lower() else col_g)),
                "inventoryNumber": col_g if is_inv else "",
                "entrances": col_n,
                "capacity": cap,
                "note": col_p,
                "includedStructures": [],
                "assignedHouses": [],
                "isDemo": False,
            }
            ah = format_assigned_house(v)
            if ah:
                current["assignedHouses"].append(ah)
            records.append(current)
        else:
            # Continuation row: assigned houses & capacity for current shelter
            if current is not None:
                current["capacity"] += cap
                if col_p and col_p not in current["note"]:
                    current["note"] = f"{current['note']}; {col_p}".strip("; ")
                ah = format_assigned_house(v)
                if ah:
                    current["assignedHouses"].append(ah)

    # Finalize type classification & color category
    for rec in records:
        grp = rec["group"].strip()
        kind = rec["objectKind"].strip()
        incs = rec["includedStructures"]

        # Special case: row 459 (Суворова ул., д. 2) has empty group/kind, embedded ПРУ 6018-78
        if not grp and incs:
            first_inc = incs[0]
            grp = first_inc["type"]
            rec["group"] = grp
            rec["objectKind"] = grp
            if not rec["inventoryNumber"] and first_inc["inventoryNumber"]:
                rec["inventoryNumber"] = first_inc["inventoryNumber"]

        has_shelter = "убеж" in grp.lower() or any(i["type"] == "Убежище" for i in incs)
        has_pru = "пру" in grp.lower() or any(i["type"] == "ПРУ" for i in incs)
        is_parking = "паркинг" in kind.lower()
        is_basement = "подвал" in kind.lower()

        rec["hasShelter"] = has_shelter
        rec["hasPru"] = has_pru
        rec["hasBasement"] = is_basement
        rec["hasParking"] = is_parking

        if "убеж" in grp.lower():
            rec["type"] = "shelter"
            rec["typeLabel"] = TYPE_LABELS["shelter"]
        elif "пру" in grp.lower():
            rec["type"] = "pru"
            rec["typeLabel"] = TYPE_LABELS["pru"]
        elif has_shelter:
            rec["type"] = "shelter"
            rec["typeLabel"] = f"Подвал ({grp} гр.) + Убежище" if grp else TYPE_LABELS["shelter"]
        elif has_pru:
            rec["type"] = "pru"
            rec["typeLabel"] = f"Подвал ({grp} гр.) + ПРУ" if grp else TYPE_LABELS["pru"]
        elif grp == "2" and is_parking:
            rec["type"] = "group2_parking"
            rec["typeLabel"] = TYPE_LABELS["group2_parking"]
        elif grp == "2":
            rec["type"] = "group2_basement"
            rec["typeLabel"] = TYPE_LABELS["group2_basement"]
        elif grp == "3" and is_parking:
            rec["type"] = "group3_parking"
            rec["typeLabel"] = TYPE_LABELS["group3_parking"]
        else:
            rec["type"] = "group3_basement"
            rec["typeLabel"] = TYPE_LABELS["group3_basement"]

        if not rec["objectKind"]:
            rec["objectKind"] = rec["typeLabel"]

    return records


def normalize_street_tokens(raw_street: str) -> set[str]:
    s = raw_street.lower().replace("ё", "е")
    s = s.replace("моркой пехоты", "морской пехоты")
    s = s.replace("2-я комсомольская", "2 комсомольская")
    s = s.replace("1-го мая", "первого мая").replace("1 мая", "первого мая")
    tokens = set(re.findall(r"[а-яa-z0-9]+", s))
    return {t for t in tokens if t not in STREET_STOPWORDS and (len(t) > 1 or t.isdigit())}


def normalize_housenumber(raw: str) -> str:
    s = raw.lower().replace("ё", "е")
    s = re.sub(r"\b(клрп|корп|кор)\b\.?", "корпус", s)
    s = re.sub(r"\s*литер[а]?\s*[а-яa-z0-9]+.*$", "", s)
    s = re.sub(r",?\s*пом\.?.*$", "", s)
    s = re.sub(r"\bкорпус\s*", "к", s)
    s = re.sub(r"\bстроение\s*", "с", s)
    s = re.sub(r"\bстр\.?\s*", "с", s)
    s = re.sub(r"\bдом\s*", "", s)
    s = re.sub(r"[\s,]+", "", s)
    return s


def parse_shelter_addr_parts(raw_addr: str) -> tuple[set[str], str, str, str, str]:
    """Return (street_tokens, house_num, corp_num, str_num, locality)."""
    s = raw_addr.lower().replace("ё", "е")
    s = s.replace("моркой пехоты", "морской пехоты")
    s = re.sub(r"\b(клрп|корп|кор)\b\.?", "корпус ", s)
    s = re.sub(r"\bпроспект\s+проспект\b", "проспект", s)
    s = re.sub(r"\(до\s+01\.11\.2022[^)]*\)", "", s)
    s = re.sub(r"\([^)]*\)", "", s)

    locality = "spb"
    if "хвойный" in s:
        locality = "khvoyny"
    elif "красное село" in s:
        locality = "krasnoe_selo"
    elif "горелово" in s:
        locality = "gorelovo"
    elif "торики" in s:
        locality = "toriki"

    # Extract house / corpus / stroenie
    house = ""
    corp = ""
    stroenie = ""

    m_corp = re.search(r"корпус\s*([0-9]+)", s)
    if m_corp:
        corp = m_corp.group(1)
    m_str = re.search(r"(?:строение|стр\.?)\s*([0-9]+)", s)
    if m_str:
        stroenie = m_str.group(1)

    m_house = re.search(
        r"(?:дом|шоссе|улица|проспект|переулок|бульвар|хвойный)\s*,?\s*"
        r"([0-9]+(?:\s*/\s*[0-9]+|\s*[а-яa-z](?![а-яa-z])|-[0-9]+)?)",
        s,
    )
    if m_house:
        house = re.sub(r"\s+", "", m_house.group(1))
    else:
        m_fb = re.search(r",\s*([0-9]+(?:/[0-9]+|[а-яa-z](?![а-яa-z])|-[0-9]+)?)", s)
        if m_fb:
            house = re.sub(r"\s+", "", m_fb.group(1))

    # Extract street portion (before дом / house number)
    street_part = re.sub(r",?\s*(?:дом|корпус|литер|строение|пом\.).*$", "", s)
    if house:
        street_part = re.sub(r",?\s*" + re.escape(house) + r".*$", "", street_part)
    street_tokens = normalize_street_tokens(street_part)
    return street_tokens, house, corp, stroenie, locality


def fetch_osm_tile(name: str, bbox: tuple[float, float, float, float]) -> list[dict[str, Any]]:
    s_lat, w_lon, n_lat, e_lon = bbox
    query = (
        f'[out:json][timeout:25];'
        f'(way["addr:street"]["addr:housenumber"]({s_lat},{w_lon},{n_lat},{e_lon});'
        f'node["addr:street"]["addr:housenumber"]({s_lat},{w_lon},{n_lat},{e_lon}););'
        f'out center tags;'
    )
    req = urllib.request.Request(
        OVERPASS_URL,
        data=("data=" + urllib.parse.quote(query)).encode("utf-8"),
        headers={"User-Agent": "KrasnoselskyZpppMap/1.0"},
    )
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=35) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            elems = payload.get("elements", [])
            out: list[dict[str, Any]] = []
            for el in elems:
                tags = el.get("tags", {})
                street = tags.get("addr:street") or tags.get("addr:place") or ""
                hn = tags.get("addr:housenumber") or ""
                lat = el.get("lat") or el.get("center", {}).get("lat")
                lon = el.get("lon") or el.get("center", {}).get("lon")
                if street and hn and lat and lon:
                    out.append({
                        "street": street,
                        "housenumber": hn,
                        "city": tags.get("addr:city") or "",
                        "suburb": tags.get("addr:suburb") or "",
                        "lat": round(float(lat), 6),
                        "lon": round(float(lon), 6),
                    })
            print(f"Overpass tile '{name}': +{len(out)} buildings")
            return out
        except Exception as exc:
            print(f"Overpass tile '{name}' attempt {attempt+1} failed: {exc}")
            time.sleep(2)
    return []


def fetch_osm_buildings(cache_path: Path) -> list[dict[str, Any]]:
    if cache_path.exists():
        data = json.loads(cache_path.read_text(encoding="utf-8"))
        if len(data) > 2000:
            nw_count = sum(1 for b in data if b["lat"] >= 59.845 and b["lon"] <= 30.11)
            if nw_count >= 50:
                return data
            # Incrementally fetch only the NW tile if missing from existing cache
            nw_buildings = fetch_osm_tile(*OVERPASS_TILES[1])
            if nw_buildings:
                seen_keys = {(b["street"], b["housenumber"], b["lat"], b["lon"]) for b in data}
                added = 0
                for b in nw_buildings:
                    k = (b["street"], b["housenumber"], b["lat"], b["lon"])
                    if k not in seen_keys:
                        seen_keys.add(k)
                        data.append(b)
                        added += 1
                print(f"Merged {added} new NW buildings into {cache_path.name}")
                cache_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            return data

    buildings: list[dict[str, Any]] = []
    seen_keys: set[tuple[Any, ...]] = set()
    for name, bbox in OVERPASS_TILES:
        for b in fetch_osm_tile(name, bbox):
            k = (b["street"], b["housenumber"], b["lat"], b["lon"])
            if k not in seen_keys:
                seen_keys.add(k)
                buildings.append(b)

    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(buildings, ensure_ascii=False), encoding="utf-8")
    return buildings


def build_osm_index(buildings: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    index: dict[str, list[dict[str, Any]]] = {}
    for b in buildings:
        st_tokens = normalize_street_tokens(b["street"])
        hn_norm = normalize_housenumber(b["housenumber"])
        b["_st_tokens"] = st_tokens
        b["_hn_norm"] = hn_norm
        # Primary index key on leading digits of housenumber
        m_num = re.match(r"^(\d+)", hn_norm)
        num_key = m_num.group(1) if m_num else hn_norm
        for tok in st_tokens:
            if len(tok) >= 3:
                index.setdefault(f"{tok}|{num_key}", []).append(b)
    return index


def match_in_osm_index(raw_addr: str, index: dict[str, list[dict[str, Any]]]) -> tuple[float | None, float | None]:
    st_tokens, house, corp, stroenie, locality = parse_shelter_addr_parts(raw_addr)
    if not st_tokens or not house:
        return None, None

    m_num = re.match(r"^(\d+)", house)
    num_key = m_num.group(1) if m_num else house

    # Gather candidate buildings sharing any meaningful street token + house base number
    candidates: list[dict[str, Any]] = []
    seen_obj_ids: set[int] = set()
    for tok in sorted(st_tokens, key=len, reverse=True):
        if len(tok) < 3:
            continue
        for b in index.get(f"{tok}|{num_key}", []):
            if id(b) not in seen_obj_ids:
                seen_obj_ids.add(id(b))
                candidates.append(b)
        if candidates:
            break

    if not candidates:
        return None, None

    # Build expected house variants
    expected_variants = set()
    base = house.replace("-", "")
    if corp and stroenie:
        expected_variants.add(f"{house}к{corp}с{stroenie}")
        expected_variants.add(f"{house}к{corp}")
    elif corp:
        expected_variants.add(f"{house}к{corp}")
    elif stroenie:
        expected_variants.add(f"{house}с{stroenie}")
        expected_variants.add(f"{house}к{stroenie}")
    else:
        expected_variants.add(house)
        expected_variants.add(base)

    best_score = -1
    best_b: dict[str, Any] | None = None

    for b in candidates:
        b_tokens = b["_st_tokens"]
        overlap = len(st_tokens & b_tokens)
        if overlap == 0:
            continue
        # Require full token match unless single-word street typo
        if not st_tokens.issubset(b_tokens) and overlap < max(1, len(st_tokens) - 1):
            continue

        hn = b["_hn_norm"]
        hn_base_no_lit = re.sub(r"[а-яa-z]+$", "", hn) if not re.search(r"[кс]\d+$", hn) else hn

        score = overlap * 10
        slash_base = house.split("/")[0] if "/" in house else ""
        if hn in expected_variants:
            score += 100
        elif hn_base_no_lit in expected_variants:
            score += 80
        elif corp and f"{house}к{corp}" in hn:
            score += 75
        elif stroenie and (f"{house}с{stroenie}" in hn or hn == house or (corp and hn == f"{house}к{corp}")):
            score += 70
        elif corp == "1" and not stroenie and hn == house:
            score += 55
        elif slash_base and (hn == slash_base or hn.startswith(f"{slash_base}/")):
            score += 55
        elif not corp and not stroenie and re.match(r"^" + re.escape(house) + r"([а-я]|к1|с1)?$", hn):
            score += 50
        else:
            continue

        # Locality / spatial disambiguation (e.g., ул. Лермонтова exists in Красное Село & Хвойный)
        lat, lon = b["lat"], b["lon"]
        if locality == "khvoyny":
            if KHVOYNY_BBOX[0] <= lat <= KHVOYNY_BBOX[1]:
                score += 60
            else:
                score -= 50
        elif locality == "krasnoe_selo":
            if 59.70 <= lat <= 59.765 and 30.04 <= lon <= 30.15:
                score += 60
            else:
                score -= 40
        elif locality == "gorelovo":
            if 59.76 <= lat <= 59.81:
                score += 60
            else:
                score -= 40
        elif locality == "spb":
            if lat >= 59.80:
                score += 20

        if score > best_score:
            best_score = score
            best_b = b

    if best_b and best_score >= 60:
        return best_b["lat"], best_b["lon"]
    return None, None


def clean_nominatim_query(raw_addr: str) -> str:
    s = clean_ws(raw_addr)
    s = re.sub(r"\([^)]*\)", "", s)
    s = re.sub(r"\bпроспект\s+проспект\b", "проспект", s, flags=re.IGNORECASE)
    s = s.replace("Моркой Пехоты", "Морской Пехоты").replace("моркой пехоты", "Морской Пехоты")
    s = re.sub(r"\b(клрп|корп|кор)\b\.?", "корпус ", s, flags=re.IGNORECASE)
    s = re.sub(r",?\s*пом\.?.*$", "", s, flags=re.IGNORECASE)
    s = re.sub(r",?\s*\d+\s*н\.?ч\.?.*$", "", s, flags=re.IGNORECASE)
    s = re.sub(r",?\s*литер[а]?\s+[А-Яа-яA-Za-z0-9\s]+$", "", s, flags=re.IGNORECASE)
    s = re.sub(r"\bдом\s+", "", s, flags=re.IGNORECASE)
    return clean_ws(s).strip(" ,")


def geocode_nominatim(raw_addr: str, cache: dict[str, dict[str, float]], cache_path: Path) -> tuple[float | None, float | None]:
    q = clean_nominatim_query(raw_addr)
    if not q:
        return None, None
    key = q.lower()
    if key in cache:
        hit = cache[key]
        return hit["lat"], hit["lon"]

    params = urllib.parse.urlencode({
        "q": q,
        "format": "json",
        "limit": 1,
        "viewbox": COMBINED_VIEWBOX,
        "bounded": 1,
        "accept-language": "ru",
    })
    url = f"https://nominatim.openstreetmap.org/search?{params}"
    req = urllib.request.Request(url, headers={"User-Agent": "KrasnoselskyZpppMap/1.0 (plan-importer)"})
    time.sleep(1.05)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None, None

    if not payload:
        # Retry without строение
        q2 = re.sub(r",?\s*строение\s*\d+", "", q, flags=re.IGNORECASE).strip(" ,")
        if q2 and q2 != q:
            return geocode_nominatim(q2, cache, cache_path)
        return None, None

    lat = round(float(payload[0]["lat"]), 6)
    lon = round(float(payload[0]["lon"]), 6)
    if not in_krasnoselsky(lat, lon):
        return None, None

    cache[key] = {"lat": lat, "lon": lon}
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")
    return lat, lon


def build_addresses_catalog(buildings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[str] = set()
    catalog: list[dict[str, Any]] = []
    for b in buildings:
        lat, lon = b["lat"], b["lon"]
        if not in_krasnoselsky(lat, lon):
            continue
        st = clean_ws(b["street"])
        hn = clean_ws(b["housenumber"])
        if not st or not hn:
            continue
        if KHVOYNY_BBOX[0] <= lat <= KHVOYNY_BBOX[1]:
            part = "Хвойный"
        elif lat < 59.765:
            part = "Красное Село"
        elif lat < 59.805:
            part = "Горелово"
        else:
            part = ""
        label = f"{st}, д. {hn}" + (f" ({part})" if part else "")
        norm_key = label.lower().replace("ё", "е")
        if norm_key not in seen:
            seen.add(norm_key)
            catalog.append({"label": label, "lat": lat, "lon": lon})
    catalog.sort(key=lambda x: x["label"])
    return catalog


def load_manual_coords(csv_path: Path) -> dict[str, tuple[float, float]]:
    overrides: dict[str, tuple[float, float]] = {}
    if not csv_path.exists():
        return overrides
    raw = csv_path.read_bytes()
    text = None
    for enc in ("utf-8-sig", "utf-8", "cp1251"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        return overrides
    lines = text.splitlines()
    if not lines:
        return overrides
    delim = ";" if lines[0].count(";") >= lines[0].count(",") else ","
    reader = csv.DictReader(lines, delimiter=delim)
    for row in reader:
        addr = clean_display_address(row.get("address") or row.get("адрес") or "")
        lat_s = (row.get("lat") or row.get("широта") or "").strip().replace(",", ".")
        lon_s = (row.get("lon") or row.get("долгота") or "").strip().replace(",", ".")
        if not addr or not lat_s or not lon_s:
            continue
        try:
            lat, lon = round(float(lat_s), 6), round(float(lon_s), 6)
        except ValueError:
            continue
        if in_krasnoselsky(lat, lon):
            overrides[addr.lower()] = (lat, lon)
    return overrides


def main() -> int:
    parser = argparse.ArgumentParser(description="Импорт плана укрытий Красносельского района из XLSX")
    parser.add_argument("--input", "-i", required=True, help="Путь к .xlsx файлу")
    parser.add_argument(
        "--out-dir",
        default=str(Path(__file__).resolve().parent.parent / "data"),
        help="Каталог для записи shelters.json/.js и addresses.json/.js",
    )
    args = parser.parse_args()

    xlsx_path = Path(args.input)
    out_dir = Path(args.out_dir)
    scripts_dir = Path(__file__).resolve().parent
    osm_cache_path = scripts_dir / "osm_krasnoselsky_buildings.json"
    nom_cache_path = scripts_dir / "geocode_cache.json"
    manual_coords_path = out_dir / "manual_coords.csv"
    report_path = scripts_dir.parent / "geocoding_report.csv"

    print("1. Чтение Excel...")
    raw_records = parse_excel_shelters(xlsx_path)
    print(f"   Извлечено основных объектов: {len(raw_records)}")

    manual_coords = load_manual_coords(manual_coords_path)
    if manual_coords:
        print(f"   Загружено ручных координат (manual_coords.csv): {len(manual_coords)}")

    print("2. Загрузка справочника зданий Красносельского района из OSM (Overpass)...")
    buildings = fetch_osm_buildings(osm_cache_path)
    osm_index = build_osm_index(buildings)
    print(f"   Зданий в локальном индексе: {len(buildings)}")

    nom_cache: dict[str, dict[str, float]] = {}
    if nom_cache_path.exists():
        try:
            nom_cache = json.loads(nom_cache_path.read_text(encoding="utf-8"))
        except Exception:
            nom_cache = {}

    mapped: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []
    manual_hits = 0
    osm_hits = 0
    nom_hits = 0

    for rec in raw_records:
        m_key = rec["address"].lower()
        if m_key in manual_coords:
            lat, lon = manual_coords[m_key]
            manual_hits += 1
        else:
            lat, lon = match_in_osm_index(rec["rawAddress"], osm_index)
            if lat is not None and lon is not None and in_krasnoselsky(lat, lon):
                osm_hits += 1
            else:
                lat, lon = geocode_nominatim(rec["rawAddress"], nom_cache, nom_cache_path)
                if lat is not None and lon is not None and in_krasnoselsky(lat, lon):
                    nom_hits += 1
                else:
                    issues.append({
                        "planNumber": rec["planNumber"],
                        "address": rec["address"],
                        "rawAddress": rec["rawAddress"],
                        "reason": "Не найден в OSM и Nominatim",
                    })
                    continue

        rec["lat"] = lat
        rec["lon"] = lon
        del rec["rawAddress"]
        mapped.append(rec)

    # Re-assign sequential IDs
    for idx, rec in enumerate(mapped, start=1):
        rec["id"] = f"ZPPP-{idx:04d}"

    out_dir.mkdir(parents=True, exist_ok=True)
    shelters_json = json.dumps(mapped, ensure_ascii=False, indent=2)
    (out_dir / "shelters.json").write_text(shelters_json, encoding="utf-8")
    (out_dir / "shelters.js").write_text(f"window.SHELTERS_DATA = {shelters_json};\n", encoding="utf-8")

    # Build full district addresses catalog for fast local autocomplete
    addresses = build_addresses_catalog(buildings)
    addr_json = json.dumps(addresses, ensure_ascii=False)
    (out_dir / "addresses.json").write_text(addr_json, encoding="utf-8")
    (out_dir / "addresses.js").write_text(f"window.ADDRESSES_DATA = {addr_json};\n", encoding="utf-8")

    with report_path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=["planNumber", "address", "rawAddress", "reason"], delimiter=";")
        writer.writeheader()
        writer.writerows(issues)

    print(f"3. Итоги импорта:")
    print(f"   Всего в таблице:   {len(raw_records)}")
    print(f"   Нанесено на карту: {len(mapped)} (manual_coords: {manual_hits}, OSM Overpass: {osm_hits}, Nominatim: {nom_hits})")
    print(f"   Не распознано:     {len(issues)} (подробности в {report_path})")
    print(f"   Адресов в поиске:  {len(addresses)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
