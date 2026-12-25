"""A board plotted with its drawing sheet and no job file: read as the board, and its planes as a share of it."""

from __future__ import annotations

from boarddd import copper as cu
from boarddd.io.gerber_copper import read_gerber_copper_files
from boarddd.io.package import read_files

from conftest import GENERATED, RB_FAB

EDGE = "RoyalBlue54L-Feather-Edge_Cuts.gbr"


def _files() -> dict[str, bytes]:
    files = {p.name: p.read_bytes() for p in RB_FAB.iterdir() if p.suffix in (".gbr", ".drl")}
    files[EDGE] = (GENERATED / "outline" / "sheet" / EDGE).read_bytes()
    return files


def test_the_outline_is_the_board():
    xs = [x for x, _ in read_files(_files()).outline.board]
    assert abs(max(xs) - min(xs) - 58.42) < 0.01


def test_plane_coverage_is_of_the_board():
    doc = read_gerber_copper_files(_files(), name="rb")
    ground = next(p for p in doc.planes if (p.layer, p.net) == ("F.Cu", "GND"))
    assert ground.coverage == 0.4618, "as with the job file"
    assert all(0 <= p.coverage <= 1 for p in doc.planes)


def test_a_board_of_no_area_has_no_coverage():
    zone = cu.Zone(layer="F.Cu", net="GND", kind="pour", area=5.0, fill=[])
    assert [p.coverage for area in (0.0, -40.0, None) for p in cu.planes([zone], area)] == [None, None, None]
