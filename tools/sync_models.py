import json
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CATALOG_PATH = ROOT / "catalog.json"
API_ROOT = "https://api.polyhaven.com"
USER_AGENT = "CLEANER-3D/3.0 (+https://github.com/gamooda/CLEANER-3D)"
MAX_TRIANGLES = 8000
MAX_MODELS = 120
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
    "ammo", "ammunition", "military crate", "rifle", "pistol",
    "firearm", "weapon",
)

def request_json(url):
    request = urllib.request.Request(url,headers={"User-Agent":USER_AGENT,"Accept":"application/json"})
    with urllib.request.urlopen(request,timeout=45) as response:
        return json.loads(response.read().decode("utf-8"))

def is_relevant(asset_id,metadata):
    if int(metadata.get("type",0)) != 2:
        return False
    triangles = int(metadata.get("polycount") or 0)
    if triangles < 1 or triangles > MAX_TRIANGLES:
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

def build_model(item):
    asset_id,metadata = item
    try:
        files = request_json(f"{API_ROOT}/files/{asset_id}")
        levels = files.get("gltf") or {}
        one_k = levels.get("1k") or {}
        gltf = one_k.get("gltf") or one_k.get("glb")
        if not gltf or not gltf.get("url"):
            return None
        title = str(metadata.get("name") or asset_id)
        return {
            "id":asset_id.replace("_","-"),
            "apiId":asset_id,
            "title":title,
            "source":"Poly Haven • CC0 1.0",
            "sourceUrl":f"https://polyhaven.com/a/{asset_id}",
            "asset":gltf["url"],
            "triangles":int(metadata.get("polycount") or 0),
            "category":str(metadata.get("category") or ""),
            "thumbnail":str(metadata.get("thumbnail_url") or ""),
        }
    except Exception as error:
        print(f"Skipped {asset_id}: {error}")
        return None

def select_diverse(candidates):
    buckets = {}
    for asset_id,metadata in candidates:
        buckets.setdefault(primary_category(metadata),[]).append((asset_id,metadata))
    for bucket in buckets.values():
        bucket.sort(key=lambda value: str(value[1].get("name") or value[0]).lower())
    selected = []
    while buckets and len(selected) < MAX_MODELS:
        for category in list(buckets):
            bucket = buckets[category]
            if bucket:
                selected.append(bucket.pop(0))
            if not bucket:
                del buckets[category]
            if len(selected) >= MAX_MODELS:
                break
    return selected

def main():
    assets = request_json(f"{API_ROOT}/assets")
    candidates = [(asset_id,metadata) for asset_id,metadata in assets.items() if is_relevant(asset_id,metadata)]
    selected = select_diverse(candidates)
    models = []
    with ThreadPoolExecutor(max_workers=8) as executor:
        futures = [executor.submit(build_model,item) for item in selected]
        for future in as_completed(futures):
            model = future.result()
            if model:
                models.append(model)
    models.sort(key=lambda model:(model["category"].lower(),model["title"].lower()))
    if len(models) < 7:
        raise RuntimeError(f"Only {len(models)} compatible models found; catalog was not replaced")
    catalog = {
        "source":"Poly Haven live model library",
        "license":"CC0-1.0",
        "maxTriangles":MAX_TRIANGLES,
        "textureResolution":"1k",
        "models":models,
    }
    CATALOG_PATH.write_text(json.dumps(catalog,ensure_ascii=False,indent=2) + "\n",encoding="utf-8")
    print(f"Catalog updated: {len(models)} models; maximum {MAX_TRIANGLES} triangles; 1K textures")

if __name__ == "__main__":
    main()
