"""
Proof that a slimmed STEP file still holds every part as it was.

    python -m boarddd.step.slimcheck board.step board.step.gz [--workers 3] [--json]

`boarddd.step.slimfile` checks what it wrote by reading it again as text. This is the other, slower
proof, which takes nothing from it on trust: OpenCascade reads every model of both files, one at a
time, and what it makes of them is compared.

* **Every instance** on the board: designator, model name and placement, exactly; the instances
  inside a part too. Missing and new ones are named. The board's own films are counted as left out.
* **Every model** used by one of them, and the board body: solids, faces, edges and vertices, faces
  of each surface type, volume, area and bounding box from the exact B-rep.
* **Every surface and colour**: both are tessellated alike (`boarddd.step.glb`'s full level of
  detail) and compared triangle by triangle within each colour; the largest distance between
  corresponding points is reported. The tessellation follows the exact surfaces, so equal
  surfaces give equal triangles, and a picture drawn from either file is the same picture.

Exit code 0 when all of it agrees, 1 when anything does not. Needs the `[step]` extra.
"""

from __future__ import annotations

import argparse
import json
import multiprocessing
import os
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from ._extra import require

require(__name__)

import numpy as np  # noqa: E402

from . import index as stepindex  # noqa: E402
from .slimfile import _LABEL, _film, unpack  # noqa: E402

__all__ = ["compare", "model"]

#: What counts as equal: a share of the volume or area, and millimetres.
RELATIVE, MILLIMETRES = 1e-9, 1e-6


def _count(shape, kind) -> int:
    from OCP.collections import IndexedMap_TopoDS_Shape_TopTools_ShapeMapHasher as ShapeMap
    from OCP.TopExp import TopExp

    found = ShapeMap()
    TopExp.MapShapes_s(shape, kind, found)
    return found.Extent()


def model(step: bytes) -> dict:
    """One product, cut out of a board (`index.carve`), as numbers and as triangles by colour."""
    from OCP.TopAbs import TopAbs_EDGE, TopAbs_VERTEX

    from . import glb, occ
    from .measure import measure

    document = occ.read(step)
    shapes = [occ.shape_of(label) for label in occ.free_shapes(document)]
    numbers = []
    for shape in shapes:
        found = None if shape is None or shape.IsNull() else measure(shape)
        if found is None:  # no faces in it
            continue
        numbers.append(
            {
                "solids": found.solids,
                "faces": found.faces,
                "face_types": found.face_types,
                "edges": _count(shape, TopAbs_EDGE),
                "vertices": _count(shape, TopAbs_VERTEX),
                "volume": found.volume,
                "area": found.area,
                "box": [*found.bbox_min, *found.bbox_max],
            }
        )
    fine = min(glb.LODS, key=lambda lod: lod.linear)
    meshes = [(tuple(color), points, triangles) for color, points, _n, triangles in glb._mesh_doc(document, fine)]
    return {"shapes": numbers, "meshes": meshes}


def _pair(task: tuple[str, bytes, bytes]) -> dict:
    """What differs between a model before and after: {"name", "differences", "distance", ...}."""
    name, before, after = task
    one, two = model(before), model(after)
    differences = []
    if len(one["shapes"]) != len(two["shapes"]):
        differences.append(f"{len(one['shapes'])} shapes, then {len(two['shapes'])}")
    for old, new in zip(one["shapes"], two["shapes"], strict=False):
        for what in ("solids", "faces", "face_types", "edges", "vertices"):
            if old[what] != new[what]:
                differences.append(f"{what}: {old[what]}, then {new[what]}")
        for what in ("volume", "area"):
            if abs(old[what] - new[what]) > RELATIVE * max(abs(old[what]), 1.0):
                differences.append(f"{what}: {old[what]!r}, then {new[what]!r}")
        off = max(abs(a - b) for a, b in zip(old["box"], new["box"], strict=True))
        if off > MILLIMETRES:
            differences.append(f"bounding box off by {off} mm")
    distance, triangles = 0.0, 0
    if [m[0] for m in one["meshes"]] != [m[0] for m in two["meshes"]]:
        differences.append("the colours differ")
    else:
        for (color, points, faces), (_c, others, other_faces) in zip(one["meshes"], two["meshes"], strict=True):
            triangles += len(faces) // 3 if faces.ndim == 1 else len(faces)
            if points.shape != others.shape or not np.array_equal(faces, other_faces):
                differences.append(f"the surfaces of colour {tuple(round(c, 3) for c in color[:3])} differ")
            elif len(points):
                gap = np.linalg.norm(points.astype(np.float64) - others.astype(np.float64), axis=1)
                distance = max(distance, float(gap.max()))
    if distance > MILLIMETRES:
        differences.append(f"surfaces up to {distance} mm apart")
    return {
        "name": name,
        "differences": differences,
        "distance": distance,
        "triangles": triangles,
        "faces": sum(s["faces"] for s in one["shapes"]),
        "solids": sum(s["solids"] for s in one["shapes"]),
    }


