import hashlib
import io
import json
import urllib.request
from dataclasses import dataclass
from pathlib import Path

MANIFEST = Path(__file__).resolve().parent.parent / "manifest.json"
RENDER_SCALE = 2.5


@dataclass(frozen=True)
class Case:
    id: str
    document: str
    page: int
    box: tuple[float, float, float, float]
    kind: str


def load_manifest(path: Path = MANIFEST) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def cases_of(manifest: dict) -> list[Case]:
    return [Case(c["id"], c["document"], c["page"], tuple(c["box"]), c["kind"]) for c in manifest["cases"]]


def download(url: str, sha256: str, target: Path) -> Path:
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(url, timeout=120) as response:  # noqa: S310 - https URLs from the manifest
            target.write_bytes(response.read())
    if hashlib.sha256(target.read_bytes()).hexdigest() != sha256:
        raise SystemExit(f"{target.name} does not match the sha256 in the manifest")
    return target


def crop_png(pdf: Path, case: Case) -> bytes:
    import pypdfium2

    document = pypdfium2.PdfDocument(str(pdf))
    image = document[case.page - 1].render(scale=RENDER_SCALE).to_pil()
    x0, y0, x1, y1 = (round(v * RENDER_SCALE) for v in case.box)
    out = io.BytesIO()
    image.crop((x0, y0, x1, y1)).convert("RGB").save(out, format="PNG")
    return out.getvalue()


def render_all(manifest: dict, work: Path) -> list[tuple[str, bytes]]:
    pdfs = {
        key: download(doc["url"], doc["sha256"], work / f"{key}.pdf") for key, doc in manifest["documents"].items()
    }
    return [(case.id, crop_png(pdfs[case.document], case)) for case in cases_of(manifest)]
