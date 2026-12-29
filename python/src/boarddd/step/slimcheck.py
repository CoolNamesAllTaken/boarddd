"""
Proof that a slimmed STEP file still holds every part as it was.

    python -m boarddd.step.slimcheck board.step board.step.gz [--json]

`boarddd.step.slimfile` checks what it wrote by reading it again as text. This is the other, slower
proof, which takes nothing from it on trust: OpenCascade reads both files whole, as any other program
would, and what it makes of them is compared.

* **Every instance**, at every level: its name, its model's name, where it is and a colour of its own,
  exactly. Missing and new ones are named. The board's own films may be gone, and are listed as left
  out. Films inside a part are the part's: they are compared like anything else, and one that is gone
  is missing, unless `inside` (`--inside silkscreen,soldermask`) says that it was taken out on purpose.
* **Every model** and the board body: solids, faces, edges and vertices, faces of each surface type,
  volume, area, length of the edges and their middle, and bounding box from the exact B-rep. A part
  made of wires is compared by its edges; a model with nothing in it is named as not compared.
* **Every surface and colour**: both are tessellated alike (`boarddd.step.glb`'s full level of
  detail) and compared triangle by triangle within each colour; the largest distance between
  corresponding points is reported. The tessellation follows the exact surfaces, so equal
  surfaces give equal triangles, and a picture drawn from either file is the same picture.
* **Every face counted**: the texts must hold equally many without the films left out, and OpenCascade
  must have made as many of them, in both files. What it could not read, nobody has compared: then the
  files do not pass, however alike the rest is.

Exit code 0 when all of it agrees, 1 when anything does not. Needs the `[step]` extra, and as much
memory and time as OpenCascade takes for the original: minutes for a board with its copper in it.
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
from .slimfile import _BOARD, _LABEL, films_among, films_in, unpack  # noqa: E402

__all__ = ["compare", "model"]

#: What counts as equal: a share of the volume or area, and millimetres.
RELATIVE, MILLIMETRES = 1e-9, 1e-6
_DEPTH = 32


# ─── One file ────────────────────────────────────────────────────────────────


def _count(shape, kind) -> int:
    from OCP.collections import IndexedMap_TopoDS_Shape_TopTools_ShapeMapHasher as ShapeMap
    from OCP.TopExp import TopExp

    found = ShapeMap()
    TopExp.MapShapes_s(shape, kind, found)
    return found.Extent()


def _wires(shape) -> dict | None:
    """What there is to say of a shape's edges: how long they are, where their middle is, their box."""
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps

    from .measure import bbox

    box = bbox(shape)
    if box is None:
        return None
    lines = GProp_GProps()
    BRepGProp.LinearProperties_s(shape, lines)
    middle = lines.CentreOfMass()
    return {"length": lines.Mass(), "middle": [middle.X(), middle.Y(), middle.Z()], "box": [*box[0], *box[1]]}


def model(document) -> dict:
    """One product (an `occ.Doc` with nothing else in it) as numbers and as triangles by colour."""
    from OCP.TopAbs import TopAbs_EDGE, TopAbs_VERTEX

    from . import glb, occ
    from .measure import measure

    shapes = [occ.shape_of(label) for label in occ.free_shapes(document)]
    numbers = []
    for shape in shapes:
        wires = None if shape is None or shape.IsNull() else _wires(shape)
        if wires is None:  # nothing in it
            continue
        found = measure(shape)
        numbers.append(
            {
                "solids": found.solids if found else 0,
                "faces": found.faces if found else 0,
                "face_types": found.face_types if found else {},
                "edges": _count(shape, TopAbs_EDGE),
                "vertices": _count(shape, TopAbs_VERTEX),
                "volume": found.volume if found else 0.0,
                "area": found.area if found else 0.0,
                **wires,
            }
        )
    if not any(each["faces"] for each in numbers):  # an antenna of wires: there is nothing to tessellate
        return {"shapes": numbers, "meshes": []}
    fine = min(glb.LODS, key=lambda lod: lod.linear)
    meshes = [(tuple(color), points, triangles) for color, points, _n, triangles in glb._mesh_doc(document, fine)]
    return {"shapes": numbers, "meshes": meshes}


