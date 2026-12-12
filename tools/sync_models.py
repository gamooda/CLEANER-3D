import base64
import json
import mimetypes
import re
import struct
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CATALOG_PATH = ROOT / "catalog.json"
TEXTURED_CACHE_DIR = ROOT / "assets" / "models" / "textured-cache"
API_ROOT = "https://api.polyhaven.com"
USER_AGENT = "CLEANER-3D/3.5 (+https://github.com/gamooda/CLEANER-3D)"
MAX_BASE_POLYGONS = 12000
MAX_MODELS = 120
MAX_TEXTURED_GLB_BYTES = 24 * 1024 * 1024
STARTER_IDS = (
    "vintage_pocket_watch",
    "medical_box",
    "jug_01",
    "metal_jug",
    "bench_vice_01",
    "CoffeeTable_01",
    "Barrel_02",
    "food_lychee_01",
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


def request_bytes(url, timeout=60):
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/octet-stream, model/gltf+json, model/gltf-binary, image/*",
        },
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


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


def normalize_asset_path(value):
    path = urllib.parse.unquote(str(value or "")).replace("\\", "/")
    parts = []
    for part in path.split("/"):
        if not part or part == ".":
            continue
        if part == "..":
            if parts:
                parts.pop()
        else:
            parts.append(part)
    return "/".join(parts)


def resolve_include_url(uri, include):
    normalized = normalize_asset_path(uri)
    for path, value in include.items():
        if normalize_asset_path(path) == normalized:
            return value.get("url", "") if isinstance(value, dict) else str(value)
    for path, value in include.items():
        candidate = normalize_asset_path(path)
        if normalized.endswith("/" + candidate) or candidate.endswith("/" + normalized):
            return value.get("url", "") if isinstance(value, dict) else str(value)
    if str(uri).startswith(("http://", "https://")):
        return str(uri)
    raise RuntimeError(f"Poly Haven include URL missing for dependency: {uri}")


def load_resource(uri, include):
    if str(uri).startswith("data:"):
        header, payload = str(uri).split(",", 1)
        if ";base64" in header:
            return base64.b64decode(payload)
        return urllib.parse.unquote_to_bytes(payload)
    return request_bytes(resolve_include_url(uri, include))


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


def build_textured_glb(model):
    payload = request_bytes(model["asset"])
    document = json.loads(payload.decode("utf-8"))
    include = model["include"]
    source_buffers = document.get("buffers") or []
    merged = bytearray()
    offsets = []
    for buffer in source_buffers:
        uri = buffer.get("uri")
        if not uri:
            raise RuntimeError("Original glTF has a buffer without an external URI")
        while len(merged) % 4:
            merged.append(0)
        offsets.append(len(merged))
        merged.extend(load_resource(uri, include))
    for view in document.get("bufferViews", []):
        source_index = int(view.get("buffer", 0))
        if source_index >= len(offsets):
            raise RuntimeError("glTF bufferView points to a missing geometry buffer")
        view["byteOffset"] = int(view.get("byteOffset", 0)) + offsets[source_index]
        view["buffer"] = 0
    images = document.get("images") or []
    buffer_views = document.setdefault("bufferViews", [])
    for image in images:
        if "bufferView" in image:
            continue
        uri = image.get("uri")
        if not uri:
            raise RuntimeError("Original PBR image has neither URI nor bufferView")
        image_data = load_resource(uri, include)
        while len(merged) % 4:
            merged.append(0)
        image_offset = len(merged)
        merged.extend(image_data)
        image["bufferView"] = len(buffer_views)
        image["mimeType"] = image.get("mimeType") or mimetypes.guess_type(
            urllib.parse.urlparse(str(uri)).path
        )[0] or "image/jpeg"
        image.pop("uri", None)
        buffer_views.append({
            "buffer": 0,
            "byteOffset": image_offset,
            "byteLength": len(image_data),
        })
    if merged:
        document["buffers"] = [{"byteLength": len(merged)}]
    else:
        document.pop("buffers", None)
    json_chunk = json.dumps(document, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    json_chunk += b" " * ((4 - len(json_chunk) % 4) % 4)
    binary_chunk = bytes(merged)
    binary_chunk += b"\x00" * ((4 - len(binary_chunk) % 4) % 4)
    chunks = [struct.pack("<II", len(json_chunk), 0x4E4F534A), json_chunk]
    if binary_chunk:
        chunks.extend([struct.pack("<II", len(binary_chunk), 0x004E4942), binary_chunk])
    total_length = 12 + sum(len(chunk) for chunk in chunks)
    glb = struct.pack("<4sII", b"glTF", 2, total_length) + b"".join(chunks)
    if len(glb) > MAX_TEXTURED_GLB_BYTES:
        raise RuntimeError(f"Textured GLB exceeds {MAX_TEXTURED_GLB_BYTES} bytes")
    output = TEXTURED_CACHE_DIR / f"{model['apiId']}.glb"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(glb)
    return f"assets/models/textured-cache/{model['apiId']}.glb", len(glb)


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
        diffuse_paths = [path for path in include if is_diffuse_path(path) and is_image_path(path)]
        if not diffuse_paths:
            raise RuntimeError("No original diffuse/albedo image in the 1K dependency manifest")
        image_paths = [path for path in include if is_image_path(path)]
        if not image_paths:
            raise RuntimeError("No original PBR image dependencies returned")
        verify_download_url(str(file_entry["url"]))
        for path in image_paths:
            verify_download_url(include[path])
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
            "diffuseTexture": diffuse_paths[0],
            "textureResolution": "1k",
        }
    except Exception as error:
        print(f"Skipped {asset_id}: {error}")
        return None


def build_textured_cache(models):
    cached = 0
    selected = [model for model in models if model["apiId"] in STARTER_IDS]
    with ThreadPoolExecutor(max_workers=4) as executor:
        futures = {executor.submit(build_textured_glb, model): model for model in selected}
        for future in as_completed(futures):
            model = futures[future]
            try:
                asset, size = future.result()
                model["localTexturedAsset"] = asset
                cached += 1
                print(f"Packed original textured GLB: {model['apiId']} ({size} bytes)")
            except Exception as error:
                print(f"Textured GLB cache unavailable for {model['apiId']}: {error}")
    return cached


def main():
    assets = request_json(f"{API_ROOT}/assets?t=models")
    candidates = [
        (asset_id, metadata)
        for asset_id, metadata in assets.items()
        if is_relevant(asset_id, metadata)
    ]
    candidate_map = {asset_id: metadata for asset_id, metadata in candidates}
    selected = [
        (asset_id, candidate_map[asset_id])
        for asset_id in STARTER_IDS
        if asset_id in candidate_map
    ]
    selected_ids = {asset_id for asset_id, _ in selected}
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
    if len(models) < 7:
        raise RuntimeError(f"Only {len(models)} models with verified original diffuse maps are available")
    if not all(model.get("diffuseTexture") for model in models):
        raise RuntimeError("Catalog contains a model without an original diffuse/albedo texture")
    cache_count = build_textured_cache(models)
    cache_ids = {model["apiId"] for model in models if model.get("localTexturedAsset")}
    required_cache_ids = {"CoffeeTable_01", "Barrel_02"}
    if not required_cache_ids.issubset(cache_ids):
        raise RuntimeError(f"Missing local original-texture caches: {sorted(required_cache_ids - cache_ids)}")
    if cache_count < 5:
        raise RuntimeError(f"Only {cache_count} original textured GLB caches were built")
    catalog = {
        "source": "Poly Haven API /assets?t=models and /files/{id}",
        "license": "CC0-1.0",
        "maxBasePolygons": MAX_BASE_POLYGONS,
        "maxTriangles": 25000,
        "textureResolution": "1k",
        "requiresDiffuseTexture": True,
        "models": models,
    }
    CATALOG_PATH.write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        f"Catalog updated: {len(models)} models with verified original 1K diffuse/albedo maps; "
        f"{cache_count} local GLB caches embed their original PBR textures"
    )


if __name__ == "__main__":
    main()