def _load(path, folder: Path, name: str) -> stepindex.Structure:
    text = folder / name
    unpack(path, text)
    return stepindex.structure(stepindex.Index(text.read_bytes()))


def _instances(found: stepindex.Structure) -> list[tuple]:
    """Every occurrence at every level that is not a film: (path of names, model, placement, product)."""
    rows, root = [], stepindex.board_root(found)
    pending = [((), root, frozenset([root]))]
    while pending:
        path, parent, above = pending.pop()
        for occurrence in found.children.get(parent, []):
            product = found.names.get(occurrence.child, "")
            rows.append((path + (occurrence.name,), product, occurrence.placement, occurrence.child))
            if occurrence.child not in above:
                pending.append((path + (occurrence.name,), occurrence.child, above | {occurrence.child}))
    return rows


def compare(before: str | os.PathLike, after: str | os.PathLike, *, workers: int = 3) -> dict:
    """
    {"same": bool, "parts", "models", "left_out", "missing", "new", "moved", "differing", "distance", ...}:
    see the module's text. Films of the board that `after` does not have are `left_out`, not `missing`.
    """
    started = time.perf_counter()
    with tempfile.TemporaryDirectory() as folder:
        old = _load(before, Path(folder), "before.step")
        new = _load(after, Path(folder), "after.step")
    was, now = _instances(old), _instances(new)
    # One name can stand several times under a parent: they are paired in the file's order.
    unpaired: dict[tuple, list] = {}
    for row in now:
        unpaired.setdefault(row[:2], []).append(row)
    left_out, missing, moved, pairs, parts = [], [], [], {}, 0
    for path, product, placement, child in was:
        partners = unpaired.get((path, product))
        if not partners:
            film = _film(product) and _LABEL.match(path[-1])
            (left_out if film else missing).append(f"{'/'.join(path)} ({product})")
            continue
        partner = partners.pop(0)
        if not np.array_equal(placement, partner[2]):
            moved.append("/".join(path))
        if len(path) == 1:
            pairs.setdefault((child, partner[3]), product)
            parts += not _LABEL.match(path[0])
    extra = [f"{'/'.join(path)} ({product})" for rows in unpaired.values() for path, product, _p, _c in rows]
    if not was:  # no assembly: one product, compared whole
        pairs = {(a, b): old.names.get(a, "") for a, b in zip(old.roots, new.roots, strict=False)}
    tasks = ((name, stepindex.carve(old, a), stepindex.carve(new, b)) for (a, b), name in pairs.items())
    if workers > 1 and len(pairs) > 1:
        with ProcessPoolExecutor(workers, mp_context=multiprocessing.get_context("spawn")) as pool:
            models = list(pool.map(_pair, tasks))
    else:
        models = [_pair(task) for task in tasks]
    differing = [found for found in models if found["differences"]]
    return {
        "same": not (missing or moved or extra or differing) and bool(models),
        "parts": parts,
        "instances": len(was) - len(left_out),
        "models": len(models),
        "solids": sum(found["solids"] for found in models),
        "faces": sum(found["faces"] for found in models),
        "triangles": sum(found["triangles"] for found in models),
        "distance_mm": max((found["distance"] for found in models), default=0.0),
        "left_out": left_out,
        "missing": missing,
        "new": extra,
        "moved": moved,
        "differing": differing,
        "seconds": round(time.perf_counter() - started, 1),
    }


def _main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m boarddd.step.slimcheck", description=__doc__.split("\n\n")[0])
    parser.add_argument("before")
    parser.add_argument("after")
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--json", action="store_true", help="the whole result as JSON")
    args = parser.parse_args(argv)
    found = compare(args.before, args.after, workers=args.workers)
    if args.json:
        print(json.dumps(found, indent=1))
        return 0 if found["same"] else 1
    print(
        f"{'the same' if found['same'] else 'NOT the same'}: {found['parts']} parts ({found['instances']} instances at "
        f"all levels), {found['models']} models, {found['solids']} solids, {found['faces']} faces, "
        f"{found['triangles']} triangles; largest distance {found['distance_mm']:g} mm; "
        f"{len(found['left_out'])} films left out; {found['seconds']} s"
    )
    for what in ("missing", "new", "moved"):
        for name in found[what][:20]:
            print(f"  {what}: {name}")
    for each in found["differing"][:20]:
        print(f"  {each['name']}: {'; '.join(each['differences'])}")
    return 0 if found["same"] else 1


if __name__ == "__main__":
    sys.exit(_main())
