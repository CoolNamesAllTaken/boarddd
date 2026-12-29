"""
OpenCascade's word on a slimmed file: every part of KiCad's own export is where and what it was; and the check
sees it when one is not. The mistakes below are made on purpose in the slimmed text.
"""

from __future__ import annotations

import gzip
import json
import re
import shutil
import subprocess

import numpy as np
import pytest
from stepkit import FIXTURES, HERE, REPO, REQUIRED, ROYALBLUE_GZ, ROYALBLUE_POS, TINY_POS, require_occ

require_occ()

from test_step_slim import DRESSED  # noqa: E402

from boarddd.step import glb, occ  # noqa: E402
from boarddd.step import text as stepmeta  # noqa: E402
from boarddd.step.slimcheck import _main, compare  # noqa: E402
from boarddd.step.slimfile import slim_file  # noqa: E402
from boarddd.step.split import split  # noqa: E402

FILMED = FIXTURES / "tiny-films.step.gz"


@pytest.fixture(scope="module")
def slim(tmp_path_factory):
    target = tmp_path_factory.mktemp("slim") / "tiny.step"
    slim_file(FILMED, target)
    return target


@pytest.fixture(scope="module")
def filmed(tmp_path_factory):
    path = tmp_path_factory.mktemp("filmed") / "tiny-films.step"
    path.write_bytes(gzip.decompress(FILMED.read_bytes()))
    return path


def test_every_part_is_the_same_to_opencascade(slim):
    found = compare(FILMED, slim, workers=1)

    assert found["same"], found
    assert (found["parts"], found["models"], found["distance_mm"]) == (11, 8, 0.0)  # seven models and the board
    assert found["faces"] > 400 and found["triangles"] > 5000
    assert len(found["left_out"]) == 7 and not (found["missing"] or found["new"] or found["moved"])


def _tree(path) -> list:
    """Name, model and placement of every instance, read whole by OpenCascade: no text reading of ours."""
    document, rows = occ.read(path), []

    def visit(label, above, at):
        for instance in occ.components(label):
            product, name = occ.referred(instance), above + (occ.label_name(instance),)
            placed = at @ occ.location_matrix(instance)
            rows.append((name, occ.label_name(product), placed.tolist(), sorted(occ.colors(product))))
            visit(product, name, placed)

    for label in occ.free_shapes(document):
        visit(label, (), np.eye(4))
    return rows


def test_the_assembly_is_the_same_read_whole(filmed, slim):
    before, after = _tree(filmed), _tree(slim)
    films = re.compile(r"_(pad|copper|via|silkscreen|soldermask)$")

    assert after == [row for row in before if not films.search(row[1])]
    assert len(after) == len(before) - 7 == 23


def test_the_splitter_and_the_pictures_are_the_same(filmed, slim):
    """What an application makes of the file: each component's numbers and fingerprint, and the board's GLB."""
    one, two = split(filmed, pos=TINY_POS, cache=False, workers=1), split(slim, pos=TINY_POS, cache=False, workers=1)

    assert sorted(one.components) == sorted(two.components) and len(one.components) == 11
    boards = [dict(assembly.board.to_dict(), bodies=None) for assembly in (one, two)]  # `bodies` lists the films
    assert boards[0] == boards[1] and one.seat_z == two.seat_z
    for ref, component in one.components.items():
        numbers = [
            dict(c.to_dict(), model=None) for c in (component, two.components[ref])
        ]  # `model`: the text's identity
        assert numbers[0] == numbers[1], ref
        assert component.glb_bytes() == two.components[ref].glb_bytes(), ref

    before, after = glb.convert(filmed.read_bytes()), glb.convert(slim.read_bytes())
    for lod in before.glbs:
        parts = [
            {k: (a.tolist(), b.tolist()) for k, (a, b) in glb.node_boxes(r.glbs[lod]).items()} for r in (before, after)
        ]
        assert {k: box for k, box in parts[0].items() if k in parts[1]} == parts[1]
        assert len(parts[1]) >= 11


@pytest.mark.skipif(
    not REQUIRED and (not shutil.which("node") or not (REPO / "node_modules" / "occt-import-js").exists()),
    reason="needs node and npm ci (occt-import-js)",
)
def test_the_browser_reads_the_same_board(tmp_path):
    """occt-import-js and src/models on a KiCad demo board, before and after: the same refs, boxes and surfaces."""
    before, after = tmp_path / "before.step", tmp_path / "after.step"
    before.write_bytes(gzip.decompress(ROYALBLUE_GZ.read_bytes()))
    slim_file(before, after)
    said = []
    for path in (before, after):
        command = ["node", str(HERE / "js_step_dump.mjs"), str(path), str(ROYALBLUE_POS)]
        said.append(json.loads(subprocess.run(command, capture_output=True, check=True, cwd=REPO, timeout=600).stdout))
    assert said[0] == said[1] and len(said[1]["refs"]) == 47


