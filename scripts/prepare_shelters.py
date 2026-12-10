#!/usr/bin/env python3
"""Prepare and geocode ЗППП shelter data for Krasnoselsky District (SPb).

Supports CSV (UTF-8, UTF-8-BOM, Windows-1251; `;` or `,`) and XLSX (if openpyxl
is installed). Outputs both JSON and a `window.SHELTERS_DATA` JS wrapper so the
map works both over HTTPS and when opened directly via file://.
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

# Bounding box covering Krasnoselsky District of Saint Petersburg (from Gulf of Finland to Dudergof)
LAT_MIN = 59.67
LAT_MAX = 59.90
LON_MIN = 30.00
LON_MAX = 30.29
NOMINATIM_VIEWBOX = f"{LON_MIN},{LAT_MAX},{LON_MAX},{LAT_MIN}"

TYPE_LABELS = {
    "basement": "Подвал МКД",
    "parking": "Подземный паркинг",
    "shelter": "Спец. укрытие / ЗСГО",
    "other": "Иное ЗППП",
}

HEADER_ALIASES = {
    "id": {"id", "номер", "код", "№"},
    "address": {"address", "адрес", "местоположение", "адрес зппп", "адрес объекта"},
    "districtPart": {"districtpart", "district_part", "микрорайон", "часть района", "муниципальный округ", "мо"},
    "type": {"type", "тип", "тип зппп", "вид", "категория"},
    "capacity": {"capacity", "вместимость", "мест", "чел", "емкость"},
    "note": {"note", "примечание", "комментарий", "описание", "ориентир", "доступ"},
    "lat": {"lat", "latitude", "широта", "y"},
    "lon": {"lon", "lng", "longitude", "долгота", "x"},
}


def normalize_header(raw: str) -> str:
    cleaned = re.sub(r"\s+", " ", raw.strip().lower().lstrip("\ufeff"))
    for canonical, aliases in HEADER_ALIASES.items():
        if cleaned in aliases:
            return canonical
    return cleaned


def normalize_type(raw: str) -> tuple[str, str]:
    val = (raw or "").strip().lower()
    if any(k in val for k in ("парк", "parking", "гараж")):
        return "parking", TYPE_LABELS["parking"]
    if any(k in val for k in ("спец", "зсго", "убежищ", "бомбоубеж", "shelter")):
        return "shelter", TYPE_LABELS["shelter"]
    if any(k in val for k in ("подвал", "мкд", "жилой", "basement")):
        return "basement", TYPE_LABELS["basement"]
    if val in TYPE_LABELS:
        return val, TYPE_LABELS[val]
    return "other", (raw.strip() if raw and raw.strip() else TYPE_LABELS["other"])


def normalize_spb_address(raw: str) -> str:
    """Normalize common Saint Petersburg street/building abbreviations for geocoding."""
    text = re.sub(r"\s+", " ", (raw or "").strip())
    if not text:
        return ""
    replacements = [
        (r"\bпр-т\b\.?", "проспект"),
        (r"\bпр-кт\b\.?", "проспект"),
        (r"\bпр\.\s*", "проспект "),
        (r"\bул\.\s*", "улица "),
        (r"\bш\.\s*", "шоссе "),
        (r"\bб-р\b\.?", "бульвар"),
        (r"\bпер\.\s*", "переулок "),
        (r"\bнаб\.\s*", "набережная "),
        (r"\bд\.\s*", ""),
        (r"\bк\.\s*(\d+)", r"корпус \1"),
        (r"\bкорп\.\s*(\d+)", r"корпус \1"),
        (r"\bстр\.\s*(\d+)", r"строение \1"),
        (r"\bлит\.\s*([А-Яа-яA-Za-z0-9]+)", r"литера \1"),
    ]
    normalized = text
    for pattern, repl in replacements:
        normalized = re.sub(pattern, repl, normalized, flags=re.IGNORECASE)
    return re.sub(r"\s+", " ", normalized).strip(" ,")


def parse_float(val: Any) -> float | None:
    if val is None:
        return None
    s = str(val).strip().replace(",", ".")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def parse_capacity(val: Any) -> int | None:
    if val is None:
        return None
    digits = re.sub(r"[^\d]", "", str(val))
    return int(digits) if digits else None


def in_krasnoselsky_bbox(lat: float, lon: float) -> bool:
    return LAT_MIN <= lat <= LAT_MAX and LON_MIN <= lon <= LON_MAX


def read_csv_rows(path: Path) -> list[dict[str, str]]:
    raw_bytes = path.read_bytes()
    text = None
    for enc in ("utf-8-sig", "utf-8", "cp1251"):
        try:
            text = raw_bytes.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        raise RuntimeError(f"Не удалось определить кодировку файла: {path}")

    lines = text.splitlines()
    if not lines:
        return []

    sample = "\n".join(lines[:10])
    delimiter = ";" if sample.count(";") >= sample.count(",") else ","
    reader = csv.reader(lines, delimiter=delimiter)
    rows_raw = list(reader)
    if not rows_raw:
        return []

    headers = [normalize_header(h) for h in rows_raw[0]]
    records: list[dict[str, str]] = []
    for row in rows_raw[1:]:
        if not any(cell.strip() for cell in row):
            continue
        item: dict[str, str] = {}
        for idx, key in enumerate(headers):
            item[key] = row[idx].strip() if idx < len(row) else ""
        records.append(item)
    return records


def read_xlsx_rows(path: Path) -> list[dict[str, str]]:
    try:
        import openpyxl  # type: ignore
    except ImportError as exc:
        raise RuntimeError(
            "Для чтения .xlsx установите openpyxl (pip install openpyxl) "
            "или сохраните таблицу из Excel в CSV (разделитель — точка с запятой)."
        ) from exc

    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    ws = wb.active
    rows_iter = ws.iter_rows(values_only=True)
    try:
        header_row = next(rows_iter)
    except StopIteration:
        return []

    headers = [normalize_header(str(h or "")) for h in header_row]
    records: list[dict[str, str]] = []
    for row in rows_iter:
        if not any(cell is not None and str(cell).strip() for cell in row):
            continue
        item: dict[str, str] = {}
        for idx, key in enumerate(headers):
            val = row[idx] if idx < len(row) else None
            item[key] = "" if val is None else str(val).strip()
        records.append(item)
    return records


def load_cache(cache_path: Path) -> dict[str, dict[str, float]]:
    if not cache_path.exists():
        return {}
    try:
        return json.loads(cache_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def save_cache(cache_path: Path, cache: dict[str, dict[str, float]]) -> None:
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")


def geocode_nominatim(address: str, cache: dict[str, dict[str, float]], cache_path: Path) -> tuple[float | None, float | None, str]:
    normalized = normalize_spb_address(address)
    if not normalized:
        return None, None, "Пустой адрес"

    cache_key = normalized.lower()
    if cache_key in cache:
        hit = cache[cache_key]
        return hit["lat"], hit["lon"], "Кэш"

    query = normalized
    if "санкт-петербург" not in cache_key and "петербург" not in cache_key:
        query = f"{normalized}, Санкт-Петербург, Россия"

    params = urllib.parse.urlencode({
        "q": query,
        "format": "json",
        "limit": 1,
        "viewbox": NOMINATIM_VIEWBOX,
        "bounded": 1,
        "accept-language": "ru",
    })
    url = f"https://nominatim.openstreetmap.org/search?{params}"
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "KrasnoselskyZpppMap/1.0 (civic-shelter-map-builder)"},
    )
    time.sleep(1.1)
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        return None, None, f"Ошибка запроса: {exc}"

    if not payload:
        # Retry without letter suffix (e.g. "литера А") which OSM sometimes omits
        without_lit = re.sub(r"\bлитера\s+[А-Яа-яA-Za-z0-9]+\b", "", normalized, flags=re.IGNORECASE).strip()
        if without_lit and without_lit != normalized:
            return geocode_nominatim(without_lit, cache, cache_path)
        return None, None, "Не найден в Nominatim"

    lat = round(float(payload[0]["lat"]), 6)
    lon = round(float(payload[0]["lon"]), 6)
    cache[cache_key] = {"lat": lat, "lon": lon}
    save_cache(cache_path, cache)
    return lat, lon, "Nominatim"


def write_outputs(shelters: list[dict[str, Any]], output_json: Path) -> Path:
    output_json.parent.mkdir(parents=True, exist_ok=True)
    json_text = json.dumps(shelters, ensure_ascii=False, indent=2)
    output_json.write_text(json_text, encoding="utf-8")

    output_js = output_json.with_suffix(".js")
    output_js.write_text(f"window.SHELTERS_DATA = {json_text};\n", encoding="utf-8")
    return output_js


def write_report(report_path: Path, issues: list[dict[str, Any]]) -> None:
    report_path.parent.mkdir(parents=True, exist_ok=True)
    with report_path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=["row_num", "id", "address", "lat", "lon", "reason"], delimiter=";")
        writer.writeheader()
        writer.writerows(issues)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Подготовка и геокодирование списка ЗППП Красносельского района СПб"
    )
    parser.add_argument("--input", "-i", required=True, help="Путь к исходному файлу (.csv или .xlsx)")
    parser.add_argument(
        "--output",
        "-o",
        default=str(Path(__file__).resolve().parent.parent / "data" / "shelters.json"),
        help="Путь к итоговому JSON-файлу (рядом также создаётся .js для локального открытия)",
    )
    parser.add_argument(
        "--report",
        default=str(Path(__file__).resolve().parent.parent / "geocoding_report.csv"),
        help="Путь к отчёту с ненайденными или ошибочными адресами",
    )
    parser.add_argument(
        "--cache",
        default=str(Path(__file__).resolve().parent / "geocode_cache.json"),
        help="Файл локального кэша геокодирования",
    )
    parser.add_argument(
        "--skip-geocode",
        action="store_true",
        help="Не обращаться к Nominatim (использовать только координаты из файла)",
    )
    parser.add_argument(
        "--demo",
        action="store_true",
        help="Пометить записи флагом isDemo=true",
    )
    args = parser.parse_args()

    input_path = Path(args.input)
    if not input_path.exists():
        print(f"Файл не найден: {input_path}", file=sys.stderr)
        return 1

    ext = input_path.suffix.lower()
    if ext == ".xlsx":
        raw_rows = read_xlsx_rows(input_path)
    else:
        raw_rows = read_csv_rows(input_path)

    cache_path = Path(args.cache)
    cache = load_cache(cache_path)

    shelters: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []

    for idx, row in enumerate(raw_rows, start=2):
        address = (row.get("address") or "").strip()
        if not address:
            issues.append({
                "row_num": idx,
                "id": row.get("id", ""),
                "address": "",
                "lat": row.get("lat", ""),
                "lon": row.get("lon", ""),
                "reason": "Отсутствует адрес",
            })
            continue

        shelter_id = (row.get("id") or "").strip() or f"ZPPP-{len(shelters) + 1:04d}"
        type_code, type_label = normalize_type(row.get("type", ""))
        capacity = parse_capacity(row.get("capacity"))
        note = (row.get("note") or "").strip()
        district_part = (row.get("districtPart") or "").strip() or "Красносельский район"

        lat = parse_float(row.get("lat"))
        lon = parse_float(row.get("lon"))

        if lat is None or lon is None:
            if args.skip_geocode:
                issues.append({
                    "row_num": idx,
                    "id": shelter_id,
                    "address": address,
                    "lat": row.get("lat", ""),
                    "lon": row.get("lon", ""),
                    "reason": "Нет координат (режим --skip-geocode)",
                })
                continue
            lat, lon, source_msg = geocode_nominatim(address, cache, cache_path)
            if lat is None or lon is None:
                issues.append({
                    "row_num": idx,
                    "id": shelter_id,
                    "address": address,
                    "lat": "",
                    "lon": "",
                    "reason": source_msg,
                })
                continue

        if not in_krasnoselsky_bbox(lat, lon):
            issues.append({
                "row_num": idx,
                "id": shelter_id,
                "address": address,
                "lat": lat,
                "lon": lon,
                "reason": "Координаты вне границ Красносельского района",
            })
            continue

        shelters.append({
            "id": shelter_id,
            "address": address,
            "districtPart": district_part,
            "type": type_code,
            "typeLabel": type_label,
            "capacity": capacity,
            "note": note,
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "isDemo": bool(args.demo),
        })

    output_json = Path(args.output)
    output_js = write_outputs(shelters, output_json)
    report_path = Path(args.report)
    write_report(report_path, issues)

    print(f"Готово: обработано строк {len(raw_rows)}, добавлено на карту {len(shelters)}, ошибок {len(issues)}.")
    print(f"JSON: {output_json}")
    print(f"JS:   {output_js}")
    print(f"Отчёт: {report_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