def _own_colors(label) -> list:
    """The colours given to this instance itself, over what its model has."""
    from OCP.Quantity import Quantity_ColorRGBA
    from OCP.XCAFDoc import XCAFDoc_ColorTool, XCAFDoc_ColorType

    found = []
    for kind in (XCAFDoc_ColorType.XCAFDoc_ColorGen, XCAFDoc_ColorType.XCAFDoc_ColorSurf):
        color = Quantity_ColorRGBA()
        if XCAFDoc_ColorTool.GetColor_s(label, kind, color):
            rgb = color.GetRGB()
            found.append(tuple(round(v, 6) for v in (rgb.Red(), rgb.Green(), rgb.Blue(), color.Alpha())))
        else:
            found.append(None)
    return found


#: A film for the comparison: whether it is one of the board's own, and what it is called. A module may be
#: called as the board is, and its films then as the board's.
_Film = tuple[bool, str]


def _films(found: stepindex.Structure) -> dict[int, _Film]:
    """The films in a file's text, its board's own and those inside parts, by their occurrence."""
    films, root = films_in(found), stepindex.board_root(found)
    return {o.id: (o.parent == root, found.names.get(o.child, "")) for o in found.occurrences if o.id in films}


def _film_names(path: str) -> set[_Film]:
    return set(_films(stepindex.structure(stepindex.Index(Path(path).read_bytes()), styles=False)).values())


def _read(task: tuple[str, frozenset[_Film]]) -> dict:
    """
    A file read whole, but for the films in `skipped`, which the other file does not have:
    {"instances": [(path of names, model's name, placement, colours, key of its model, film)],
    "models": {key: `model`}, "faces": in the text, "read": of those, by OpenCascade}.
    `film`: None, or its kind and whether it is one of the board's own.
    """
    path, skipped = task
    from OCP.TopAbs import TopAbs_FACE
    from OCP.XCAFDoc import XCAFDoc_Editor

    from . import occ

    document = occ.read(path)
    instances, models, faces = [], {}, {}

    def name(label) -> str:
        # An unnamed instance is called by its label in this document, another one in the next.
        said = occ.label_name(label)
        return "=>" if _LABEL.match(said) else said

    def visit(label, names: tuple, placed, film: tuple[str, bool] | None, depth: int, board: bool):
        product = occ.referred(label)
        inside = occ.components(product) if depth < _DEPTH else []
        key = None
        if not inside:
            key = occ.label_entry(product)
            shape = occ.shape_of(product)
            faces[key] = 0 if shape is None or shape.IsNull() else _count(shape, TopAbs_FACE)
            if key not in models and not (film and (film[1], occ.label_name(product)) in skipped):
                alone = occ.new_doc()
                XCAFDoc_Editor.Extract_s(product, alone.shapes.Label(), False)
                models[key] = model(alone)
        instances.append((names, occ.label_name(product), placed.tolist(), _own_colors(label), key, film))
        kinds = films_among([(occ.label_name(i), occ.label_name(occ.referred(i))) for i in inside])
        # The board is the root, or the one thing in it (`index.board_root`).
        wrapped = board and len(inside) == 1 and len(occ.components(occ.referred(inside[0]))) > 1
        for instance, kind in zip(inside, kinds, strict=True):
            film_here = (kind, board) if kind and not occ.components(occ.referred(instance)) else None
            at = placed @ occ.location_matrix(instance)
            visit(instance, names + (name(instance),), at, film_here, depth + 1, wrapped)

    for label in occ.free_shapes(document):
        visit(label, (), np.eye(4), None, 0, True)
    return {
        "instances": instances,
        "models": models,
        "faces": _faces(path, skipped),
        "read": sum(count for key, count in faces.items() if key in models),
    }


