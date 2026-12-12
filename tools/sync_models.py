import json
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CATALOG_PATH = ROOT / "catalog.json"
API_ROOT = "https://api.polyhaven.com"
USER_AGENT = "CLEANER-3D/3.6 (+https://github.com/gamooda/CLEANER-3D)"
MAX_BASE_POLYGONS = 12000
MAX_MODELS = 120
STARTER_IDS = (
    "vintage_pocket_watch",
    "medical_box",
    "jug_01",
    "metal_jug",
    "bench_vice_01",
)
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".ktx2"}
ALLOWED_CATEGORIES = (
    "food & kitchen",
    "tools & equipment",
    "containers & storage",
    "decor & art",
    "electronics & appliances",
    "office & stationery",
    "furniture",
    "apparel & personal items",
    "industrial & infrastructure",
    "lighting",
)
BLOCKED_TERMS = (
    "tree", "plant", "flower", "grass", "boulder", "rock",
    "weapon", "rifle", "pistol", "firearm", "terrain",
    "vehicle", "car ", "truck", "cigarette", "smoking",
    "ammo", "ammunition", "military crate", "explosive",
)


def request_json(url):
    request = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=45) as response:
        return json.loads(response.read().decode("utf-8"))


def verify_download_url(url):
    request = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Range": "bytes=0-0"},
    )
    with urllib.request.urlopen(request, timeout=25) as response:
        if response.status not in (200, 206):
            raise RuntimeError(f"Unexpected HTTP status {response.status}: {url}")
        if not response.read(1):
            raise RuntimeError(f"Empty file: {url}")


def is_diffuse_path(path):
    name = Path(str(path)).stem.lower()
    return bool(re.search(r"(?:^|_)(?:diff|albedo|base_?color)(?:_|$)", name))


def is_image_path(path):
    return Path(str(path)).suffix.lower() in IMAGE_EXTENSIONS


def is_relevant(asset_id, metadata):
    if int(metadata.get("type", 0)) != 2:
        return False
    polygons = int(metadata.get("polycount") or 0)
    if polygons < 1 or polygons > MAX_BASE_POLYGONS:
        return False
    category = str(metadata.get("category") or "").lower()
    if not any(value in category for value in ALLOWED_CATEGORIES):
        return False
    title = str(metadata.get("name") or asset_id).lower()
    tags = " ".join(metadata.get("tags") or []).lower()
    searchable = title + " " + category + " " + tags
    return not any(value in searchable for value in BLOCKED_TERMS)


def primary_category(metadata):
    return str(metadata.get("category") or "Other").split("/")[0]


def select_diverse(candidates, limit):
    buckets = {}
    for asset_id, metadata in candidates:
        buckets.setdefault(primary_category(metadata), []).append((asset_id, metadata))
    for bucket in buckets.values():
        bucket.sort(key=lambda value: str(value[1].get("name") or value[0]).lower())
    selected = []
    while buckets and len(selected) < limit:
        for category in list(buckets):
            bucket = buckets[category]
            if bucket:
                selected.append(bucket.pop(0))
            if not bucket:
                del buckets[category]
            if len(selected) >= limit:
                break
    return selected


def build_model(item):
    asset_id, metadata = item
    try:
        payload = request_json(f"{API_ROOT}/files/{asset_id}")
        files = payload.get("data") or payload
        one_k = (files.get("gltf") or {}).get("1k") or {}
        file_entry = one_k.get("gltf")
        if not file_entry or not file_entry.get("url"):
            raise RuntimeError("No original 1K glTF file returned by Poly Haven")
        include = {}
        for relative_path, info in (file_entry.get("include") or {}).items():
            if not isinstance(info, dict) or not info.get("url"):
                raise RuntimeError(f"Invalid dependency entry: {relative_path}")
            include[str(relative_path)] = str(info["url"])
        diffuse_paths = [
            path for path in include
            if is_diffuse_path(path) and is_image_path(path)
        ]
        if not diffuse_paths:
            raise RuntimeError("No original diffuse/albedo image in the 1K dependency manifest")
        diffuse_path = diffuse_paths[0]
        verify_download_url(str(file_entry["url"]))
        verify_download_url(include[diffuse_path])
        return {
            "id": asset_id.replace("_", "-"),
            "apiId": asset_id,
            "title": str(metadata.get("name") or asset_id),
            "source": "Poly Haven • CC0 1.0",
            "sourceUrl": f"https://polyhaven.com/a/{asset_id}",
            "asset": str(file_entry["url"]),
            "include": include,
            "fileFormat": "gltf",
            "triangles": int(metadata.get("polycount") or 0),
            "category": str(metadata.get("category") or ""),
            "thumbnail": str(metadata.get("thumbnail_url") or ""),
            "diffuseTexture": diffuse_path,
            "textureResolution": "1k",
        }
    except Exception as error:
        print(f"Skipped {asset_id}: {error}")
        return None


def main():
    assets = request_json(f"{API_ROOT}/assets?t=models")
    candidates = [
        (asset_id, metadata)
        for asset_id, metadata in assets.items()
        if is_relevant(asset_id, metadata)
    ]
    candidate_map = {asset_id: metadata for asset_id, metadata in candidates}
    missing_starters = [asset_id for asset_id in STARTER_IDS if asset_id not in candidate_map]
    if missing_starters:
        raise RuntimeError(f"Required Poly Haven starter assets are missing: {missing_starters}")
    selected = [(asset_id, candidate_map[asset_id]) for asset_id in STARTER_IDS]
    selected_ids = set(STARTER_IDS)
    remaining = [
        (asset_id, metadata)
        for asset_id, metadata in candidates
        if asset_id not in selected_ids
    ]
    selected.extend(select_diverse(remaining, MAX_MODELS - len(selected)))
    models = []
    with ThreadPoolExecutor(max_workers=8) as executor:
        futures = [executor.submit(build_model, item) for item in selected]
        for future in as_completed(futures):
            model = future.result()
            if model:
                models.append(model)
    priority = {asset_id: index for index, asset_id in enumerate(STARTER_IDS)}
    models.sort(
        key=lambda model: (
            0,
            priority[model["apiId"]],
        ) if model["apiId"] in priority else (
            1,
            model["category"].lower(),
            model["title"].lower(),
        )
    )
    model_ids = {model["apiId"] for model in models}
    missing_verified_starters = [asset_id for asset_id in STARTER_IDS if asset_id not in model_ids]
    if missing_verified_starters:
        raise RuntimeError(f"Required starter models failed source verification: {missing_verified_starters}")
    if len(models) < 7:
        raise RuntimeError(f"Only {len(models)} models with verified original diffuse maps are available")
    if not all(model.get("diffuseTexture") for model in models):
        raise RuntimeError("Catalog contains a model without an original diffuse/albedo texture")
    catalog = {
        "source": "Poly Haven API /assets?t=models and /files/{id}",
        "license": "CC0-1.0",
        "maxBasePolygons": MAX_BASE_POLYGONS,
        "maxTriangles": 25000,
        "textureResolution": "1k",
        "requiresDiffuseTexture": True,
        "startupSource": "Poly Haven CDN 1K glTF and diffuse maps",
        "models": models,
    }
    CATALOG_PATH.write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        f"Catalog updated: {len(models)} models with verified original 1K glTF URLs "
        "and verified diffuse/albedo maps; no local model cache is generated"
    )


if __name__ == "__main__":
    main()
