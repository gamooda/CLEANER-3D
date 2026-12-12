import json
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CATALOG_PATH = ROOT / "catalog.json"
API_ROOT = "https://api.polyhaven.com"
USER_AGENT = "CLEANER-3D/3.2 (+https://github.com/gamooda/CLEANER-3D)"
MAX_BASE_POLYGONS = 12000
MAX_MODELS = 120
FAST_START_IDS = (
    "vintage_pocket_watch",
    "medical_box",
    "jug_01",
    "metal_jug",
    "bench_vice_01",
)
FAST_FALLBACK_ASSETS = {
    "jug_01": "assets/models/polyhaven/jug_01.glb",
    "metal_jug": "assets/models/polyhaven/metal_jug.glb",
    "bench_vice_01": "https://raw.githubusercontent.com/joeholloway445-maker/Periliminal.Space/main/godot/assets/models/polyhaven/bench_vice_01.glb",
}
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
    request = urllib.request.Request(url,headers={"User-Agent":USER_AGENT,"Accept":"application/json"})
    with urllib.request.urlopen(request,timeout=45) as response:
        return json.loads(response.read().decode("utf-8"))

def verify_download_url(url):
    request = urllib.request.Request(
        url,
        headers={"User-Agent":USER_AGENT,"Range":"bytes=0-0"},
    )
    with urllib.request.urlopen(request,timeout=20) as response:
        if response.status not in (200,206):
            raise RuntimeError(f"Unexpected HTTP status {response.status} for {url}")
        response.read(1)

def verify_fast_start(models):
    verified = 0
    for model in models:
        if not model.get("fastStart"):
            continue
        try:
            verify_download_url(model["asset"])
            for url in model["include"].values():
                verify_download_url(url)
            model["fastVerified"] = True
            verified += 1
            print(f"Verified fast-start model: {model['apiId']}")
        except Exception as error:
            model["fastStart"] = False
            model["fastVerified"] = False
            print(f"Fast-start model failed URL verification: {model['apiId']}: {error}")
    return verified

def is_relevant(asset_id,metadata):
    if int(metadata.get("type",0)) != 2:
        return False
    triangles = int(metadata.get("polycount") or 0)
    if triangles < 1 or triangles > MAX_BASE_POLYGONS:
        return False
    category = str(metadata.get("category") or "").lower()
    if not any(value in category for value in ALLOWED_CATEGORIES):
        return False
    title = str(metadata.get("name") or asset_id).lower()
    tags = " ".join(metadata.get("tags") or []).lower()
    searchable = title + " " + category + " " + tags
    return not any(value in searchable for value in BLOCKED_TERMS)

def primary_category(metadata):
    category = str(metadata.get("category") or "Other")
    return category.split("/")[0]

def select_diverse(candidates,limit):
    buckets = {}
    for asset_id,metadata in candidates:
        buckets.setdefault(primary_category(metadata),[]).append((asset_id,metadata))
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
    asset_id,metadata = item
    try:
        payload = request_json(f"{API_ROOT}/files/{asset_id}")
        files = payload.get("data") or payload
        levels = files.get("gltf") or {}
        one_k = levels.get("1k") or {}
        file_entry = one_k.get("glb") or one_k.get("gltf")
        if not file_entry or not file_entry.get("url"):
            raise RuntimeError("No 1K glTF/GLB download URL returned by API")
        includes = {}
        for relative_path,info in (file_entry.get("include") or {}).items():
            if not isinstance(info,dict) or not info.get("url"):
                raise RuntimeError(f"Invalid include entry: {relative_path}")
            includes[str(relative_path)] = str(info["url"])
        title = str(metadata.get("name") or asset_id)
        result = {
            "id":asset_id.replace("_","-"),
            "apiId":asset_id,
            "title":title,
            "source":"Poly Haven • CC0 1.0",
            "sourceUrl":f"https://polyhaven.com/a/{asset_id}",
            "asset":str(file_entry["url"]),
            "include":includes,
            "fileFormat":"glb" if "glb" in one_k else "gltf",
            "triangles":int(metadata.get("polycount") or 0),
            "category":str(metadata.get("category") or ""),
            "thumbnail":str(metadata.get("thumbnail_url") or ""),
            "fastStart":asset_id in FAST_START_IDS,
        }
        if asset_id in FAST_FALLBACK_ASSETS:
            result["fastAsset"] = FAST_FALLBACK_ASSETS[asset_id]
        return result
    except Exception as error:
        print(f"Skipped {asset_id}: {error}")
        return None

def main():
    assets = request_json(f"{API_ROOT}/assets?t=models")
    candidates = [(asset_id,metadata) for asset_id,metadata in assets.items() if is_relevant(asset_id,metadata)]
    candidate_map = {asset_id:metadata for asset_id,metadata in candidates}
    selected = [(asset_id,candidate_map[asset_id]) for asset_id in FAST_START_IDS if asset_id in candidate_map]
    selected_ids = {asset_id for asset_id,_ in selected}
    remaining = [(asset_id,metadata) for asset_id,metadata in candidates if asset_id not in selected_ids]
    selected.extend(select_diverse(remaining,MAX_MODELS-len(selected)))
    models = []
    with ThreadPoolExecutor(max_workers=8) as executor:
        futures = [executor.submit(build_model,item) for item in selected]
        for future in as_completed(futures):
            model = future.result()
            if model:
                models.append(model)
    priority = {asset_id:index for index,asset_id in enumerate(FAST_START_IDS)}
    models.sort(key=lambda model:(0,priority[model["apiId"]]) if model["fastStart"] else (1,model["category"].lower(),model["title"].lower()))
    fast_count = verify_fast_start(models)
    models.sort(key=lambda model:(0,priority[model["apiId"]]) if model["fastStart"] else (1,model["category"].lower(),model["title"].lower()))
    if len(models) < 7:
        raise RuntimeError(f"Only {len(models)} compatible models found; catalog was not replaced")
    if fast_count < 3:
        raise RuntimeError(f"Only {fast_count} verified fast-start models were returned by Poly Haven")
    catalog = {
        "source":"Poly Haven API /assets?t=models and /files/{id}",
        "license":"CC0-1.0",
        "maxBasePolygons":MAX_BASE_POLYGONS,
        "maxTriangles":25000,
        "textureResolution":"1k",
        "models":models,
    }
    CATALOG_PATH.write_text(json.dumps(catalog,ensure_ascii=False,indent=2) + "\n",encoding="utf-8")
    print(f"Catalog updated: {len(models)} models; {fast_count} URL-verified fast-start models; exact dependency URLs saved")

if __name__ == "__main__":
    main()
