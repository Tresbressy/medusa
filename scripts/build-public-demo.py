"""Build only the public starter and demo assets, independent of local launch notes."""
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "examples" / "empty-cart"
MEDIA = ROOT / "docs" / "demo"
OUT = ROOT / "dist" / "public-demo"
STARTER = ("README.md", "cart.mjs", "cart.test.mjs", "check.mjs")


def archive(target, files):
    # Stable timestamps and line endings give reviewers reproducible archives.
    with ZipFile(target, "w") as z:
        for file in files:
            data = file.read_bytes()
            if file.suffix in (".mjs", ".md", ".srt"):
                data = data.replace(b"\r\n", b"\n")
            if not data:
                raise ValueError(f"Empty input: {file.name}")
            info = ZipInfo(file.name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            z.writestr(info, data, compress_type=ZIP_DEFLATED)
    with ZipFile(target) as z:
        if z.testzip() or z.namelist() != [file.name for file in files]:
            raise ValueError(f"Invalid archive: {target}")


def build():
    OUT.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=OUT) as folder:
        stage = Path(folder)
        sample = stage / "Medusa-empty-cart.zip"
        archive(sample, [SAMPLE / name for name in STARTER])
        files = [sample]
        for ext in ("mp4", "srt"):
            src = MEDIA / f"Medusa-cart-walkthrough.{ext}"
            dest = stage / src.name
            data = src.read_bytes()
            if ext == "mp4" and data[4:8] != b"ftyp":
                raise ValueError("Expected an MP4 file")
            dest.write_bytes(data if ext == "mp4" else data.replace(b"\r\n", b"\n"))
            files.append(dest)
        kit = stage / "Medusa-public-demo-kit.zip"
        archive(kit, files)
        files.append(kit)
        hashes = stage / "Medusa-demo-SHA256SUMS.txt"
        hashes.write_bytes("".join(f"{sha256(f.read_bytes()).hexdigest()}  {f.name}\n" for f in files).encode("ascii"))
        for file in files + [hashes]:
            file.replace(OUT / file.name)
    print(hashes.name, "and four public assets written to", OUT)


if __name__ == "__main__":
    build()
