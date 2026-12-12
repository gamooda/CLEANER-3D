import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODEL_DIR = ROOT / "assets" / "models"
SOURCE_REPO = "m4gr3d/Godot-Android-Samples"
SOURCE_BRANCH = "main"
SOURCE_DIR = "apps/gltf_viewer/godot/gltfs/food_kit/"
API_TREE = f"https://api.github.com/repos/{SOURCE_REPO}/git/trees/{SOURCE_BRANCH}?recursive=1"
RAW_ROOT = f"https://raw.githubusercontent.com/{SOURCE_REPO}/{SOURCE_BRANCH}/"
MODEL_NAMES = {
    "mug": ("Керамическая кружка", "mug.glb"),
    "cup": ("Чайная чашка", "cup.glb"),
    "pot": ("Кухонная кастрюля", "pot.glb"),
    "pan": ("Сковорода", "pan.glb"),
    "plate": ("Керамическая тарелка", "plate.glb"),
    "bowl": ("Глубокая миска", "bowl.glb"),
    "cookingKnife": ("Нож повара", "cooking-knife.glb"),
    "glass": ("Стеклянный стакан", "glass.glb")
}

def get_json(url):
    request = urllib.request.Request(url, headers={"User-Agent": "CLEANER-3D-model-sync"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.loads(response.read().decode("utf-8"))

def download(url, destination):
    request = urllib.request.Request(url, headers={"User-Agent": "CLEANER-3D-model-sync"})
    with urllib.request.urlopen(request, timeout=60) as response:
        content = response.read()
    if len(content) < 20 or content[:4] != b"glTF":
        raise RuntimeError(f"Invalid GLB file: {url}")
    destination.write_bytes(content)

def main():
    tree = get_json(API_TREE)
    available = {entry["path"] for entry in tree.get("tree", []) if entry.get("type") == "blob"}
    models = []
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    for source_name, details in MODEL_NAMES.items():
        title, output_name = details
        source_path = SOURCE_DIR + source_name + ".glb"
        if source_path not in available:
            continue
        destination = MODEL_DIR / output_name
        download(RAW_ROOT + source_path, destination)
        models.append({
            "id": source_name,
            "title": title,
            "source": "Kenney Food Kit • CC0 1.0",
            "sourceUrl": "https://kenney.nl/assets/food-kit",
            "asset": "assets/models/" + output_name
        })
        print(f"Downloaded {output_name} ({destination.stat().st_size} bytes)")
    if not models:
        raise RuntimeError("No matching GLB models were found in the source repository")
    catalog = {
        "source": "Kenney Food Kit",
        "sourceUrl": "https://kenney.nl/assets/food-kit",
        "author": "Kenney",
        "license": "CC0-1.0",
        "models": models
    }
    (ROOT / "catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Catalog updated: {len(models)} models")

if __name__ == "__main__":
    main()