def _faces(path: str, skipped: frozenset[_Film]) -> int:
    """The faces in a file's text, without those that only the films in `skipped` have."""
    index = stepindex.Index(Path(path).read_bytes())
    found = stepindex.structure(index, styles=False)
    films = {identifier for identifier, film in _films(found).items() if film in skipped}
    other = {o.child for o in found.occurrences if o.id not in films}
    reached = np.zeros(len(index), dtype=bool)
    for product in {o.child for o in found.occurrences if o.id in films} - other:
        starts = [index.position(i) for i in stepindex._starts(found, product)]
        index.walk_more([at for at in starts if at is not None], reached)
    kinds = ("ADVANCED_FACE", "FACE_SURFACE", "CURVE_BOUNDED_SURFACE")
    return sum(not reached[index.position(i)] for kind in kinds for i in index.of_type(kind))


# ─── Two files ───────────────────────────────────────────────────────────────


def _differences(name: str, one: dict, two: dict) -> dict:
    """What differs between a model before and after: {"name", "differences", "distance", ...}."""
    differences = []
    if len(one["shapes"]) != len(two["shapes"]):
        differences.append(f"{len(one['shapes'])} shapes, then {len(two['shapes'])}")
    for old, new in zip(one["shapes"], two["shapes"], strict=False):
        for what in ("solids", "faces", "face_types", "edges", "vertices"):
            if old[what] != new[what]:
                differences.append(f"{what}: {old[what]}, then {new[what]}")
        for what in ("volume", "area", "length"):
            if abs(old[what] - new[what]) > RELATIVE * max(abs(old[what]), 1.0):
                differences.append(f"{what}: {old[what]!r}, then {new[what]!r}")
        for what, said in (("box", "bounding box"), ("middle", "middle of its edges")):
            off = max(abs(a - b) for a, b in zip(old[what], new[what], strict=True))
            if off > MILLIMETRES:
                differences.append(f"{said} off by {off} mm")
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
        "empty": not one["shapes"] and not two["shapes"],
    }


