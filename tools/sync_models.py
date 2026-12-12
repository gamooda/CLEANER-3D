import argparse
import json
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODEL_DIR = ROOT / "assets" / "models" / "polyhaven"
API_ROOT = "https://api.polyhaven.com/files/"
ASSETS = [
    ("tea_set_01", "Викторианский чайный сервиз", 9993),
    ("jug_01", "Керамический молочник", 5770),
    ("metal_jug", "Старинный металлический кувшин", 6040),
    ("pipe_wrench", "Слесарный трубный ключ", 10746),
    ("bench_vice_01", "Настольные тиски", 2864),
    ("metal_toolbox", "Старинный металлический ящик для инструментов", 14228),
    ("brass_pan_01", "Латунная сковорода", 4000),
    ("hand_plane_no4", "Столярный рубанок", 8000),
    ("wooden_hammer_01", "Деревянный молоток", 4000),
    ("wooden_bowl_02", "Деревянная миска", 5000),
]
KHRONOS_MODEL = {
    "id": "diffuse-teacup",
    "title": "Фарфоровая чашка и блюдце",
    "source": "Khronos / Poly Haven • CC0 1.0 • 28K triangles",
    "sourceUrl": "https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/DiffuseTransmissionTeacup",
    "asset": "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/DiffuseTransmissionTeacup/glTF-Binary/DiffuseTransmissionTeacup.glb",
    "triangles": 28184,
    "materials": ["ceramic", "glazed porcelain"],
}

def request_bytes(url):
    request = urllib.request.Request(url, headers={"User-Agent": "CLEANER-3D/2.0"})
    with urllib.request.urlopen(request, timeout=90) as response:
        return response.read()

def request_json(url):
    return json.loads(request_bytes(url).decode("utf-8"))

def download_asset(asset_id, resolution):
    metadata = request_json(API_ROOT + asset_id)
    entry = (metadata.get("gltf") or {}).get(resolution, {}).get("gltf")
    if not entry or not entry.get("url"):
        raise RuntimeError(f"No {resolution} glTF file available for {asset_id}")
    with tempfile.TemporaryDirectory() as temp_dir:
        temp = Path(temp_dir)
        gltf_path = temp / (asset_id + ".gltf")
        gltf_path.write_bytes(request_bytes(entry["url"]))
        for relative_path, info in (entry.get("include") or {}).items():
            target = temp / relative_path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(request_bytes(info["url"]))
        try:
            from pygltflib import GLTF2, ImageFormat
        except ImportError as error:
            raise RuntimeError("Install pygltflib: python -m pip install pygltflib") from error
        gltf = GLTF2().load(str(gltf_path))
        gltf.convert_images(ImageFormat.DATAURI, path=str(temp))
        output = MODEL_DIR / (asset_id + ".glb")
        gltf.save_binary(str(output))
    if output.read_bytes()[:4] != b"glTF":
        output.unlink(missing_ok=True)
        raise RuntimeError(f"Invalid GLB generated for {asset_id}")
    return output.stat().st_size

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--res", default="2k", choices=["1k", "2k", "4k", "8k"])
    args = parser.parse_args()
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    models = []
    failures = []
    for asset_id, title, triangles in ASSETS:
        try:
            size = download_asset(asset_id, args.res)
            print(f"Downloaded {asset_id}: {size / 1e6:.2f} MB")
            models.append({
                "id": asset_id.replace("_", "-"),
                "title": title,
                "source": f"Poly Haven • CC0 1.0 • {triangles // 1000}K triangles",
                "sourceUrl": f"https://polyhaven.com/a/{asset_id}",
                "asset": f"assets/models/polyhaven/{asset_id}.glb",
                "triangles": triangles,
            })
        except Exception as error:
            failures.append((asset_id, str(error)))
            print(f"Skipped {asset_id}: {error}")
    models.append(KHRONOS_MODEL)
    catalog = {
        "source": "Poly Haven + Khronos glTF Sample Assets",
        "license": "CC0-1.0",
        "models": models,
    }
    (ROOT / "catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\\n", encoding="utf-8")
    print(f"Catalog updated: {len(models)} models; {len(failures)} downloads failed")
    if not any(model["id"] == "jug-01" for model in models):
        raise SystemExit("Required Poly Haven Jug 01 model is missing")

if __name__ == "__main__":
    main()
