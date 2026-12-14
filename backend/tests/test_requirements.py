"""The production image installs only requirements.txt. Every package the app imports must come from it
(directly or as a dependency of something in it), not from requirements-dev.txt."""
import ast
import re
import sys
from importlib.metadata import PackageNotFoundError, packages_distributions, requires
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _norm(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def _split(req: str) -> tuple[str, set[str]]:
    """'uvicorn[standard]==0.56' -> ('uvicorn', {'standard'})."""
    m = re.match(r"\s*([A-Za-z0-9_.-]+)\s*(?:\[([^\]]*)\])?", req)
    return _norm(m.group(1)), {_norm(x) for x in (m.group(2) or "").split(",") if x.strip()}


def _pinned(path: Path) -> dict[str, set[str]]:
    out: dict[str, set[str]] = {}
    for line in path.read_text().splitlines():
        line = line.split("#")[0].strip()
        if line and not line.startswith("-"):
            name, extras = _split(line)
            out.setdefault(name, set()).update(extras)
    return out


def _closure(roots: dict[str, set[str]]) -> set[str]:
    """The packages plus everything they install, as pip would resolve them (extras only where asked for)."""
    seen: set[tuple[str, str]] = set()
    todo = [(n, e) for n, extras in roots.items() for e in ["", *extras]]
    while todo:
        n, extra = todo.pop()
        if (n, extra) in seen:
            continue
        seen.add((n, extra))
        try:
            reqs = requires(n) or []
        except PackageNotFoundError:
            continue
        for r in reqs:
            spec, _, marker = r.partition(";")
            want = re.search(r"extra\s*==\s*['\"]([^'\"]+)['\"]", marker)
            if (_norm(want.group(1)) if want else "") != extra:
                continue
            name, extras = _split(spec)
            todo += [(name, e) for e in ["", *extras]]
    return {n for n, _ in seen}


def _imports() -> set[str]:
    mods = set()
    for f in (ROOT / "app").rglob("*.py"):
        for node in ast.walk(ast.parse(f.read_text())):
            if isinstance(node, ast.Import):
                mods |= {a.name.split(".")[0] for a in node.names}
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                mods.add(node.module.split(".")[0])
    return {m for m in mods if m != "app" and m not in sys.stdlib_module_names}


def test_every_import_is_a_production_requirement():
    prod = _closure(_pinned(ROOT / "requirements.txt"))
    dists = packages_distributions()
    missing = {}
    for mod in sorted(_imports()):
        owners = {_norm(d) for d in dists.get(mod, [])}
        if not owners & prod:
            missing[mod] = sorted(owners) or ["(not installed)"]
    assert not missing, f"Imported by the app but not installed by requirements.txt: {missing}"


def test_zoneinfo_data_ships_with_the_image():
    # python:3.13-slim may have no system time zone files; the tzdata package covers that.
    assert "tzdata" in _pinned(ROOT / "requirements.txt")


def test_dev_requirements_build_on_production():
    first = (ROOT / "requirements-dev.txt").read_text().splitlines()[0].strip()
    assert first == "-r requirements.txt"
