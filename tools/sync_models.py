import base64
import json
import shutil
import struct
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CATALOG_PATH = ROOT / "catalog.json"
FAST_ASSET_DIR = ROOT / "assets" / "models" / "fast-start"
API_ROOT = "https://api.polyhaven.com"
USER_AGENT = "CLEANER-3D/3.3 (+https://github.com/gamooda/CLEANER-3D)"
MAX_BASE_POLYGONS = 12000
MAX_MODELS = 120
MAX_FAST_GLB_BYTES = 16 * 1024 * 1024
FAST_START_IDS = (
    "vintage_pocket_watch",
    "medical_box",
    "jug_01",
    "metal_jug",
    "bench_vice_01",
)
FAST_LOCAL_SOURCE_ASSETS = {
    "jug_01": "assets/models/polyhaven/jug_01.glb",
    "metal_jug": "assets/models/polyhaven/metal_jug.glb",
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

def request_bytes(url,timeout=45):
    request = urllib.request.Request(
        url,
        headers={"User-Agent":USER_AGENT,"Accept":"application/octet-stream, model/gltf+json, model/gltf-binary"},
    )
    with urllib.request.urlopen(request,timeout=timeout) as response:
        return response.read()

def request_json(url):
    request = urllib.request.Request(url,headers={"User-Agent":USER_AGENT,"Accept":"application/json"})
    with urllib.request.urlopen(request,timeout=45) as response:
        return json.loads(response.read().decode("utf-8"))

def normalize_asset_path(value):
    path = urllib.parse.unquote(str(value or "")).replace("\\","/")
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

def resolve_include_url(uri,include):
    normalized = normalize_asset_path(uri)
    for path,value in include.items():
        if normalize_asset_path(path) == normalized:
            return value.get("url","") if isinstance(value,dict) else str(value)
    for path,value in include.items():
        candidate = normalize_asset_path(path)
        if normalized.endswith("/"+candidate) or candidate.endswith("/"+normalized):
            return value.get("url","") if isinstance(value,dict) else str(value)
    if str(uri).startswith(("http://","https://")):
        return str(uri)
    raise RuntimeError(f"Poly Haven include URL missing for buffer: {uri}")

def load_buffer(uri,include):
    if uri.startswith("data:"):
        header,payload = uri.split(",",1)
        if ";base64" in header:
            return base64.b64decode(payload)
        return urllib.parse.unquote_to_bytes(payload)
    return request_bytes(resolve_include_url(uri,include))

def strip_optional_material_maps(document):
    document["images"] = []
    document["textures"] = []
    document["samplers"] = []
    for material in document.get("materials",[]):
        pbr = material.get("pbrMetallicRoughness")
        if isinstance(pbr,dict):
            pbr.pop("baseColorTexture",None)
            pbr.pop("metallicRoughnessTexture",None)
            pbr.setdefault("roughnessFactor",0.82)
            pbr.setdefault("metallicFactor",0.04)
        material.pop("normalTexture",None)
        material.pop("occlusionTexture",None)
        material.pop("emissiveTexture",None)
        material.pop("extensions",None)
    document.pop("extensionsUsed",None)
    document.pop("extensionsRequired",None)

def make_glb(document,binary_data):
    document["buffers"] = [{"byteLength":len(binary_data)}] if binary_data else []
    json_chunk = json.dumps(document,separators=(",",":"),ensure_ascii=False).encode("utf-8")
    json_chunk += b" " * ((4-len(json_chunk)%4)%4)
    binary_chunk = bytes(binary_data)
    binary_chunk += b"\\x00" * ((4-len(binary_chunk)%4)%4)
    chunks = [struct.pack("<II",len(json_chunk),0x4E4F534A),json_chunk]
    if binary_chunk:
        chunks.extend([struct.pack("<II",len(binary_chunk),0x004E4942),binary_chunk])
    total_length = 12+sum(len(chunk) for chunk in chunks)
    return struct.pack("<4sII",b"glTF",2,total_length)+b"".join(chunks)

def build_texture_free_glb(model):
    api_id = model["apiId"]
    if api_id in FAST_LOCAL_SOURCE_ASSETS:
        source = ROOT / FAST_LOCAL_SOURCE_ASSETS[api_id]
        if source.is_file() and source.read_bytes()[:4] == b"glTF":
            output = FAST_ASSET_DIR / f"{api_id}.glb"
            output.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(source,output)
            if output.stat().st_size > MAX_FAST_GLB_BYTES:
                raise RuntimeError(f"Prepacked GLB is too large: {output.stat().st_size}")
            print(f"Using existing compact GLB for {api_id}: {output.stat().st_size} bytes")
            return f"assets/models/fast-start/{api_id}.glb"

    payload = request_bytes(model["asset"])
    if payload[:4] == b"glTF":
        glb_bytes = payload
    else:
        document = json.loads(payload.decode("utf-8"))
        include = model.get("include") or {}
        original_buffers = document.get("buffers") or []
        merged = bytearray()
        offsets = []
        for buffer_index,buffer in enumerate(original_buffers):
            uri = buffer.get("uri","")
            data = load_buffer(uri,include) if uri else b""
            while len(merged)%4:
                merged.append(0)
            offset = len(merged)
            offsets.append(offset)
            merged.extend(data)
            if len(merged) > MAX_FAST_GLB_BYTES:
                raise RuntimeError(f"Geometry buffer exceeds {MAX_FAST_GLB_BYTES} bytes")
        for view in document.get("bufferViews",[]):
            source_index = int(view.get("buffer",0))
            view["byteOffset"] = int(view.get("byteOffset",0))+offsets[source_index]
            view["buffer"] = 0
        strip_optional_material_maps(document)
        glb_bytes = make_glb(document,merged)

    if len(glb_bytes)>MAX_FAST_GLB_BYTES:
        raise RuntimeError(f"Texture-free GLB too large: {len(glb_bytes)} bytes")
    if glb_bytes[:4]!=b"glTF":
        raise RuntimeError(f"Invalid GLB generated for {api_id}")
    output = FAST_ASSET_DIR / f"{api_id}.glb"
    output.parent.mkdir(parents=True,exist_ok=True)
    output.write_bytes(glb_bytes)
    print(f"Packed texture-free fast-start GLB: {api_id} ({len(glb_bytes)} bytes)")
    return f"assets/models/fast-start/{api_id}.glb"

def verify_download_url(url):
    request = urllib.request.Request(url,headers={"User-Agent":USER_AGENT,"Range":"bytes=0-0"})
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
            fast_asset = build_texture_free_glb(model)
            model["fastAsset"] = fast_asset
            model["fastVerified"] = True
            verified += 1
        except Exception as error:
            model["fastStart"] = False
            model["fastVerified"] = False
            model.pop("fastAsset",None)
            print(f"Fast-start packaging failed: {model['apiId']}: {error}")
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
    searchable = title+" "+category+" "+tags
    return not any(value in searchable for value in BLOCKED_TERMS)

def primary_category(metadata):
    return str(metadata.get("category") or "Other").split("/")[0]

def select_diverse(candidates,limit):
    buckets = {}
    for asset_id,metadata in candidates:
        buckets.setdefault(primary_category(metadata),[]).append((asset_id,metadata))
    for bucket in buckets.values():
        bucket.sort(key=lambda value:str(value[1].get("name") or value[0]).lower())
    selected = []
    while buckets and len(selected)<limit:
        for category in list(buckets):
            bucket = buckets[category]
            if bucket:
                selected.append(bucket.pop(0))
            if not bucket:
                del buckets[category]
            if len(selected)>=limit:
                break
    return selected

def build_model(item):
    asset_id,metadata = item
    try:
        payload = request_json(f"{API_ROOT}/files/{asset_id}")
        files = payload.get("data") or payload
        one_k = (files.get("gltf") or {}).get("1k") or {}
        file_entry = one_k.get("glb") or one_k.get("gltf")
        if not file_entry or not file_entry.get("url"):
            raise RuntimeError("No 1K glTF/GLB download URL returned by API")
        include = {}
        for relative_path,info in (file_entry.get("include") or {}).items():
            if not isinstance(info,dict) or not info.get("url"):
                raise RuntimeError(f"Invalid include entry: {relative_path}")
            include[str(relative_path)] = str(info["url"])
        return {
            "id":asset_id.replace("_","-"),
            "apiId":asset_id,
            "title":str(metadata.get("name") or asset_id),
            "source":"Poly Haven • CC0 1.0",
            "sourceUrl":f"https://polyhaven.com/a/{asset_id}",
            "asset":str(file_entry["url"]),
            "include":include,
            "fileFormat":"glb" if "glb" in one_k else "gltf",
            "triangles":int(metadata.get("polycount") or 0),
            "category":str(metadata.get("category") or ""),
            "thumbnail":str(metadata.get("thumbnail_url") or ""),
            "fastStart":asset_id in FAST_START_IDS,
        }
    except Exception as error:
        print(f"Skipped {asset_id}: {error}")
        return None

def main():
    FAST_ASSET_DIR.mkdir(parents=True,exist_ok=True)
    assets=request_json(f"{API_ROOT}/assets?t=models")
    candidates=[(asset_id,metadata) for asset_id,metadata in assets.items() if is_relevant(asset_id,metadata)]
    candidate_map={asset_id:metadata for asset_id,metadata in candidates}
    selected=[(asset_id,candidate_map[asset_id]) for asset_id in FAST_START_IDS if asset_id in candidate_map]
    selected_ids={asset_id for asset_id,_ in selected}
    remaining=[(asset_id,metadata) for asset_id,metadata in candidates if asset_id not in selected_ids]
    selected.extend(select_diverse(remaining,MAX_MODELS-len(selected)))
    models=[]
    with ThreadPoolExecutor(max_workers=8) as executor:
        futures=[executor.submit(build_model,item) for item in selected]
        for future in as_completed(futures):
            model=future.result()
            if model:
                models.append(model)
    priority={asset_id:index for index,asset_id in enumerate(FAST_START_IDS)}
    models.sort(key=lambda model:(0,priority[model["apiId"]]) if model["fastStart"] else (1,model["category"].lower(),model["title"].lower()))
    fast_count=verify_fast_start(models)
    models.sort(key=lambda model:(0,priority[model["apiId"]]) if model.get("fastVerified") else (1,model["category"].lower(),model["title"].lower()))
    if len(models)<7:
        raise RuntimeError(f"Only {len(models)} compatible models found; catalog was not replaced")
    if fast_count<3:
        raise RuntimeError(f"Only {fast_count} packed fast-start GLB models were built")
    catalog={
        "source":"Poly Haven API /assets?t=models and /files/{id}",
        "license":"CC0-1.0",
        "maxBasePolygons":MAX_BASE_POLYGONS,
        "maxTriangles":25000,
        "textureResolution":"1k",
        "models":models,
    }
    CATALOG_PATH.write_text(json.dumps(catalog,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(f"Catalog updated: {len(models)} models; {fast_count} packed texture-free fast-start GLBs")

if __name__ == "__main__":
    main()
