#!/usr/bin/env python3
"""Validate project integrity, data schemas, .json/.js sync, and vendored assets."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

MAIN_BBOX = (59.67, 59.90, 30.00, 30.29)
KHVOYNY_BBOX = (59.62, 59.68, 29.95, 30.10)
ALLOWED_TYPES = {
    "shelter",
    "pru",
    "group2_parking",
    "group2_basement",
    "group3_parking",
    "group3_basement",
}
FORBIDDEN_KEYS = {"uk", "managingOrg", "managing_org", "управляющая", "statusNote"}

REQUIRED_FILES = [
    ".nojekyll",
    "index.html",
    "styles.css",
    "app.js",
    "sw.js",
    "manifest.webmanifest",
    "assets/favicon.svg",
    "assets/icon-192.png",
    "assets/icon-512.png",
    "assets/org-logo.png",
    "vendor/leaflet/leaflet.js",
    "vendor/leaflet/leaflet.css",
    "vendor/leaflet/images/marker-icon.png",
    "vendor/markercluster/leaflet.markercluster.js",
    "vendor/markercluster/MarkerCluster.css",
    "vendor/markercluster/MarkerCluster.Default.css",
    "vendor/qrcode/qrcode.js",
    "data/manual_coords.csv",
    "data/shelters.json",
    "data/shelters.js",
    "data/addresses.json",
    "data/addresses.js",
]


def parse_js_mirror(js_path: Path, global_name: str) -> Any:
    text = js_path.read_text(encoding="utf-8").strip()
    prefix = f"window.{global_name} ="
    if not text.startswith(prefix):
        raise ValueError(f"{js_path.name}: ожидался префикс '{prefix}'")
    payload = text[len(prefix):].strip()
    if payload.endswith(";"):
        payload = payload[:-1].strip()
    return json.loads(payload)


def validate_coords(lat: Any, lon: Any, label: str, errors: list[str]) -> None:
    if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
        errors.append(f"{label}: lat/lon должны быть числами (получено {lat!r}, {lon!r})")
        return
    f_lat = float(lat)
    f_lon = float(lon)
    in_main = MAIN_BBOX[0] <= f_lat <= MAIN_BBOX[1] and MAIN_BBOX[2] <= f_lon <= MAIN_BBOX[3]
    in_khvoyny = KHVOYNY_BBOX[0] <= f_lat <= KHVOYNY_BBOX[1] and KHVOYNY_BBOX[2] <= f_lon <= KHVOYNY_BBOX[3]
    if not (in_main or in_khvoyny):
        errors.append(
            f"{label}: координаты ({lat}, {lon}) вне границ Красносельского района и Хвойного"
        )


def main() -> int:
    root = Path(__file__).resolve().parent.parent
    errors: list[str] = []

    for rel in REQUIRED_FILES:
        if not (root / rel).is_file():
            errors.append(f"Отсутствует обязательный файл: {rel}")

    if errors:
        for err in errors:
            print(f"[ERROR] {err}", file=sys.stderr)
        return 1

    try:
        shelters = json.loads((root / "data/shelters.json").read_text(encoding="utf-8"))
    except Exception as exc:
        errors.append(f"data/shelters.json: ошибка JSON ({exc})")
        shelters = []

    if not isinstance(shelters, list):
        errors.append("data/shelters.json должен содержать JSON-массив")
        shelters = []

    seen_ids: set[str] = set()
    for idx, item in enumerate(shelters):
        tag = f"shelters[{idx}]"
        if not isinstance(item, dict):
            errors.append(f"{tag}: элемент должен быть объектом")
            continue
        for fk in FORBIDDEN_KEYS:
            if fk in item:
                errors.append(f"{tag}: обнаружено запрещённое поле '{fk}'")
        for req_key in ("id", "address", "districtPart", "type", "typeLabel", "lat", "lon", "isDemo"):
            if req_key not in item:
                errors.append(f"{tag}: отсутствует поле '{req_key}'")
        sid = item.get("id")
        if not isinstance(sid, str) or not sid.strip():
            errors.append(f"{tag}: пустой или некорректный id")
        elif sid in seen_ids:
            errors.append(f"{tag}: дублирующийся id '{sid}'")
        else:
            seen_ids.add(sid)

        if not isinstance(item.get("address"), str) or not item["address"].strip():
            errors.append(f"{tag} ({sid}): пустой address")
        if item.get("type") not in ALLOWED_TYPES:
            errors.append(f"{tag} ({sid}): недопустимый type {item.get('type')!r}")
        if not isinstance(item.get("isDemo"), bool):
            errors.append(f"{tag} ({sid}): isDemo должен быть boolean")
        validate_coords(item.get("lat"), item.get("lon"), f"{tag} ({sid})", errors)

    try:
        shelters_js = parse_js_mirror(root / "data/shelters.js", "SHELTERS_DATA")
        if shelters_js != shelters:
            errors.append("data/shelters.js не синхронизирован с data/shelters.json")
    except Exception as exc:
        errors.append(f"data/shelters.js: ошибка разбора ({exc})")

    try:
        addresses = json.loads((root / "data/addresses.json").read_text(encoding="utf-8"))
    except Exception as exc:
        errors.append(f"data/addresses.json: ошибка JSON ({exc})")
        addresses = []

    if not isinstance(addresses, list):
        errors.append("data/addresses.json должен содержать JSON-массив")
        addresses = []

    for idx, item in enumerate(addresses):
        tag = f"addresses[{idx}]"
        if not isinstance(item, dict):
            errors.append(f"{tag}: элемент должен быть объектом")
            continue
        if not isinstance(item.get("label"), str) or not item["label"].strip():
            errors.append(f"{tag}: пустой label")
        validate_coords(item.get("lat"), item.get("lon"), tag, errors)

    try:
        addresses_js = parse_js_mirror(root / "data/addresses.js", "ADDRESSES_DATA")
        if addresses_js != addresses:
            errors.append("data/addresses.js не синхронизирован с data/addresses.json")
    except Exception as exc:
        errors.append(f"data/addresses.js: ошибка разбора ({exc})")

    if errors:
        for err in errors[:30]:
            print(f"[ERROR] {err}", file=sys.stderr)
        if len(errors) > 30:
            print(f"... и ещё {len(errors) - 30} ошибок.", file=sys.stderr)
        return 1

    print(
        f"Validation OK: shelters={len(shelters)}, addresses={len(addresses)}, "
        f"all required files and .json/.js mirrors are in sync."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