def _related(text: str) -> str:
    """
    R4's shape tied to its product by a relationship, as Altium, Creo and others write it: the product's
    shape is a placement alone, and a SHAPE_REPRESENTATION_RELATIONSHIP says that the body is that too.
    """
    entities = stepmeta.entities(text)
    (r4,) = [i for i, (kind, body) in entities.items() if kind == "PRODUCT" and body.startswith("PRODUCT('R_0603")][-1:]
    refs = {i: [int(v) for v in re.findall(r"#(\d+)", body)] for i, (_kind, body) in entities.items()}

    def users(of, kind):
        return [i for i, (k, _body) in entities.items() if k == kind and of in refs[i]]

    (formation,) = users(r4, "PRODUCT_DEFINITION_FORMATION")
    (definition,) = users(formation, "PRODUCT_DEFINITION")
    (shape,) = users(definition, "PRODUCT_DEFINITION_SHAPE")
    (link,) = users(shape, "SHAPE_DEFINITION_REPRESENTATION")
    body = refs[link][1]
    items = refs[body]
    axis = next(i for i in items if entities[i][0] == "AXIS2_PLACEMENT_3D")
    top = max(entities) + 1
    # Everything that named the body names the placement now: the product, and where it is placed.
    text = re.sub(rf"(?<=[,(])#{body}(?=[,)])", f"#{top}", text)
    extra = (
        f"#{top}=SHAPE_REPRESENTATION('',(#{axis}),#{items[-1]});\n"
        f"#{top + 1}=SHAPE_REPRESENTATION_RELATIONSHIP('','',#{top},#{body});\n"
    )
    return text.replace("ENDSEC;\nEND-ISO", extra + "ENDSEC;\nEND-ISO")


def test_a_shape_tied_on_by_a_relationship_is_looked_at_too(slim, tmp_path):
    """Cut out of the text such a model is empty, and 'the same' of nothing proves nothing."""
    before, after = tmp_path / "before.step", tmp_path / "after.step"
    before.write_text(_related(slim.read_text("latin-1")), "latin-1")
    slim_file(before, after)
    found = compare(before, after, workers=1)
    assert found["same"] and found["unseen_faces"] == found["lost_faces"] == 0, found
    assert found["faces"] == compare(slim, slim, workers=1)["faces"]

    points = re.findall(r"CARTESIAN_POINT\('',\(-0\.8,[^)]*\)\)", after.read_text("latin-1"))
    assert points, "a corner of the 1.6 mm resistor"
    after.write_text(after.read_text("latin-1").replace(points[0], points[0].replace("-0.8,", "-0.81,")), "latin-1")
    assert not compare(before, after, workers=1)["same"]


def test_a_shape_that_lost_its_tie_is_seen(slim, tmp_path):
    """Its product is there and empty: nothing to compare, and faces nobody has read."""
    before, after = tmp_path / "before.step", tmp_path / "after.step"
    text = _related(slim.read_text("latin-1"))
    before.write_text(text, "latin-1")
    after.write_text(re.sub(r"#\d+=SHAPE_REPRESENTATION_RELATIONSHIP\([^;]*;\n", "", text), "latin-1")
    found = compare(before, after, workers=1)
    assert not found["same"] and found["unseen_faces"] > 0 and found["differing"]


def test_half_a_file_is_not_the_file(slim, tmp_path):
    """Two boards in one file, and one of them gone."""
    text = slim.read_text("latin-1")
    head, rest = text.split("DATA;\n")
    data, tail = rest.split("ENDSEC;")
    other = re.sub(r"#(\d+)", lambda m: f"#{int(m.group(1)) + 1_000_000}", data)
    both = tmp_path / "both.step"
    both.write_text(head + "DATA;\n" + data + other + "ENDSEC;" + tail, "latin-1")
    found = compare(both, slim, workers=1)
    assert not found["same"] and found["missing"] and found["lost_faces"] == found["faces"]


def test_another_unit_is_seen(slim, tmp_path):
    """A part's millimetres turned into centimetres: every number in the text the same."""

    def swell(text):
        unit = re.findall(r"#\d+=\(LENGTH_UNIT\(\)NAMED_UNIT\(\*\)SI_UNIT\(\.MILLI\.,\.METRE\.\)\);", text)[-1]
        return text.replace(unit, unit.replace(".MILLI.", ".CENTI."))

    found = _changed(slim, tmp_path, swell)
    assert not found["same"] and found["differing"]


