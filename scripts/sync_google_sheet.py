#!/usr/bin/env python3
"""Sync Krasnoselsky District shelters from a Google Sheet (CSV export) into data/shelters.json + .js.

Strictly ignores Managing Company (УК / Управляющая организация) and internal columns.
Reuses coordinates from manual_coords.csv and existing shelters.json before calling Nominatim.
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
from pathlib import Path
from typing import Any

MAIN_BBOX = (59.67, 59.90, 30.00, 30.29)
KHVOYNY_BBOX = (59.62, 59.68, 29.95, 30.10)
COMBINED_VIEWBOX = "29.95,59.90,30.29,59.62"

TYPE_LABELS = {
    "shelter": "Убежище (ЗС ГО)",
    "pru": "ПРУ (ЗС ГО)",
    "group2_parking": "2 группа — Паркинг",
    "group2_basement": "2 группа — Подвал",
    "group3_parking": "3 группа — Паркинг",
    "group3_basement": "3 группа — Подвал",
}

FORBIDDEN_HEADERS = {
    "ук", "управляющая", "управляющая организация", "управляющая компания",
    "uk", "managingorg", "managing_org", "statusnote", "переписка",
}

HEADER_ALIASES = {
    "planNumber": {"plannumber", "номер по плану", "№ п/п", "номер", "id"},
    "address": {"address", "адрес", "адрес укрытия", "адрес месторасположения", "местоположение"},
    "districtPart": {"districtpart", "микрорайон", "массив", "район", "муниципальный округ"},
    "group": {"group", "группа", "тип зс го/ группа зппп", "тип / группа"},
    "objectKind": {"objectkind", "вид", "тип", "наименование зппп", "вид объекта"},
    "inventoryNumber": {"inventorynumber", "инв", "инв. номер", "инвентарный номер", "инвентарный номер зс го"},
    "entrances": {"entrances", "входы", "парадные", "номер парадной", "парадные / входы"},
    "capacity": {"capacity", "вместимость", "численность", "численность укрываемых (чел.)", "мест"},
    "note": {"note", "примечание", "комментарий"},
    "assigned": {"assigned", "закрепленные дома", "закреплённые дома", "дома"},
    "lat": {"lat", "latitude", "широта", "y"},
    "lon": {"lon", "lng", "longitude", "долгота", "x"},
}


def clean_ws(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").replace("\xa0", " ")).strip()


def in_krasnoselsky(lat: float, lon: float) -> bool:
    in_main = MAIN_BBOX[0] <= lat <= MAIN_BBOX[1] and MAIN_BBOX[2] <= lon <= MAIN_BBOX[3]
    in_khv = KHVOYNY_BBOX[0] <= lat <= KHVOYNY_BBOX[1] and KHVOYNY_BBOX[2] <= lon <= KHVOYNY_BBOX[3]
    return in_main or in_khv


def to_google_csv_export_url(url: str) -> str:
    url = url.strip()
    if "export?format=csv" in url or "output=csv" in url:
        return url
    m = re.search(r"docs\.google\.com/spreadsheets/d/([a-zA-Z0-9_-]+)", url)
    if not m:
        return url
    sheet_id = m.group(1)
    gid_m = re.search(r"[?&#]gid=(\d+)", url)
    gid = gid_m.group(1) if gid_m else "0"
    return f"https://docs.google.com/spreadsheets/d/{sheet_id}/export?format=csv&gid={gid}"


def normalize_header(raw: str) -> str:
    h = clean_ws(raw).lower().lstrip("\ufeff")
    if h in FORBIDDEN_HEADERS:
        return "__forbidden__"
    for canonical, aliases in HEADER_ALIASES.items():
        if h in aliases:
            return canonical
    return h


def classify_shelter(group_raw: str, kind_raw: str) -> tuple[str, str, str, str]:
    grp = clean_ws(group_raw)
    kind = clean_ws(kind_raw)
    low_g = grp.lower()
    low_k = kind.lower()

    if "убеж" in low_g or "убеж" in low_k:
        return "shelter", TYPE_LABELS["shelter"], (grp or "Убежище"), (kind or "Убежище")
    if "пру" in low_g or "пру" in low_k:
        return "pru", TYPE_LABELS["pru"], (grp or "ПРУ"), (kind or "ПРУ")
    if "2" in low_g and "парк" in low_k:
        return "group2_parking", TYPE_LABELS["group2_parking"], "2", "Паркинг"
    if "2" in low_g:
        return "group2_basement", TYPE_LABELS["group2_basement"], "2", "Подвал"
    if "парк" in low_k:
        return "group3_parking", TYPE_LABELS["group3_parking"], (grp or "3"), "Паркинг"
    return "group3_basement", TYPE_LABELS["group3_basement"], (grp or "3"), (kind or "Подвал")


def parse_float(val: Any) -> float | None:
    s = clean_ws(str(val or "")).replace(",", ".")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def parse_int(val: Any) -> int:
    digits = re.sub(r"[^\d]", "", str(val or ""))
    return int(digits) if digits else 0


def decode_csv_bytes(raw: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1251"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def load_existing_coords(data_dir: Path) -> dict[str, tuple[float, float]]:
    coords: dict[str, tuple[float, float]] = {}

    shelters_json = data_dir / "shelters.json"
    if shelters_json.exists():
        try:
            for item in json.loads(shelters_json.read_text(encoding="utf-8")):
                addr = clean_ws(item.get("address", "")).lower().replace("ё", "е")
                lat, lon = item.get("lat"), item.get("lon")
                if addr and isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
                    coords[addr] = (float(lat), float(lon))
        except Exception:
            pass

    manual_csv = data_dir / "manual_coords.csv"
    if manual_csv.exists():
        text = decode_csv_bytes(manual_csv.read_bytes())
        lines = text.splitlines()
        if lines:
            delim = ";" if lines[0].count(";") >= lines[0].count(",") else ","
            for row in csv.DictReader(lines, delimiter=delim):
                addr = clean_ws(row.get("address") or row.get("адрес") or "").lower().replace("ё", "е")
                lat = parse_float(row.get("lat") or row.get("широта"))
                lon = parse_float(row.get("lon") or row.get("долгота"))
                if addr and lat is not None and lon is not None and in_krasnoselsky(lat, lon):
                    coords[addr] = (round(lat, 6), round(lon, 6))
    return coords


def geocode_nominatim(address: str, cache: dict[str, dict[str, float]], cache_path: Path) -> tuple[float | None, float | None]:
    q = re.sub(r"\bдом\s+", "", clean_ws(address), flags=re.IGNORECASE)
    q = re.sub(r",?\s*литер[а]?\s+[А-Яа-яA-Za-z0-9\s]+$", "", q, flags=re.IGNORECASE)
    if "санкт-петербург" not in q.lower():
        q = f"{q}, Санкт-Петербург"
    key = q.lower()
    if key in cache:
        return cache[key]["lat"], cache[key]["lon"]

    params = urllib.parse.urlencode({
        "q": q,
        "format": "json",
        "limit": 1,
        "viewbox": COMBINED_VIEWBOX,
        "bounded": 1,
        "accept-language": "ru",
    })
    req = urllib.request.Request(
        f"https://nominatim.openstreetmap.org/search?{params}",
        headers={"User-Agent": "KrasnoselskyZpppMap/1.0 (sheet-sync)"},
    )
    time.sleep(1.05)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            arr = json.loads(resp.read().decode("utf-8"))
        if not arr:
            return None, None
        lat = round(float(arr[0]["lat"]), 6)
        lon = round(float(arr[0]["lon"]), 6)
        if not in_krasnoselsky(lat, lon):
            return None, None
        cache[key] = {"lat": lat, "lon": lon}
        cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")
        return lat, lon
    except Exception:
        return None, None


def sync_from_csv_text(csv_text: str, data_dir: Path, cache_path: Path) -> tuple[list[dict[str, Any]], int]:
    lines = [ln for ln in csv_text.splitlines() if ln.strip()]
    if len(lines) < 2:
        raise ValueError("Таблица пустая или не содержит строк данных.")

    sample = "\n".join(lines[:10])
    delim = ";" if sample.count(";") >= sample.count(",") else ","
    rows_raw = list(csv.reader(lines, delimiter=delim))
    headers = [normalize_header(h) for h in rows_raw[0]]

    if "address" not in headers:
        raise ValueError("Не найдена обязательная колонка 'адрес' / 'address'.")

    known_coords = load_existing_coords(data_dir)
    nom_cache: dict[str, dict[str, float]] = {}
    if cache_path.exists():
        try:
            nom_cache = json.loads(cache_path.read_text(encoding="utf-8"))
        except Exception:
            nom_cache = {}

    shelters: list[dict[str, Any]] = []
    skipped = 0

    for row in rows_raw[1:]:
        item: dict[str, str] = {}
        for idx, key in enumerate(headers):
            if key == "__forbidden__":
                continue
            item[key] = clean_ws(row[idx]) if idx < len(row) else ""

        address = re.sub(r"^Санкт-Петербург,\s*", "", item.get("address", ""), flags=re.IGNORECASE).strip()
        if not address:
            continue

        lat = parse_float(item.get("lat"))
        lon = parse_float(item.get("lon"))
        if lat is None or lon is None or not in_krasnoselsky(lat, lon):
            lookup_key = address.lower().replace("ё", "е")
            if lookup_key in known_coords:
                lat, lon = known_coords[lookup_key]
            else:
                lat, lon = geocode_nominatim(address, nom_cache, cache_path)

        if lat is None or lon is None or not in_krasnoselsky(lat, lon):
            skipped += 1
            continue

        t_code, t_label, grp, obj_kind = classify_shelter(item.get("group", ""), item.get("objectKind", ""))
        assigned_raw = item.get("assigned", "")
        assigned_houses = [
            {"address": clean_ws(part), "count": 0}
            for part in re.split(r"[;\n|]+", assigned_raw)
            if clean_ws(part)
        ]

        shelters.append({
            "id": f"ZPPP-{len(shelters) + 1:04d}",
            "planNumber": item.get("planNumber") or str(len(shelters) + 1),
            "address": address,
            "districtPart": item.get("districtPart") or "Красносельский район",
            "group": grp,
            "objectKind": obj_kind,
            "inventoryNumber": item.get("inventoryNumber", ""),
            "entrances": item.get("entrances", ""),
            "capacity": parse_int(item.get("capacity")),
            "note": item.get("note", ""),
            "includedStructures": [],
            "assignedHouses": assigned_houses,
            "isDemo": False,
            "hasShelter": t_code == "shelter",
            "hasPru": t_code == "pru",
            "hasBasement": "basement" in t_code,
            "hasParking": "parking" in t_code,
            "type": t_code,
            "typeLabel": t_label,
            "lat": round(lat, 6),
            "lon": round(lon, 6),
        })

    return shelters, skipped


def main() -> int:
    parser = argparse.ArgumentParser(description="Синхронизация карты укрытий из Google Таблицы (CSV)")
    parser.add_argument("--url", help="Ссылка на Google Таблицу или CSV-экспорт")
    parser.add_argument("--csv-file", help="Локальный CSV-файл для теста/синхронизации")
    parser.add_argument(
        "--out-dir",
        default=str(Path(__file__).resolve().parent.parent / "data"),
        help="Каталог назначения (по умолчанию data/)",
    )
    args = parser.parse_args()

    if not args.url and not args.csv_file:
        print("Укажите --url или --csv-file", file=sys.stderr)
        return 1

    if args.csv_file:
        csv_text = decode_csv_bytes(Path(args.csv_file).read_bytes())
    else:
        export_url = to_google_csv_export_url(args.url)
        req = urllib.request.Request(export_url, headers={"User-Agent": "KrasnoselskyZpppMap/1.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            csv_text = decode_csv_bytes(resp.read())

    data_dir = Path(args.out_dir)
    cache_path = Path(__file__).resolve().parent / "geocode_cache.json"
    shelters, skipped = sync_from_csv_text(csv_text, data_dir, cache_path)
    if not shelters:
        print("Не удалось загрузить ни одного объекта.", file=sys.stderr)
        return 1

    data_dir.mkdir(parents=True, exist_ok=True)
    json_text = json.dumps(shelters, ensure_ascii=False, indent=2)
    (data_dir / "shelters.json").write_text(json_text, encoding="utf-8")
    (data_dir / "shelters.js").write_text(f"window.SHELTERS_DATA = {json_text};\n", encoding="utf-8")
    print(f"Синхронизация завершена: загружено {len(shelters)}, пропущено {skipped}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
