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

from boarddd.step import glb, occ  # noqa: E402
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
    assert not found["same"] and found["moved"] == ["R2"]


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