def _assembly(path, *parts) -> None:
    """
    An assembly as OpenCascade writes it. Its parts: (product, name of the instance or None, what, x), where
    what is the size of a box, a shape, or a list of parts again.
    """
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Trsf, gp_Vec
    from OCP.STEPCAFControl import STEPCAFControl_Writer
    from OCP.STEPControl import STEPControl_AsIs
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDataStd import TDataStd_Name
    from OCP.TopLoc import TopLoc_Location

    document = occ.new_doc()

    def build(name, parts):
        root = document.shapes.NewShape()
        TDataStd_Name.Set_s(root, TCollection_ExtendedString(name))
        for product, instance_name, what, x in parts:
            if isinstance(what, list):
                label = build(product, what)
            else:
                shape = BRepPrimAPI_MakeBox(*what).Shape() if isinstance(what, tuple) else what
                label = document.shapes.AddShape(shape, False)
                TDataStd_Name.Set_s(label, TCollection_ExtendedString(product))
            place = gp_Trsf()
            place.SetTranslation(gp_Vec(x, 0, 0))
            instance = document.shapes.AddComponent(root, label, TopLoc_Location(place))
            if instance_name:
                TDataStd_Name.Set_s(instance, TCollection_ExtendedString(instance_name))
        return root

    build("enclosure", parts)
    document.shapes.UpdateAssemblies()
    writer = STEPCAFControl_Writer()
    writer.SetNameMode(True)
    writer.Transfer(document.doc, STEPControl_AsIs)
    writer.Write(str(path))


def test_the_films_of_a_module_are_compared_like_the_rest_of_it(tmp_path):
    """
    A module that is itself an exported board keeps its films, so they have to be there and the same. Left out
    of the comparison because of their names, a module could lose its pads and pass.
    """
    board = [("main_PCB", None, (50, 40, 1.6), 0), ("main_pad", None, (3, 3, 0.1), 5)]
    module = [("mod_PCB", None, (9, 8, 0.8), 0), ("mod_pad", None, (1, 1, 0.1), 2)]
    before, after, other = (tmp_path / f"{n}.step" for n in ("before", "after", "other"))
    _assembly(before, *board, ("mod 1", "IC1", module, 10))
    assert slim_file(before, after).dropped == ["main_pad"]
    found = compare(before, after, workers=1)
    assert found["same"] and (found["models"], found["faces"], found["instances"]) == (3, 18, 4), found
    assert len(found["left_out"]) == 1 and "main_pad" in found["left_out"][0]

    _assembly(other, board[0], ("mod 1", "IC1", [module[0], ("mod_pad", None, (1, 1, 0.12), 2)], 10))
    found = compare(before, other, workers=1)
    assert not found["same"] and [d["name"] for d in found["differing"]] == ["mod_pad"]

    slim_file(before, other, inside=("pads",))
    found = compare(before, other, workers=1)
    assert not found["same"] and "mod_pad" in found["missing"][0]
    found = compare(before, other, inside=("pads",), workers=1)
    assert found["same"] and len(found["left_out"]) == 2 and found["faces"] == 12
    assert not compare(before, other, inside=("silkscreen",), workers=1)["same"]


def test_a_module_called_as_the_board_is_no_false_alarm(tmp_path):
    """Both have a `main_pad`: the board's goes, the module's stays, and one is not taken for the other."""
    board = [("main_PCB", None, (50, 40, 1.6), 0), ("main_pad", None, (3, 3, 0.1), 5)]
    module = [("main_PCB", None, (9, 8, 0.8), 0), ("main_pad", None, (1, 1, 0.1), 2)]
    before, after, other = (tmp_path / f"{n}.step" for n in ("before", "after", "other"))
    _assembly(before, *board, ("mod 1", "IC1", module, 10))
    assert slim_file(before, after).dropped == ["main_pad"]
    found = compare(before, after, workers=1)
    assert found["same"] and found["faces"] == 18 and len(found["left_out"]) == 1, found

    _assembly(other, board[0], ("mod 1", "IC1", module[:1], 10))  # the module's gone as well
    found = compare(before, other, workers=1)
    assert not found["same"] and "IC1" in found["missing"][0]


def _wire(*corners):
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeWire
    from OCP.gp import gp_Pnt

    wire = BRepBuilderAPI_MakeWire()
    for start, end in zip(corners, corners[1:], strict=False):
        wire.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(*start), gp_Pnt(*end)).Edge())
    return wire.Wire()


