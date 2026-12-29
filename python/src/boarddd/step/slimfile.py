"""
A board STEP file made small, with every part exactly as it was.

    python -m boarddd.step.slimfile board.step board.step.gz

An exported board is big for two reasons, and neither is the shape of its parts (measured on nine
exports of 5 to 62 MB):

* **The board's films.** Pads, silkscreen, solder mask, tracks, zones and vias, each a body of its
  own beside the board's (`<board>_pad` by `<board>_PCB`): a fifth to seven tenths of the file. A viewer that draws the board from its Gerbers or its
  board file needs none of them. The board body itself (`<board>_PCB`: outline, holes, thickness) is
  under one percent, so it stays as it is, and with it the board's plane, outline and offset.
* **The same geometry written again and again.** OpenCascade writes a point, a direction, an axis or
  a plane anew each time it is used; `DIRECTION('',(0.,0.,1.))` stands in one board fifty thousand
  times. An entity that says the same as another one is stored once and referred to from both places,
  which is what the format is made for. Another third, and what is left compresses better.

Nothing else changes. No face, edge, vertex, solid or product is touched or merged; no number is
rounded; names, designators, placements, colours and the header are as written. A file KiCad made
comes out at a fifth to a half, and gzipped (a `target` ending in .gz or .stpz) at a twentieth to an
eighth of what it was. `boarddd.step.slimcheck` proves it for a file, part by part.

What is stored once, precisely: geometry that is a value (points, directions, vectors, placements,
curves, surfaces) and the colour chains, and only where everything that refers to it takes it as a
value: an edge its curve, a face its surface, a styled item its style. A placement an assembly uses,
a curve or point that is an item of a shape, a geometry with a colour of its own and a surface that
has parameter curves are left alone, because readers tell those apart by which entity they are. So is all
geometry of a file that measures in more than one unit: the same text is not the same circle there.

Films inside a part (a module whose model is itself an exported board) belong to the part, and stay.
`inside=("silkscreen", "soldermask")` takes those out too, for files where one module is most of what
is left; it is never done unless asked for, and then named in the report. A file that is one part's
model and not a board gets `films=()`: it may be an exported board too, and its films are the part's.

**Large and hostile files.** The source is mapped, not read, and the index over it is numpy arrays:
a few bytes for each reference. An application gives an upload to `run`, which does the work in a
child process with a limit on memory, time and unpacked size. A file this module does not fully
understand (statements it cannot tell apart, two DATA sections, an entity defined twice) is refused
with `NotSlimmed` rather than half read: keep the original then. After writing, the result is read
again and compared with what it was made from before it is handed over.

Needs numpy (the `[step]` extra); no OpenCascade. `boarddd.step.slim` takes the films out of a text
in memory, keeps every entity's number and needs only the standard library.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import mmap
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from dataclasses import asdict, dataclass, field
from pathlib import Path

from ._extra import require

require(__name__, ("numpy",))

import numpy as np  # noqa: E402

from . import index as stepindex  # noqa: E402
from .slim import BACK_REFERENCING, _without  # noqa: E402

__all__ = ["FILMS", "NotSlimmed", "TooBig", "Report", "slim_file", "unpack", "run"]

#: The board's films, by what KiCad calls the product: `<board>_pad`, `<board>_silkscreen`, ...
FILMS = ("pads", "silkscreen", "soldermask", "copper", "tracks", "zones", "vias")
_FILM = re.compile(r"(.*)_(pad|silkscreen|soldermask|copper|track|zone|via)s?", re.I | re.S)
_FILM_KIND = {"pad": "pads", "track": "tracks", "zone": "zones", "via": "vias"}
#: What the board itself is called beside them: its outline, holes and thickness.
_BOARD = "_PCB"
#: What an instance without a name of its own is called: an OpenCascade label, never a designator. KiCad's
#: films and board body are such, and so is any unnamed instance of another program's.
_LABEL = re.compile(r"^=>\[?\d")

#: Geometry that is only a value: two that say the same are the same.
GEOMETRY = (
    "CARTESIAN_POINT DIRECTION VECTOR LINE CIRCLE ELLIPSE HYPERBOLA PARABOLA AXIS1_PLACEMENT AXIS2_PLACEMENT_2D "
    "AXIS2_PLACEMENT_3D PLANE CYLINDRICAL_SURFACE CONICAL_SURFACE SPHERICAL_SURFACE TOROIDAL_SURFACE "
    "DEGENERATE_TOROIDAL_SURFACE SURFACE_OF_LINEAR_EXTRUSION SURFACE_OF_REVOLUTION OFFSET_SURFACE "
    "B_SPLINE_CURVE_WITH_KNOTS B_SPLINE_SURFACE_WITH_KNOTS BEZIER_CURVE BEZIER_SURFACE "
    "(BOUNDED_CURVE (BOUNDED_SURFACE"
).split()
#: What takes geometry as a value. Anything else that refers to one keeps it as an entity of its own.
GEOMETRY_USERS = GEOMETRY + "VERTEX_POINT EDGE_CURVE ADVANCED_FACE FACE_SURFACE SURFACE_CURVE SEAM_CURVE".split()
#: The chain from a styled item to its colour.
STYLE = (
    "COLOUR_RGB DRAUGHTING_PRE_DEFINED_COLOUR DRAUGHTING_PRE_DEFINED_CURVE_FONT FILL_AREA_STYLE_COLOUR "
    "FILL_AREA_STYLE SURFACE_STYLE_FILL_AREA SURFACE_SIDE_STYLE SURFACE_STYLE_USAGE SURFACE_STYLE_TRANSPARENT "
    "SURFACE_STYLE_RENDERING SURFACE_STYLE_RENDERING_WITH_PROPERTIES PRESENTATION_STYLE_ASSIGNMENT CURVE_STYLE"
).split()
STYLED = ["STYLED_ITEM", "OVER_RIDING_STYLED_ITEM"]

#: Geometry built on geometry: a surface of revolution on a trimmed curve is five deep. What lies
#: deeper than this (or in a circle) is left as it is.
MAX_DEPTH = 32
#: Limits of `run`: the child's address space, its time, and what a compressed file may unpack to.
MEMORY_MB, SECONDS, UNPACKED_MB = 2048, 300, 400


class NotSlimmed(ValueError):
    """The file was left alone; the message says why. Keep the original."""


class TooBig(NotSlimmed):
    """The file unpacks to more than it may, or slimming it took more than it may."""


@dataclass
class Report:
    """What was done to a file. Bytes are of STEP text unless they say otherwise."""

    source_bytes: int = 0  #: the file as it came, compressed or not
    before: int = 0  #: its STEP text
    after: int = 0  #: the STEP text written
    target_bytes: int = 0  #: the file written, compressed or not
    entities_before: int = 0
    entities: int = 0
    #: Entities that said the same as another one, and are stored once now.
    repeats: int = 0
    #: The file measures in more than one unit: its geometry is as it was, not stored once.
    mixed_units: bool = False
    #: What was taken out: kind of film -> bytes, the board's own and those inside parts.
    films: dict[str, int] = field(default_factory=dict)
    films_inside: dict[str, int] = field(default_factory=dict)
    #: The products taken out, by name.
    dropped: list[str] = field(default_factory=list)
    #: Instances on the board that are not the board's own bodies: all of them kept.
    parts: int = 0
    #: How many different models they are.
    models: int = 0
    #: The biggest models: {"name", "uses", "bytes"}, bytes as they were in the source.
    heaviest: list[dict] = field(default_factory=list)
    seconds: float = 0.0

    def to_dict(self) -> dict:
        return asdict(self)


# ─── Opening ─────────────────────────────────────────────────────────────────


def _copy_capped(source, target, limit: int | None) -> int:
    total = 0
    while chunk := source.read(1 << 20):
        total += len(chunk)
        if limit is not None and total > limit:
            raise TooBig(f"the file unpacks to more than {limit / 1e6:.0f} MB")
        target.write(chunk)
    return total


def unpack(source: str | os.PathLike, target: str | os.PathLike, limit: int | None = None) -> int:
    """
    Write `source`'s STEP text to `target` and return its size: a .step as it is, a gzipped one
    (.step.gz, KiCad's .stpz) or a zip with one STEP file in it (.stpz of other programs)
    unpacked. Told apart by content. Stops with `TooBig` at `limit` bytes, before they are written.
    """
    with open(source, "rb") as handle, open(target, "wb") as out:
        head = handle.read(4)
        handle.seek(0)
        try:
            if head[:2] == b"\x1f\x8b":
                with gzip.GzipFile(fileobj=handle) as packed:
                    return _copy_capped(packed, out, limit)
            if head == b"PK\x03\x04":
                with zipfile.ZipFile(handle) as archive:
                    models = [m for m in archive.infolist() if m.filename.lower().endswith((".step", ".stp", ".p21"))]
                    if len(models) != 1:
                        raise NotSlimmed(f"the archive holds {len(models)} STEP files, not one")
                    with archive.open(models[0]) as packed:
                        return _copy_capped(packed, out, limit)
        except (OSError, EOFError, zipfile.BadZipFile, NotImplementedError, RuntimeError) as error:
            raise NotSlimmed(f"the compressed file cannot be read: {error}") from error
        except Exception as error:
            if type(error).__module__ == "zlib":
                raise NotSlimmed(f"the compressed file cannot be read: {error}") from error
            raise
        return _copy_capped(handle, out, limit)


def _packed(path: str | os.PathLike) -> bool:
    with open(path, "rb") as handle:
        head = handle.read(4)
    return head[:2] == b"\x1f\x8b" or head == b"PK\x03\x04"


_STRING_OR_COMMENT = re.compile(rb"'[^']*'|/\*.*?\*/", re.S)
_HEADER = re.compile(rb"\s*ISO-10303-21\s*;\s*HEADER\s*;.*ENDSEC\s*;\s*DATA;\Z", re.S)
_ANY_STRING = re.compile(rb"'[^']*'")
_TRAILER = re.compile(rb"ENDSEC;\s*END-ISO-10303-21\s*;\s*\Z")


def _mapped(path: str | os.PathLike):
    with open(path, "rb") as handle:
        if os.fstat(handle.fileno()).st_size == 0:
            raise NotSlimmed("the file is empty")
        data = mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ)
    if data.find(b"/*") >= 0:
        # Comments may hold anything, '#12 = ' and ';' too. Without them the statements stand alone.
        return _STRING_OR_COMMENT.sub(lambda m: m.group(0) if m.group(0)[:1] == b"'" else b" ", data)
    return data


def _statements(data, begin: int, end: int) -> int:
    """How many ';' there are outside strings in data[begin:end]; -1 when a string never ends."""
    raw = np.frombuffer(data, dtype=np.uint8)
    ended, quotes = 0, 0
    for low in range(begin, end, stepindex.SCAN_BYTES):
        part = raw[low : min(low + stepindex.SCAN_BYTES, end)]
        marks = np.flatnonzero(part == ord("'"))
        at = np.flatnonzero(part == ord(";"))
        ended += int(((np.searchsorted(marks, at) + quotes) % 2 == 0).sum())
        quotes += len(marks)
    return -1 if quotes % 2 else ended


def _index(path: str | os.PathLike) -> stepindex.Index:
    """The file's index, once it is sure that the index is the whole of the file."""
    data = _mapped(path)
    begin, end = data.find(b"DATA;"), data.rfind(b"ENDSEC;")
    head = _ANY_STRING.sub(b"", data[: begin + 5]) if begin >= 0 else b""
    # An ANCHOR or REFERENCE section (edition 3) names entities by number: not for renumbering.
    if end < begin or not _HEADER.match(head) or head.count(b"ENDSEC") != 1:
        raise NotSlimmed("not a STEP file with one HEADER and one DATA section")
    if not _TRAILER.match(data[end : end + 200]) or len(data) > end + 200:
        raise NotSlimmed("the STEP file does not end where its DATA section does")
    index = stepindex.Index(data)
    if not len(index):
        raise NotSlimmed("the STEP file has no entities")
    if data[begin + 5 : int(index.starts[0])].strip():
        raise NotSlimmed("the DATA section starts with something that is not an entity")
    ordered = index.ids if index.order is None else index.ids[index.order]
    if np.any(ordered[1:] == ordered[:-1]):
        raise NotSlimmed("the STEP file defines an entity twice")
    # The index looks a few blanks far for where an entity starts. One it has missed would be lost with whatever
    # hangs on it, so each ';' has to end an entity it knows.
    if _statements(data, begin + 5, end) != len(index):
        raise NotSlimmed("the STEP file has text that does not read as one entity after the other")
    return index


# ─── What each entity is ─────────────────────────────────────────────────────

_PRIME = 1099511628211


def _code(name: str) -> int:
    code = 0
    for char in name.encode():
        code = (code * _PRIME + char) % 2**64
    return code


def _kinds(index: stepindex.Index) -> np.ndarray:
    """
    Each entity's type as a number (`_code` of its name; of '(' and the first name for a complex
    one), made for all at once. A type longer than 64 characters or a clash of two unknown types
    only means that an entity is not recognised.
    """
    raw = np.frombuffer(index.data, dtype=np.uint8)
    last = len(raw) - 1
    at = index.bodies.astype(np.int64)
    several = raw[np.minimum(at, last)] == ord("(")
    codes = np.where(several, np.uint64(ord("(")), np.uint64(0))
    at = at + several
    for _ in range(32):
        value = raw[np.minimum(at, last)]
        moving = several & ((value == 32) | (value == 10) | (value == 13) | (value == 9))
        if not moving.any():
            break
        at = at + moving
    active = np.arange(len(at))
    for step in range(64):
        value = raw[np.minimum(at[active] + step, last)]
        named = ((value >= 65) & (value <= 90)) | ((value >= 48) & (value <= 57)) | (value == 95)
        active, value = active[named], value[named]
        if not active.size:
            break
        codes[active] = codes[active] * np.uint64(_PRIME) + value.astype(np.uint64)
    return codes


def _is(codes: np.ndarray, names) -> np.ndarray:
    return np.isin(codes, np.array([_code(name) for name in names], dtype=np.uint64))


# ─── An entity's text ────────────────────────────────────────────────────────

_BLANKS = b" \t\r\n"
_REFERENCE = re.compile(rb"#\d+")
_STRING = re.compile(rb"('(?:[^']|'')*')")


def _pieces(chunk: bytes) -> list[bytes]:
    """
    A statement's text between its references, blanks taken out (not inside strings): one piece
    more than it has references. The chunk runs to the next statement, so it must be exactly one.
    """
    if b"'" not in chunk or b"'" not in chunk.replace(b"''", b""):
        tight = chunk.translate(None, _BLANKS)
        ends = tight.count(b";")
        pieces = _REFERENCE.split(tight)
    else:
        pieces, ends = [b""], 0
        for number, part in enumerate(_STRING.split(chunk)):
            if number % 2:
                pieces[-1] += part
                continue
            ends += part.count(b";") if b"'" not in part else 2  # a string that never ends
            first, *rest = _REFERENCE.split(part.translate(None, _BLANKS))
            pieces[-1] += first
            pieces += rest
    if ends != 1 or not pieces[-1].endswith(b";"):
        raise NotSlimmed("the STEP file has text that does not read as one entity after the other")
    return pieces


# ─── Taking the films out ────────────────────────────────────────────────────


def films_among(siblings: list[tuple[str, str]]) -> list[str | None]:
    """
    For the instances under one parent, as (instance name, product name): which kind of film each is, or None.

    A film is an unnamed instance of `<board>_pad`, `<board>_silkscreen` and so on beside an unnamed instance of
    `<board>_PCB`, the same board's body. By its name alone a `gap_pad` or a `front_silkscreen` in some other
    assembly would be one too.
    """
    boards = {product[: -len(_BOARD)] for name, product in siblings if product.endswith(_BOARD) and _LABEL.match(name)}
    found: list[str | None] = []
    for name, product in siblings:
        match = _FILM.fullmatch(product) if boards and _LABEL.match(name) else None
        kind = match.group(2).lower() if match and match.group(1) in boards else None
        found.append(_FILM_KIND.get(kind, kind) if kind else None)
    return found


def films_in(found: stepindex.Structure) -> dict[int, str]:
    """The occurrences (ids) of a file that are films, with their kind: the board's own and those inside parts."""
    films = {}
    for siblings in found.children.values():
        kinds = films_among([(o.name, found.names.get(o.child, "")) for o in siblings])
        for occurrence, kind in zip(siblings, kinds, strict=True):
            if kind and not found.children.get(occurrence.child):
                films[occurrence.id] = kind
    return films


def _owners(index: stepindex.Index) -> np.ndarray:
    """The entity each reference of `index.targets` stands in."""
    return np.repeat(np.arange(len(index), dtype=np.int32), np.diff(index.offsets))


def _placing(found: stepindex.Structure, occurrence: stepindex.Occurrence) -> list[int]:
    """The entities (ids) that only place this occurrence."""
    index = found.index
    chain = [occurrence.id]
    for shape in found.shapes_of.get(occurrence.id, []):
        chain.append(shape)
        for placed in found.contextual.get(shape, []):
            relationship = index.refs(placed)[0]
            chain += [placed, relationship]
            chain += [i for i in index.refs(relationship) if index.kind(i) == "ITEM_DEFINED_TRANSFORMATION"]
    return chain


def _defining(found: stepindex.Structure, product: int, links: dict[int, list[int]]) -> list[int]:
    """The entities (ids) that are this product and tie its shape to it."""
    chain = [product]
    for shape in found.shapes_of.get(product, []):
        chain.append(shape)
        for representation in found.representations.get(shape, []):
            chain.append(representation)
            for body in found.index.refs(representation)[1:]:
                for link in links.get(body, []):
                    chain += [link, *found.index.refs(link)]
    return chain


def _take_out(found: stepindex.Structure, codes: np.ndarray, gone: list[stepindex.Occurrence]):
    """
    (alive: which entities stay, rewritten: the text of those that lost an entry of a list).

    The method is `boarddd.step.slim`'s, on arrays: what only the films reach goes; what refers into it
    from outside loses the entry, or goes with it; what that leaves without a user goes last.
    """
    index = found.index
    size = len(index)
    alive = np.ones(size, dtype=bool)
    rewritten: dict[int, bytes] = {}
    owner = _owners(index)
    used = np.zeros(size, dtype=bool)
    used[index.targets] = True
    value = _is(codes, GEOMETRY + STYLE)
    if gone:
        leaving = {id(occurrence) for occurrence in gone}
        staying = {o.child for o in found.occurrences if id(o) not in leaving}
        links: dict[int, list[int]] = {}
        for link in index.of_type("SHAPE_REPRESENTATION_RELATIONSHIP"):
            for body in index.refs(link):
                links.setdefault(body, []).append(link)
        seeds: list[int] = []
        for occurrence in gone:
            seeds += _placing(found, occurrence)
            if occurrence.child not in staying:
                seeds += _defining(found, occurrence.child, links)
        doomed = np.zeros(size, dtype=bool)
        index.walk_more([index.position(i) for i in seeds], doomed)
        kept = np.zeros(size, dtype=bool)
        index.walk_more(np.flatnonzero(~doomed & ~_is(codes, BACK_REFERENCING)), kept)
        removed = doomed & ~kept

        # What points into it from outside: a styled item goes with what it colours, a list loses the entry.
        styled = _is(codes, STYLED)
        lists: dict[int, str] = {}
        while True:
            broken = np.zeros(size, dtype=bool)
            broken[owner[removed[index.targets]]] = True
            broken &= ~removed
            before = int(removed.sum())
            removed |= broken & styled
            for position in np.flatnonzero(broken & ~styled).tolist():
                kind, text = index.entity(int(index.ids[position]))
                text = lists.get(position, text)
                cut = {int(index.ids[t]) for t in _targets(index, position) if removed[t]}
                repaired = _without(kind, text, cut)
                if repaired is None:
                    removed[position] = True
                else:
                    lists[position] = repaired
            if int(removed.sum()) == before:
                break
        alive = ~removed
        rewritten = {p: text.encode("latin-1") + b";" for p, text in lists.items() if alive[p]}

    # Whatever hangs on something nothing refers to stays; a value nothing refers to says nothing.
    reached = ~alive
    index.walk_more(np.flatnonzero(alive & ~used & ~value), reached)
    alive &= reached
    return alive, {position: text for position, text in rewritten.items() if alive[position]}


def _targets(index: stepindex.Index, position: int) -> np.ndarray:
    return index.targets[index.offsets[position] : index.offsets[position + 1]]


# ─── The same thing once ─────────────────────────────────────────────────────


def _units_differ(index: stepindex.Index) -> bool:
    """
    Whether the file's shapes are measured in different units of length or angle: 'a circle of radius 1' then says
    one thing in one context and another in the next, and the same text is not the same circle.
    """

    def meaning(identifier: int, above: tuple = ()) -> str:
        if identifier in above or len(above) > 8:
            return "?"
        pieces = _pieces(index.entity(identifier)[1].encode("latin-1") + b";")
        inner = [meaning(i, above + (identifier,)) for i in index.refs(identifier)]
        return "#".join(piece.decode("latin-1") for piece in pieces) + "(" + "|".join(inner) + ")"

    name = "GLOBAL_UNIT_ASSIGNED_CONTEXT"
    said: dict[str, set[str]] = {"LENGTH_UNIT": set(), "PLANE_ANGLE_UNIT": set()}
    known: set[int] = set()
    for context in index.of_type(name) + index.complex_containing(name):
        for unit in index.refs(context):
            if unit in known:
                continue
            known.add(unit)
            text = index.entity(unit)[1]
            for kind, meanings in said.items():
                if re.search(rf"\b{kind}\b", text):
                    meanings.add(meaning(unit))
    return any(len(meanings) > 1 for meanings in said.values())


def _stored_once(
    index: stepindex.Index, codes: np.ndarray, alive: np.ndarray, rewritten: dict, *, one_unit: bool = True
) -> np.ndarray:
    """
    For each entity the one that stands for it: itself, or the first that says the same.

    From the leaves up: points and directions are compared by their text, what is built on them by
    its text and by which entities stand for those it refers to. Compared by a 128-bit digest. Without
    `one_unit` only the colour chains: see `_units_differ`.
    """
    size = len(index)
    stands = np.arange(size, dtype=np.int32)
    geometry, style = _is(codes, GEOMETRY), _is(codes, STYLE)
    owner, target = _owners(index), index.targets
    living = alive[owner]
    owner, target = owner[living], target[living]
    other_use = geometry[target] & ~_is(codes, GEOMETRY_USERS)[owner]
    other_use |= style[target] & ~_is(codes, STYLE + STYLED)[owner]
    waiting = alive & (geometry | style) if one_unit else alive & style
    waiting[target[other_use]] = False
    waiting[list(rewritten)] = False
    inner = waiting[owner] & waiting[target]
    owner, target = owner[inner], target[inner]
    data, bodies, ends, offsets = index.data, index.bodies, index.next_starts, index.offsets
    for _ in range(MAX_DEPTH):
        blocked = np.zeros(size, dtype=bool)
        blocked[owner] = True
        ready = np.flatnonzero(waiting & ~blocked)
        if not ready.size:
            break
        digests = bytearray()
        rows = zip(
            bodies[ready].tolist(), ends[ready].tolist(), offsets[ready].tolist(), offsets[ready + 1].tolist(),
            strict=True,
        )  # fmt: skip
        now = stands[index.targets]
        for number, (start, end, low, high) in enumerate(rows):
            pieces = _pieces(data[start:end])
            if len(pieces) == 1:
                digest = hashlib.blake2b(pieces[0], digest_size=16)
            elif len(pieces) == high - low + 1:
                digest = hashlib.blake2b(b"#".join(pieces), digest_size=16)
                digest.update(now[low:high].tobytes())
            else:  # refers to something the file does not have: like nothing else
                digest = hashlib.blake2b(b"%d" % ready[number], digest_size=16, person=b"alone")
            digests += digest.digest()
        keys = np.frombuffer(bytes(digests), dtype=np.uint64).reshape(-1, 2)
        order = np.lexsort((keys[:, 1], keys[:, 0]))  # stable: the first in the file leads its group
        ordered = keys[order]
        leads = np.ones(len(order), dtype=bool)
        leads[1:] = np.any(ordered[1:] != ordered[:-1], axis=1)
        stands[ready[order]] = ready[order[leads]][np.cumsum(leads) - 1]
        waiting[ready] = False
        still = waiting[target]
        owner, target = owner[still], target[still]
    return stands


# ─── Writing ─────────────────────────────────────────────────────────────────


def _write(index: stepindex.Index, order: np.ndarray, names: np.ndarray, rewritten: dict, out) -> None:
    """
    The entities at `order`, numbered from 1, each reference as `names` (the new number of what
    stands for each entity) says. References to nothing stay references to nothing.
    """
    data, bodies, ends = index.data, index.bodies, index.next_starts
    nowhere = len(order)
    out.write(index.header + b"DATA;\n")
    for low in range(0, len(order), 20_000):
        batch = order[low : low + 20_000]
        rows = zip(
            batch.tolist(), bodies[batch].tolist(), ends[batch].tolist(),
            index.offsets[batch].tolist(), index.offsets[batch + 1].tolist(), strict=True,
        )  # fmt: skip
        first, last = int(index.offsets[batch[0]]), int(index.offsets[batch[-1] + 1])
        named = names[index.targets[first:last]].tolist()
        lines = []
        for number, (position, start, end, begin, finish) in enumerate(rows, low + 1):
            text = rewritten.get(position)
            pieces = _pieces(data[start:end] if text is None else text)
            if text is None and len(pieces) == finish - begin + 1:
                refs = named[begin - first : finish - first]
            else:
                refs = []
                for found in _references(text if text is not None else data[start:end]):
                    at = index.position(found) if found < 10**18 else None
                    if at is None:
                        nowhere += 1
                    refs.append(nowhere if at is None else int(names[at]))
            line = [b"#%d=%s" % (number, pieces[0])]
            line += [b"#%d%s" % pair for pair in zip(refs, pieces[1:], strict=True)]
            lines.append(b"".join(line))
        out.write(b"\n".join(lines) + b"\n")
    out.write(b"ENDSEC;\nEND-ISO-10303-21;\n")


def _references(chunk: bytes) -> list[int]:
    outside = b"".join(part for number, part in enumerate(_STRING.split(chunk)) if not number % 2)
    return [int(value[1:19]) if len(value) < 20 else 10**18 for value in _REFERENCE.findall(outside)]


def _tree(found: stepindex.Structure, occurrences) -> list:
    names = found.names
    return [(o.name, names.get(o.parent, ""), names.get(o.child, ""), o.placement.tolist()) for o in occurrences]


def _check(path, found, kept, codes, order, names, rewritten) -> None:
    """Read the written file again: the same entities, tied together the same way, the same tree."""
    index = found.index
    written = _index(path)
    if len(written) != len(order) or not np.array_equal(_kinds(written), codes[order]):
        raise NotSlimmed("check failed: the entities written are not the ones meant")
    same_text = np.ones(len(index), dtype=bool)
    same_text[list(rewritten)] = False
    stays = np.zeros(len(index), dtype=bool)
    stays[order] = True
    owner = _owners(index)
    meant = names[index.targets[(stays & same_text)[owner]]] - 1
    got = written.targets[same_text[order][_owners(written)]]
    if not np.array_equal(meant, got):
        raise NotSlimmed("check failed: the entities written refer to others than meant")
    tree = stepindex.structure(written, styles=False)
    if _tree(tree, tree.occurrences) != _tree(found, kept):
        raise NotSlimmed("check failed: the parts written are not where they were")


# ─── The whole of it ─────────────────────────────────────────────────────────


def _parts(found: stepindex.Structure, root: int | None, films: dict[int, str]) -> list[stepindex.Occurrence]:
    """The instances on the board that are parts, not bodies of the board itself."""

    def body(occurrence):
        return _LABEL.match(occurrence.name) and found.names.get(occurrence.child, "").endswith(_BOARD)

    return [o for o in found.children.get(root, []) if o.id not in films and not body(o)]


#: Names in a report are for people; a file can hold one of any length, and any number of them.
_NAME, _NAMES = 120, 50


def _short(name: str) -> str:
    return name if len(name) <= _NAME else name[: _NAME - 1] + "\u2026"


def _weights(found: stepindex.Structure, products: list[int], alive: np.ndarray) -> dict[int, int]:
    """Bytes of text each product accounts for, what two share counted for the first."""
    index = found.index
    sizes = index.next_starts - index.starts
    seen = ~alive
    weights = {}
    for product in products:
        starts = [index.position(i) for i in stepindex._starts(found, product)]
        weights[product] = int(sizes[index.walk_more([p for p in starts if p is not None], seen)].sum())
    return weights


def slim_file(
    source: str | os.PathLike,
    target: str | os.PathLike,
    *,
    films: tuple[str, ...] = FILMS,
    inside: tuple[str, ...] = (),
    max_unpacked: int | None = None,
    level: int = 6,
) -> Report:
    """
    Write `source` (a STEP file, or one in a gzip or zip) small to `target`: gzipped when its name
    ends in .gz or .stpz, plain STEP text otherwise.

    `films`: which of the board's own films go (`FILMS`; () for none). `inside`: which go from inside
    parts, normally none. Raises `NotSlimmed` when the file is better left alone, and writes nothing then.
    """
    unknown = (set(films) | set(inside)) - set(FILMS)
    if unknown:
        raise ValueError(f"not a film: {', '.join(sorted(unknown))} (they are {', '.join(FILMS)})")
    started = time.perf_counter()
    source, target = Path(source), Path(target)
    report = Report(source_bytes=source.stat().st_size)
    with tempfile.TemporaryDirectory(prefix=".slim-", dir=target.resolve().parent) as folder:
        text = source
        if _packed(source):
            text = Path(folder) / "source.step"
            unpack(source, text, max_unpacked)
        elif max_unpacked is not None and report.source_bytes > max_unpacked:
            raise TooBig(f"the file is larger than {max_unpacked / 1e6:.0f} MB")
        report.before = text.stat().st_size
        index = _index(text)
        codes = _kinds(index)
        found = stepindex.structure(index, styles=False)
        root = stepindex.board_root(found)
        gone, board, films_here = [], [], films_in(found)
        for occurrence in found.occurrences:
            kind = films_here.get(occurrence.id)
            if kind is None:
                continue
            own = occurrence.parent == root
            if kind in (films if own else inside):
                gone.append(occurrence)
                board.append((kind, own))

        weights = _weights(found, list(dict.fromkeys(o.child for o in gone)), np.ones(len(index), dtype=bool))
        for occurrence, (kind, own) in zip(gone, board, strict=True):
            into = report.films if own else report.films_inside
            into[kind] = into.get(kind, 0) + weights.pop(occurrence.child, 0)
        report.dropped = list(dict.fromkeys(_short(found.names.get(o.child, "")) for o in gone))[:_NAMES]

        alive, rewritten = _take_out(found, codes, gone)
        leaving = {id(occurrence) for occurrence in gone}
        kept = [o for o in found.occurrences if id(o) not in leaving]
        needed = {o.id for o in kept} | {i for o in kept for i in (o.parent, o.child)}
        if not all(alive[index.position(i)] for i in needed if index.position(i) is not None):
            raise NotSlimmed("taking the board's films out would have taken a part with them")

        parts = _parts(found, root, films_here)
        uses: dict[int, int] = {}
        for occurrence in parts:
            uses[occurrence.child] = uses.get(occurrence.child, 0) + 1
        report.parts, report.models = len(parts), len(uses)
        weights = _weights(found, list(uses), alive)
        report.heaviest = [
            {"name": _short(found.names.get(product, "")), "uses": uses[product], "bytes": weight}
            for product, weight in sorted(weights.items(), key=lambda item: -item[1])[:8]
        ]

        report.mixed_units = _units_differ(index)
        stands = _stored_once(index, codes, alive, rewritten, one_unit=not report.mixed_units)
        order = np.flatnonzero(alive & (stands == np.arange(len(index))))
        names = np.zeros(len(index), dtype=np.int32)
        names[order] = np.arange(1, len(order) + 1)
        names = names[stands]
        report.entities_before, report.entities = len(index), len(order)
        report.repeats = int(alive.sum()) - len(order)

        plain = Path(folder) / "slim.step"
        with open(plain, "wb", buffering=1 << 20) as out:
            _write(index, order, names, rewritten, out)
        report.after = plain.stat().st_size
        _check(plain, found, kept, codes, order, names, rewritten)
        done = plain
        if target.name.lower().endswith((".gz", ".stpz")):
            done = Path(folder) / "slim.gz"
            with open(plain, "rb") as handle, open(done, "wb") as raw:
                with gzip.GzipFile(filename="", fileobj=raw, mode="wb", compresslevel=level, mtime=0) as packed:
                    shutil.copyfileobj(handle, packed, 1 << 20)
        report.target_bytes = done.stat().st_size
        os.replace(done, target)
    report.seconds = round(time.perf_counter() - started, 2)
    return report


# ─── In a process of its own ─────────────────────────────────────────────────


def run(
    source: str | os.PathLike,
    target: str | os.PathLike,
    *,
    films: tuple[str, ...] = FILMS,
    inside: tuple[str, ...] = (),
    memory_mb: int = MEMORY_MB,
    seconds: float = SECONDS,
    unpacked_mb: int = UNPACKED_MB,
) -> Report:
    """
    `slim_file` in a child process that may use `memory_mb` of address space and `seconds` of time,
    on a file of at most `unpacked_mb` of STEP text: for files from outside. Raises `NotSlimmed` (or
    `TooBig`) when it did not work out, whatever the reason; `target` is written only when it did.
    """
    target = Path(target)
    # The child works in a folder of ours: stopped at a limit it cannot tidy up after itself.
    try:
        folder = tempfile.TemporaryDirectory(prefix=".slim-", dir=target.resolve().parent)
    except OSError as error:
        raise NotSlimmed(f"cannot write beside the target: {error.strerror or error}") from error
    with folder:
        made = Path(folder.name) / target.name
        command = [sys.executable, "-m", __name__, str(source), str(made), "--memory-mb", str(int(memory_mb))]
        command += ["--unpacked-mb", str(int(unpacked_mb)), "--seconds", str(int(seconds) + 1)]
        command += ["--films", ",".join(films), "--inside", ",".join(inside)]
        report = _child(command, seconds)
        os.replace(made, target)
    return report


def _child(command: list[str], seconds: float) -> Report:
    environment = dict(os.environ, OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", MKL_NUM_THREADS="1")
    try:
        done = subprocess.run(command, capture_output=True, timeout=seconds, env=environment, stdin=subprocess.DEVNULL)
    except subprocess.TimeoutExpired as error:
        raise TooBig(f"slimming took longer than {seconds:.0f} s") from error
    try:
        said = json.loads(done.stdout)
    except ValueError:
        said = {}
    if done.returncode == 0 and said:
        return Report(**said)
    if "refused" in said:
        raise (TooBig if said.get("too_big") else NotSlimmed)(said["refused"])
    if done.returncode < 0:
        raise TooBig(f"slimming was stopped (signal {-done.returncode})")
    raise NotSlimmed(f"slimming failed (exit {done.returncode})")


def _main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m boarddd.step.slimfile", description=__doc__.split("\n\n")[0])
    parser.add_argument("source", help="a board STEP file (.step, .stp, .step.gz, .stpz)")
    parser.add_argument("target", help="where to write it (.gz or .stpz: gzipped)")
    parser.add_argument("--films", default=",".join(FILMS), help="the board's films to take out; '' for a part's model")
    parser.add_argument("--inside", default="", help="films to take out of parts too, e.g. silkscreen,soldermask")
    parser.add_argument("--unpacked-mb", type=int, help="refuse a file with more STEP text than this")
    parser.add_argument("--memory-mb", type=int, help="limit this process's address space")
    parser.add_argument("--seconds", type=int, help="limit this process's CPU time")
    args = parser.parse_args(argv)
    if args.memory_mb or args.seconds:
        import resource

        if args.memory_mb:
            resource.setrlimit(resource.RLIMIT_AS, (args.memory_mb << 20, args.memory_mb << 20))
        if args.seconds:
            resource.setrlimit(resource.RLIMIT_CPU, (args.seconds, args.seconds + 1))
    try:
        report = slim_file(
            args.source,
            args.target,
            films=tuple(kind for kind in args.films.split(",") if kind),
            inside=tuple(kind for kind in args.inside.split(",") if kind),
            max_unpacked=args.unpacked_mb * 1_000_000 if args.unpacked_mb else None,
        )
    except ValueError as error:
        if not isinstance(error, NotSlimmed):
            parser.error(str(error))
        print(json.dumps({"refused": str(error), "too_big": isinstance(error, TooBig)}))
        return 3
    except MemoryError:
        print(json.dumps({"refused": "slimming needed more memory than it may use", "too_big": True}))
        return 3
    print(json.dumps(report.to_dict()))
    return 0


if __name__ == "__main__":
    raise SystemExit(_main())
