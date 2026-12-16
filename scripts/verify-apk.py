"""Verify all build files are present inside the APK. Use only the known dist paths."""
from pathlib import Path
from zipfile import ZipFile
import hashlib
import shutil

apk = Path("android/app/build/outputs/apk/debug/app-debug.apk")
out = Path("artifacts/apk-assets")
with ZipFile(apk) as archive:
    assert archive.testzip() is None
    for path in Path("dist").rglob("*"):
        if not path.is_file():
            continue
        name = path.relative_to("dist").as_posix()
        packaged = archive.read("assets/public/" + name)
        assert packaged == path.read_bytes(), name
        dest = out / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(packaged)
    for lang in ["eng", "fil", "ceb", "ara"]:
        assert archive.getinfo("assets/public/ocr/" + lang + ".traineddata").file_size > 0
target = Path("artifacts/HalalScan-pilot.apk")
shutil.copyfile(apk, target)
print("Verified all distributed files", hashlib.sha256(target.read_bytes()).hexdigest())