def test_a_part_of_wires_is_compared_by_its_edges(tmp_path):
    before, after, other = (tmp_path / f"{n}.step" for n in ("before", "after", "other"))
    chip = ("chip", "U1", (3, 2, 1), 0)
    _assembly(before, chip, ("antenna", "ANT1", _wire((0, 0, 0), (5, 0, 0), (5, 5, 0)), 9))
    slim_file(before, after)
    found = compare(before, after, workers=1)
    assert found["same"] and found["models"] == 2 and found["empty"] == []

    longer = _wire((0, 0, 0), (6, 0, 0), (6, 5, 0))
    turned = _wire((0, 0, 0), (0, 5, 0), (5, 5, 0))  # as long, in the same box, the other way round
    for wire in (longer, turned):
        _assembly(other, chip, ("antenna", "ANT1", wire, 9))
        found = compare(before, other, workers=1)
        assert not found["same"] and [d["name"] for d in found["differing"]] == ["antenna"]


def test_a_gap_pad_is_no_film(tmp_path):
    """Unnamed parts with a film's name in a file that is no board: they stay, and the check would miss them."""
    before, after, without = (tmp_path / f"{n}.step" for n in ("before", "after", "without"))
    lid, pad = ("lid", None, (50, 30, 2), 0), ("gap_pad", None, (10, 10, 1), 5)
    _assembly(before, lid, pad)
    _assembly(without, lid)
    assert slim_file(before, after).dropped == []
    assert compare(before, after, workers=1)["same"]
    found = compare(before, without, workers=1)
    assert not found["same"] and "gap_pad" in found["missing"][0] and found["left_out"] == []


def test_a_file_without_a_face_proves_nothing(tmp_path):
    empty = tmp_path / "empty.step"
    empty.write_text(DRESSED.replace("ADVANCED_FACE", "SOMETHING_ELSE"))
    assert not compare(empty, empty, workers=1)["same"]


# ─── It sees what is wrong ───────────────────────────────────────────────────


def _changed(slim, tmp_path, change) -> dict:
    text = slim.read_text("latin-1")
    other = change(text)
    assert other != text
    path = tmp_path / "changed.step"
    path.write_text(other, "latin-1")
    return compare(slim, path, workers=1)


def test_a_part_that_moved_a_micron_is_seen(slim, tmp_path):
    def move(text):
        r2 = re.search(r"'R2','',#\d+,#\d+,\$\);", text)
        assert r2
        point = re.search(r"CARTESIAN_POINT\('',\(8\.,-5\.,", text)
        assert point
        return text[: point.start()] + "CARTESIAN_POINT('',(8.001,-5.," + text[point.end() :]

    found = _changed(slim, tmp_path, move)
    assert not found["same"] and [m.split(" ")[0] for m in found["moved"] if "/" not in m.split(" ")[0]] == ["R2"]


def test_a_lost_and_a_new_part_are_seen(slim, tmp_path):
    found = _changed(slim, tmp_path, lambda text: text.replace("'R4'", "'R44'"))

    assert not found["same"]
    assert [m.split(" ")[0] for m in found["missing"] if "/" not in m.split(" ")[0]] == ["R4"]
    assert [m.split(" ")[0] for m in found["new"] if "/" not in m.split(" ")[0]] == ["R44"]


def test_another_colour_is_seen(slim, tmp_path):
    def paint(text):
        colour = re.search(r"COLOUR_RGB\('',[^)]*\)", text)
        return text.replace(colour.group(0), "COLOUR_RGB('',1.,0.,1.)")

    found = _changed(slim, tmp_path, paint)
    assert not found["same"] and "colours" in found["differing"][0]["differences"][0]


def test_another_shape_is_seen(slim, tmp_path):
    """A cylinder a hair thicker: the same faces, another surface."""

    def swell(text):
        return re.sub(r"(CYLINDRICAL_SURFACE\('',#\d+,)1\.5\)", r"\g<1>1.55)", text)

    found = _changed(slim, tmp_path, swell)
    assert not found["same"] and found["differing"] and found["missing"] == found["moved"] == []


def test_the_command_says_so(slim, filmed, capsys):
    assert _main([str(filmed), str(slim), "--workers", "2"]) == 0
    assert capsys.readouterr().out.startswith("the same: 11 parts")
    assert _main([str(slim), str(filmed), "--workers", "2"]) == 1  # the films would be new
    assert "NOT the same" in capsys.readouterr().out
    assert _main([str(HERE / "stepkit.py"), str(slim), "--workers", "1"]) == 1
    assert "NOT the same" in capsys.readouterr().out