def compare(
    before: str | os.PathLike, after: str | os.PathLike, *, inside: tuple[str, ...] = (), workers: int = 2
) -> dict:
    """
    {"same": bool, "parts", "models", "left_out", "missing", "new", "moved", "recoloured", "differing",
    "distance_mm", "unseen_faces", "lost_faces", "empty", ...}: see the module's text. `left_out`: films that
    `after` does not have, the board's own and, of the kinds named in `inside`, those inside parts. With
    `workers` above 1 each file is read in a process of its own.
    """
    started = time.perf_counter()
    with tempfile.TemporaryDirectory() as folder:
        texts = [str(Path(folder) / name) for name in ("before.step", "after.step")]
        for source, text in zip((before, after), texts, strict=True):
            unpack(source, text)
        # Films that are in both files are compared; of those left out only the names are of interest.
        gone = frozenset(_film_names(texts[0]) - _film_names(texts[1]))
        tasks = [(texts[0], gone), (texts[1], frozenset())]
        if workers > 1:
            with ProcessPoolExecutor(2, mp_context=multiprocessing.get_context("spawn")) as pool:
                old, new = pool.map(_read, tasks)
        else:
            old, new = map(_read, tasks)

    # One name can stand several times under a parent: they are paired in the file's order.
    unpaired: dict[tuple, list] = {}
    for row in new["instances"]:
        unpaired.setdefault(row[:2], []).append(row)
    left_out, missing, moved, recoloured, pairs, kept, parts = [], [], [], [], {}, 0, 0
    for row in old["instances"]:
        names, product, placement, colors, key, film = row
        said = f"{'/'.join(names) or 'the file'} ({product})"
        partners = unpaired.get((names, product))
        if not partners:
            meant = film and (film[1] or film[0] in inside)
            (left_out if meant else missing).append(said)
            continue
        partner = partners.pop(0)
        if placement != partner[2]:
            moved.append(said)
        if colors != partner[3]:
            recoloured.append(said)
        kept += bool(names)
        parts += len(names) == 1 and not film and not (names[0] == "=>" and product.endswith(_BOARD))
        if (key is None) != (partner[4] is None):
            missing.append(said)
        elif key is not None:
            pairs.setdefault((key, partner[4]), product)
    extra = [f"{'/'.join(row[0]) or 'the file'} ({row[1]})" for rows in unpaired.values() for row in rows]
    nothing = {"shapes": [], "meshes": []}
    models = [
        _differences(product, old["models"].get(a, nothing), new["models"].get(b, nothing))
        for (a, b), product in pairs.items()
    ]
    differing = [found for found in models if found["differences"]]
    unseen = max(0, old["faces"] - old["read"]) + max(0, new["faces"] - new["read"])
    lost = old["faces"] - new["faces"]
    wrong = missing or extra or moved or recoloured or differing or unseen or lost
    return {
        "same": not wrong and any(found["faces"] for found in models),
        "parts": parts,
        "instances": kept,
        "models": len(models),
        "solids": sum(found["solids"] for found in models),
        "faces": sum(found["faces"] for found in models),
        "triangles": sum(found["triangles"] for found in models),
        "distance_mm": max((found["distance"] for found in models), default=0.0),
        "unseen_faces": unseen,
        "lost_faces": lost,
        "left_out": left_out,
        "missing": missing,
        "new": extra,
        "moved": moved,
        "recoloured": recoloured,
        "differing": differing,
        "empty": [found["name"] for found in models if found["empty"]],
        "seconds": round(time.perf_counter() - started, 1),
    }


def _main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m boarddd.step.slimcheck", description=__doc__.split("\n\n")[0])
    parser.add_argument("before")
    parser.add_argument("after")
    parser.add_argument("--inside", default="", help="films taken out of parts on purpose, as slimfile was told")
    parser.add_argument("--workers", type=int, default=2, help="1: read one file after the other, for less memory")
    parser.add_argument("--json", action="store_true", help="the whole result as JSON")
    args = parser.parse_args(argv)
    try:
        inside = tuple(kind for kind in args.inside.split(",") if kind)
        found = compare(args.before, args.after, inside=inside, workers=args.workers)
    except ValueError as error:  # not a STEP file, or one OpenCascade makes nothing of
        print(f"NOT the same: {error}")
        return 1
    if args.json:
        print(json.dumps(found, indent=1))
        return 0 if found["same"] else 1
    print(
        f"{'the same' if found['same'] else 'NOT the same'}: {found['parts']} parts ({found['instances']} instances at "
        f"all levels), {found['models']} models, {found['solids']} solids, {found['faces']} faces, "
        f"{found['triangles']} triangles; largest distance {found['distance_mm']:g} mm; "
        f"{len(found['left_out'])} films left out; {found['seconds']} s"
    )
    if not found["faces"]:
        print("  there is no face in it: nothing was compared")
    if found["lost_faces"]:
        print(f"  the first file has {found['lost_faces']} faces more than the second, films not counted")
    if found["unseen_faces"]:
        print(f"  OpenCascade did not read {found['unseen_faces']} faces of the files: not compared")
    if found["empty"]:
        print(f"  not compared, OpenCascade finds nothing in them: {', '.join(found['empty'][:20])}")
    for what in ("missing", "new", "moved", "recoloured"):
        for name in found[what][:20]:
            print(f"  {what}: {name}")
    for each in found["differing"][:20]:
        print(f"  {each['name']}: {'; '.join(each['differences'])}")
    return 0 if found["same"] else 1


if __name__ == "__main__":
    sys.exit(_main())
