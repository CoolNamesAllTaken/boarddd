"""
A STEP file made small: the board's films gone, what is said twice stored once, every part as it was.

Two kinds of test. On the miniature export of test_step_slim.py and small texts, the graph surgery: what may
be stored once and what may not, what is refused. On `tiny-films.step.gz` (KiCad's own export of the
synthetic board, with pads, tracks, zone, vias, silkscreen and mask) the whole of it; that every surface is
where it was is test_step_slimcheck.py's, which has OpenCascade read both files.
"""

from __future__ import annotations

import gzip
import hashlib
import io
import re
import sys
import zipfile
from collections import Counter

import pytest

pytest.importorskip("numpy")

from stepkit import FIXTURES, TINY  # noqa: E402
from test_step_slim import _HEAD, _TAIL, DRESSED, SHARED, _product  # noqa: E402

from boarddd.step import index as stepindex  # noqa: E402
from boarddd.step import slim as stepslim  # noqa: E402
from boarddd.step import text as stepmeta  # noqa: E402
from boarddd.step.slimfile import FILMS, NotSlimmed, TooBig, run, slim_file, unpack  # noqa: E402

FILMED = FIXTURES / "tiny-films.step.gz"


def slimmed(text: str | bytes, tmp_path, **options):
    """(the slimmed text, the report)."""
    source, target = tmp_path / "in.step", tmp_path / "out.step"
    source.write_bytes(text.encode("latin-1") if isinstance(text, str) else text)
    report = slim_file(source, target, **options)
    assert sorted(p.name for p in tmp_path.iterdir()) == ["in.step", "out.step"], "nothing left behind"
    return target.read_bytes().decode("latin-1"), report


def meanings(text: str, among=None) -> Counter:
    """
    Every entity of a file written out in full, its references replaced by what they refer to, and
    counted: two files say the same when these agree, however they number and share their entities.
    Written apart from the module on purpose. Values (points, styles, ...) are counted once each.
    """
    found = stepmeta.entities(text)
    cache: dict[int, str] = {}

    def meaning(identifier: int) -> str:
        pending = [identifier]
        while pending:
            at = pending[-1]
            if at in cache:
                pending.pop()
                continue
            body = found[at][1] if at in found else "nothing"
            outside = re.sub(r"'(?:[^']|'')*'", "", body)
            needed = [i for i in map(int, re.findall(r"#(\d+)", outside)) if i not in cache]
            if needed:
                pending += needed
                continue
            parts = re.split(r"('(?:[^']|'')*')", body)
            for number in range(0, len(parts), 2):
                parts[number] = re.sub(r"\s+", "", parts[number])
                parts[number] = re.sub(r"#(\d+)", lambda m: "<" + cache[int(m.group(1))] + ">", parts[number])
            cache[at] = hashlib.sha256("".join(parts).encode()).hexdigest()
            pending.pop()
        return cache[identifier]

    counted: Counter = Counter()
    for identifier, (kind, _body) in found.items():
        if among is None or kind in among:
            counted[kind, meaning(identifier)] += 1
    return counted


#: What a part is made of, and what must never be merged or lost: compared as often as it is there.
TOPOLOGY = {
    "VERTEX_POINT", "EDGE_CURVE", "ORIENTED_EDGE", "EDGE_LOOP", "FACE_BOUND", "FACE_OUTER_BOUND", "ADVANCED_FACE",
    "CLOSED_SHELL", "OPEN_SHELL", "MANIFOLD_SOLID_BREP", "BREP_WITH_VOIDS", "SHAPE_REPRESENTATION",
    "ADVANCED_BREP_SHAPE_REPRESENTATION", "PRODUCT", "PRODUCT_DEFINITION", "NEXT_ASSEMBLY_USAGE_OCCURRENCE",
    "ITEM_DEFINED_TRANSFORMATION", "CONTEXT_DEPENDENT_SHAPE_REPRESENTATION", "STYLED_ITEM", "",
}  # fmt: skip


def places(text: str) -> list:
    return [(i.ref, i.product, (i.x, i.y, i.z), i.z_dir, i.x_dir) for i in stepmeta.instances(text)]


# ─── KiCad's own export with everything in it ────────────────────────────────


@pytest.fixture(scope="module")
def filmed() -> str:
    return gzip.decompress(FILMED.read_bytes()).decode("latin-1")


def test_the_films_go_and_every_part_stays(filmed, tmp_path):
    text, report = slimmed(filmed, tmp_path)

    assert places(text) == places(filmed) and len(places(text)) == report.parts == 11
    assert [node.product for node in stepmeta.board_nodes(text)] == ["tiny_PCB"]
    assert set(report.dropped) == {
        "tiny_copper", "tiny_pad", "tiny_via", "tiny_silkscreen", "tiny_soldermask"
    }  # fmt: skip
    assert set(report.films) == {"copper", "pads", "vias", "silkscreen", "soldermask"} and report.films_inside == {}
    assert report.models == 7
    assert report.before == len(filmed.encode("latin-1")) and report.after == len(text) < report.before / 5
    assert 0.9 < (sum(report.films.values()) + sum(h["bytes"] for h in report.heaviest)) / report.before < 1.0


def test_the_board_body_is_the_one_it_was(filmed, tmp_path):
    """Its outline, holes, thickness and place: what a reader finds the board's plane and offset by."""
    text, _report = slimmed(filmed, tmp_path)
    (before,) = [n for n in stepmeta.board_nodes(filmed, geometry=True) if n.product == "tiny_PCB"]
    (after,) = stepmeta.board_nodes(text, geometry=True)

    assert after == before and after.extent.solids == 1


def test_what_is_left_says_exactly_what_it_said(filmed, tmp_path):
    """
    Written out in full, everything left is what `boarddd.step.slim` leaves (which changes no entity):
    each face, edge, solid, placement and colour as often as before, each point and surface the same.
    """
    text, _report = slimmed(filmed, tmp_path)
    plain = meanings(stepslim.slim(filmed.replace("tiny_copper", "tiny_pads").replace("tiny_via", "tiny_pads")).text)
    ours = meanings(text)

    assert set(ours) == set(plain)
    for (kind, meaning), count in plain.items():
        assert ours[kind, meaning] == (count if kind in TOPOLOGY else 1) or kind not in TOPOLOGY, kind


def test_a_board_without_films_only_loses_repeats(tmp_path):
    before = TINY.read_text("latin-1")
    text, report = slimmed(before, tmp_path)

    assert report.dropped == [] and report.films == {}
    assert report.entities == report.entities_before - report.repeats
    assert report.after < 0.65 * report.before
    same = {kind: count for kind, count in meanings(before).items() if kind[0] in TOPOLOGY}
    assert same == {kind: count for kind, count in meanings(text).items() if kind[0] in TOPOLOGY}
    assert places(text) == places(before)


def test_a_slimmed_file_stays_as_it_is(filmed, tmp_path):
    once, _report = slimmed(filmed, tmp_path)
    twice, report = slimmed(once, tmp_path)

    assert twice == once and report.repeats == 0 and report.dropped == []


def test_the_same_file_gives_the_same_bytes_gzipped(tmp_path):
    first, second = tmp_path / "a.step.gz", tmp_path / "b.stpz"
    one, two = slim_file(FILMED, first), slim_file(FILMED, second)

    assert first.read_bytes() == second.read_bytes() and one.target_bytes == two.target_bytes == first.stat().st_size
    assert one.source_bytes == FILMED.stat().st_size and one.target_bytes < one.source_bytes / 3


def test_the_readers_see_the_same_board(filmed, tmp_path):
    """The numpy index and a product cut out of the slimmed file, as from the file it came from."""
    text, _report = slimmed(filmed, tmp_path)
    found = stepindex.structure(stepindex.Index(text.encode("latin-1")))
    (u1,) = [o for o in found.children[found.root] if o.name == "U1"]
    carved = stepmeta.entities(stepindex.carve(found, u1.child).decode("latin-1"))
    assert sum(kind == "MANIFOLD_SOLID_BREP" for kind, _ in carved.values()) == 1
    assert sum(kind == "STYLED_ITEM" for kind, _ in carved.values()) > 0


def test_films_can_be_kept(filmed, tmp_path):
    text, report = slimmed(filmed, tmp_path, films=("silkscreen", "soldermask"))
    names = [node.product for node in stepmeta.board_nodes(text)]

    assert sorted(names) == ["tiny_PCB", "tiny_copper", "tiny_pad", "tiny_via"]
    assert set(report.films) == {"silkscreen", "soldermask"}
    with pytest.raises(ValueError, match="glue"):
        slim_file(tmp_path / "in.step", tmp_path / "out.step", films=("glue",))


# ─── The miniature: what goes with a film ────────────────────────────────────


def test_the_miniature_loses_its_pad_and_nothing_else(tmp_path):
    text, report = slimmed(DRESSED, tmp_path)

    assert report.dropped == ["board_pad"] and report.parts == 1
    kinds = Counter(kind for kind, _body in stepmeta.entities(text).values())
    assert kinds["MANIFOLD_SOLID_BREP"] == kinds["STYLED_ITEM"] == kinds["PRODUCT_RELATED_PRODUCT_CATEGORY"] == 2
    assert kinds["COLOUR_RGB"] == 1 and kinds["NEXT_ASSEMBLY_USAGE_OCCURRENCE"] == 2
    (listed,) = [b for k, b in stepmeta.entities(text).values() if k.startswith("MECHANICAL_DESIGN")]
    assert len(re.findall(r"#\d+", listed)) == 3, "two styled items and the context"


@pytest.mark.parametrize("text", [DRESSED, SHARED])
def test_it_takes_out_what_the_reader_in_memory_takes_out(text, tmp_path):
    ours, report = slimmed(text, tmp_path)
    theirs = stepslim.slim(text)

    # Before anything is stored once, but for the values nothing refers to (here: the pad's placement, still listed).
    assert set(meanings(ours)) == set(meanings(theirs.text))
    assert report.dropped == theirs.dropped


def test_a_film_that_is_also_a_part_keeps_its_shape(tmp_path):
    text, _report = slimmed(SHARED, tmp_path)

    assert [i.ref for i in stepmeta.instances(text)] == ["C1", "J9"]
    assert [i.product for i in stepmeta.instances(text)] == ["C_0402", "board_pad"]


def test_a_part_with_a_films_name_is_a_part(tmp_path):
    """Only what the exporter labelled as the board's own body is a film: a designator makes it a part."""
    text = _HEAD + _product(100, "thermal_pad", "1", "TP1", 1.0) + _product(200, "my_via", "2", "J2", 2.0) + _TAIL
    out, report = slimmed(text, tmp_path)

    assert report.dropped == [] and [i.ref for i in stepmeta.instances(out)] == ["TP1", "J2"]


def nested(text: str) -> str:
    """The pads and the board of DRESSED moved into C1's model: a module that is itself an exported board."""
    for old, new in (("=>[0:1:1:16]", "=>0:1:1:16"), ("=>[0:1:1:17]", "=>0:1:1:17")):
        text = text.replace(f"'{old}','',#5,", f"'{new}','',#100,")
    return text


def test_a_film_inside_a_part_stays_unless_asked_for(tmp_path):
    text, report = slimmed(nested(DRESSED), tmp_path)
    assert report.dropped == [] and "board_pad" in text and report.parts == 1

    text, report = slimmed(nested(DRESSED), tmp_path, inside=("pads",))
    assert report.dropped == ["board_pad"] and "board_pad" not in text and "board_PCB" in text
    assert report.films == {} and report.films_inside["pads"] > 0


@pytest.mark.parametrize("other", ["gap_pad", "Foot_Pads", "front_silkscreen", "other_soldermask"])
def test_an_unnamed_part_with_a_films_name_stays(other, tmp_path):
    """
    OpenCascade calls every unnamed instance by a label, whoever writes the file. A film is one only beside
    the body of the same board: not in an assembly without one, and not beside another board's.
    """
    lone = _HEAD + _product(100, "lid", "1", "", 1.0) + _product(200, other, "2", "=>[0:1:1:3]", 2.0) + _TAIL
    text, report = slimmed(lone, tmp_path)
    assert report.dropped == [] and other in text and report.parts == 2

    beside = DRESSED.replace(_TAIL, _product(400, other, "4", "=>[0:1:1:18]", 2.0) + _TAIL)
    text, report = slimmed(beside, tmp_path)
    assert report.dropped == ["board_pad"] and other in text and report.parts == 2


# ─── What may be stored once ─────────────────────────────────────────────────


def step(body: str) -> str:
    return f"ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('X'));\nENDSEC;\nDATA;\n{body}\nENDSEC;\nEND-ISO-10303-21;\n"


def lines(text: str) -> list[str]:
    return text.split("DATA;\n")[1].split("ENDSEC;")[0].splitlines()


def test_equal_geometry_is_stored_once_from_the_points_up(tmp_path):
    text, report = slimmed(
        step("""#10 = EDGE_CURVE('',#11,#12,#13,.T.);
#11 = VERTEX_POINT('',#20); #12 = VERTEX_POINT('',#21);
#13 = LINE('',#22,#23);
#20 = CARTESIAN_POINT('',(0.,1.5,-2.E-02));
#21 = CARTESIAN_POINT('',( 0., 1.5,
   -2.E-02));
#22 = CARTESIAN_POINT('',(0.,1.5,-2.E-02)); #23 = VECTOR('',#24,1.);
#24 = DIRECTION('',(0.,0.,1.));
#30 = EDGE_CURVE('',#11,#12,#33,.F.);
#33 = LINE('',#42,#43);
#42 = CARTESIAN_POINT('',(0.,1.5,-2.E-02)); #43 = VECTOR('',#44,1.); #44 = DIRECTION('',(0.,0.,1.));"""),
        tmp_path,
    )
    assert lines(text) == [
        "#1=EDGE_CURVE('',#2,#3,#4,.T.);",
        "#2=VERTEX_POINT('',#5);",
        "#3=VERTEX_POINT('',#5);",  # two vertices in one place are two vertices
        "#4=LINE('',#5,#6);",
        "#5=CARTESIAN_POINT('',(0.,1.5,-2.E-02));",
        "#6=VECTOR('',#7,1.);",
        "#7=DIRECTION('',(0.,0.,1.));",
        "#8=EDGE_CURVE('',#2,#3,#4,.F.);",
    ]
    assert report.repeats == 6


def test_numbers_are_never_changed(tmp_path):
    """Not even where they are equal: written differently, they stay two."""
    body = ["(0.,0.,0.)", "(-0.,0.,0.)", "(0.,0.,1.E-16)", "(0.1000000000001,0.1,0.)", "(0.1,0.1,0.)", "(1.,0.,0.0)"]
    text, _report = slimmed(
        step("\n".join(f"#{n} = VERTEX_POINT('',#{n + 100});" for n in range(1, 7))
             + "\n".join(f"\n#{n + 100} = CARTESIAN_POINT('',{b});" for n, b in enumerate(body, 1))),
        tmp_path,
    )  # fmt: skip
    assert [re.search(r"',(.*)\);", line).group(1) for line in lines(text)[6:]] == body


@pytest.mark.parametrize(
    ("user", "why"),
    [
        ("SHAPE_REPRESENTATION('',(#{n}),#99)", "an item of a shape: a placement an assembly refers to"),
        ("ITEM_DEFINED_TRANSFORMATION('','',#{n},#{n})", "where a part goes"),
        ("STYLED_ITEM('',(#98),#{n})", "has a colour of its own"),
        ("GEOMETRIC_CURVE_SET('',(#{n}))", "a wireframe's item"),
    ],
)
def test_geometry_that_is_more_than_a_value_stays_its_own(user, why, tmp_path):
    text, report = slimmed(
        step(f"""#1 = {user.format(n=10)};
#2 = {user.format(n=20)};
#10 = AXIS2_PLACEMENT_3D('',#11,$,$);
#20 = AXIS2_PLACEMENT_3D('',#21,$,$);
#11 = CARTESIAN_POINT('',(0.,0.,0.));
#21 = CARTESIAN_POINT('',(0.,0.,0.));
#98 = PRESENTATION_STYLE_ASSIGNMENT((#97)); #97 = CURVE_STYLE('',$,$,$); #99 = THING('');"""),
        tmp_path,
    )
    assert text.count("AXIS2_PLACEMENT_3D") == 2, why
    assert text.count("CARTESIAN_POINT") == 1 and report.repeats == 1


def test_surfaces_with_parameter_curves_stay_their_own(tmp_path):
    """A reader finds a face's parameter curve by which surface it is on: one surface for two would mix them up."""
    text, _report = slimmed(
        step("""#1 = SURFACE_CURVE('',#9,(#2,#3),.PCURVE_S1.); #9 = LINE('',#30,#31); #31 = VECTOR('',#32,1.);
#2 = PCURVE('',#10,#90); #3 = PCURVE('',#20,#90); #90 = DEFINITIONAL_REPRESENTATION('',(#9),#91); #91 = CTX();
#4 = ADVANCED_FACE('',(),#10,.T.); #5 = ADVANCED_FACE('',(),#20,.T.);
#10 = PLANE('',#33); #20 = PLANE('',#33); #33 = AXIS2_PLACEMENT_3D('',#30,#32,$);
#30 = CARTESIAN_POINT('',(0.,0.,0.)); #32 = DIRECTION('',(0.,0.,1.));"""),
        tmp_path,
    )
    assert text.count("PLANE(") == 2


MM = "( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )"
CM = "( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.CENTI.,.METRE.) )"
INCH = "( CONVERSION_BASED_UNIT('INCH',#70) LENGTH_UNIT() NAMED_UNIT(*) )"
RADIAN = "( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) )"
DEGREE = "( CONVERSION_BASED_UNIT('DEGREE',#71) NAMED_UNIT(*) PLANE_ANGLE_UNIT() )"


@pytest.mark.parametrize(
    ("one", "other", "mixed"),
    [
        ((MM, RADIAN), (MM, RADIAN), False),
        ((MM, RADIAN), (MM.replace(" ", ""), RADIAN), False),
        ((INCH, RADIAN), (INCH, RADIAN), False),
        ((MM, RADIAN), (INCH, RADIAN), True),
        ((MM, RADIAN), (CM, RADIAN), True),
        ((MM, RADIAN), (MM, DEGREE), True),
    ],
)
def test_a_circle_in_inches_is_not_the_one_in_millimetres(one, other, mixed, tmp_path):
    """The same words in two units are two things, and OpenCascade scales a shared curve once, for both."""
    context = "( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#{0},#{1})) REPRESENTATION_CONTEXT('','') )"
    text, report = slimmed(
        step(f"""#1 = EDGE_CURVE('',#3,#3,#10,.T.); #2 = EDGE_CURVE('',#4,#4,#20,.T.);
#3 = VERTEX_POINT('',#12); #4 = VERTEX_POINT('',#22);
#10 = CIRCLE('',#11,1.); #11 = AXIS2_PLACEMENT_3D('',#12,$,$); #12 = CARTESIAN_POINT('',(0.,0.,0.));
#20 = CIRCLE('',#21,1.); #21 = AXIS2_PLACEMENT_3D('',#22,$,$); #22 = CARTESIAN_POINT('',(0.,0.,0.));
#30 = SHAPE_REPRESENTATION('',(#1),#40); #31 = SHAPE_REPRESENTATION('',(#2),#41);
#40 = {context.format(50, 51)}; #41 = {context.format(60, 61)};
#50 = {one[0]}; #51 = {one[1]}; #60 = {other[0]}; #61 = {other[1]};
#70 = LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#72); #71 = MEASURE_WITH_UNIT(0.0174532925199,#51); #72 = {MM};
#80 = STYLED_ITEM('',(#81),#30); #81 = PRESENTATION_STYLE_ASSIGNMENT((#82)); #82 = CURVE_STYLE('',$,$,$);
#90 = STYLED_ITEM('',(#91),#31); #91 = PRESENTATION_STYLE_ASSIGNMENT((#92)); #92 = CURVE_STYLE('',$,$,$);"""),
        tmp_path,
    )
    assert report.mixed_units is mixed
    assert text.count("CIRCLE(") == text.count("CARTESIAN_POINT(") == (2 if mixed else 1)
    assert text.count("CURVE_STYLE(") == 1, "a colour has no unit"


def test_names_are_part_of_what_is_said(tmp_path):
    text, _report = slimmed(
        step("""#1 = VERTEX_POINT('',#3); #2 = VERTEX_POINT('',#4);
#3 = CARTESIAN_POINT('datum A',(0.,0.,0.)); #4 = CARTESIAN_POINT('datumA',(0.,0.,0.));"""),
        tmp_path,
    )
    assert text.count("CARTESIAN_POINT") == 2


def test_strings_stay_as_they_are(tmp_path):
    names = ["a b  c", "part #2; it''s (1,2)", "''", "#7", "x;", "tab\tand /* no comment */", "caf\\X\\E9", "\xe9"]
    body = "\n".join(f"#{n} = PRODUCT('{name}', '' ,'',( #100 ));" for n, name in enumerate(names, 1))
    text, _report = slimmed(step(body + "\n#100 = THING('');"), tmp_path)

    last = len(names) + 1
    assert lines(text)[:-1] == [f"#{n}=PRODUCT('{name}','','',(#{last}));" for n, name in enumerate(names, 1)]


def test_comments_and_line_ends_are_no_obstacle(tmp_path):
    plain = step("#1 = A(#2,'/* in a name */');\n#2 = B(1.);")
    commented = plain.replace("#2 = B", "/* #2 = A(); 'not a string */ #2 /* two */ = B").replace("\n", "\r\n")

    assert lines(slimmed(commented, tmp_path)[0]) == lines(slimmed(plain, tmp_path)[0])


def test_a_reference_to_nothing_stays_one(tmp_path):
    text, _report = slimmed(step("#5 = A(#77,#6);\n#6 = B((#78,#77));\n#7 = C(#6);"), tmp_path)

    assert len(stepmeta.entities(text)) == 3
    assert all(int(n) > 3 for n in re.findall(r"#(\d+)[,)]", text.replace("#2)", "").replace("#1)", "")))
    assert "#3=C(#2);" in text


def test_circles_and_depths_end(tmp_path):
    circle = "#1 = VERTEX_POINT('',#2);\n#2 = VECTOR('',#3,1.);\n#3 = VECTOR('',#2,1.);"
    assert len(lines(slimmed(step(circle), tmp_path)[0])) == 3
    chain = [f"#{n} = VECTOR('',#{n + 1},1.);" for n in range(1, 5000)]
    assert len(lines(slimmed(step("\n".join(["#9000 = VERTEX_POINT('',#1);", *chain])), tmp_path)[0])) == 5000


# ─── What is refused ─────────────────────────────────────────────────────────

GOOD = step("#1 = A(#2);\n#2 = B(1.);")


@pytest.mark.parametrize(
    ("text", "says"),
    [
        ("", "empty"),
        ("not a step file", "not a STEP file"),
        ("ISO-10303-21;\nHEADER;\nENDSEC;\n", "not a STEP file"),
        (step(""), "no entities"),
        (GOOD.replace("END-ISO-10303-21;\n", ""), "does not end"),
        (GOOD[: GOOD.index("#2 = B")], "not a STEP file"),
        (GOOD + GOOD, "twice"),
        (GOOD.replace("#2 = B(1.);", "#2 = B(1.);\nENDSEC;\nDATA;\n#3 = C();"), "one entity after the other"),
        (GOOD.replace("DATA;", "ANCHOR;\n<a> = #1;\nENDSEC;\nDATA;"), "one HEADER"),
        (GOOD.replace("#2 = B(1.);", "#2 = B(1.);\n#2 = B(2.);"), "twice"),
        (GOOD.replace("#2 = B(1.);", "junk #2 = B(1.); more;"), "one entity after the other"),
        (GOOD.replace("DATA;\n", "DATA;\njunk;\n"), "not an entity"),
        (GOOD.replace("B(1.)", "B('open)"), "one entity after the other"),
        (GOOD.replace("#2 = B(1.);", "&SCOPE\n#2 = B(1.);\nENDSCOPE"), "one entity after the other"),
    ],
)
def test_what_is_not_understood_is_left_alone(text, says, tmp_path):
    source, target = tmp_path / "in.step", tmp_path / "out.step"
    source.write_text(text)
    with pytest.raises(NotSlimmed, match=says):
        slim_file(source, target)
    assert [p.name for p in tmp_path.iterdir()] == ["in.step"], "nothing written, nothing left behind"


def test_an_entity_after_many_blanks_is_not_lost(tmp_path):
    """The index looks 32 blanks far. What it missed went without a word where nothing referred to it."""
    text = step("#1 = LEAF(1.);\n#2 = LEAF(2.);\n#3 = TOP((#1,#2));\n#4 = COLOUR(#2);")
    for spot in ("#1 =", "#2 =", "#3 =", "#4 ="):
        for blanks, changed in ((40, " " * 40 + spot), (40, spot[:2] + "\n" * 40 + "=")):
            source, target = tmp_path / "in.step", tmp_path / "out.step"
            source.write_text(text.replace(spot, changed))
            with pytest.raises(NotSlimmed, match="one entity after the other|not an entity"):
                slim_file(source, target)
            assert not target.exists(), (spot, blanks)
    few, _report = slimmed(text.replace("#4 =", " " * 30 + "#4 ="), tmp_path)
    assert lines(few) == lines(slimmed(text, tmp_path)[0])


def test_a_film_tied_to_the_board_itself_does_not_take_it_along(tmp_path):
    """The pads' shape related to the root's, as some exporters write it: the pads go, the root stays."""
    link = "#777 = SHAPE_REPRESENTATION_RELATIONSHIP('','',#230,#10);\n"
    text = DRESSED.replace("#130 = ADVANCED_BREP", link + "#130 = ADVANCED_BREP")
    assert link in text
    out, report = slimmed(text, tmp_path)

    assert places(out) == places(text) and len(places(out)) == 1
    assert report.dropped == ["board_pad"] and "SHAPE_REPRESENTATION_RELATIONSHIP('" not in out


# ─── Compressed files, and limits ────────────────────────────────────────────


def test_a_zip_and_a_gzip_are_opened(tmp_path):
    plain = tmp_path / "in.step"
    plain.write_bytes(TINY.read_bytes())
    packed, zipped = tmp_path / "in.stpz", tmp_path / "zipped.stpz"
    packed.write_bytes(gzip.compress(TINY.read_bytes()))
    with zipfile.ZipFile(zipped, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("board/tiny.stp", TINY.read_bytes())
        archive.writestr("readme.txt", "hello")
    outs = []
    for source in (plain, packed, zipped):
        slim_file(source, tmp_path / "out.step")
        outs.append((tmp_path / "out.step").read_bytes())
    assert outs[0] == outs[1] == outs[2]


def test_unpacking_stops_at_the_limit(tmp_path):
    bomb = tmp_path / "bomb.step.gz"
    bomb.write_bytes(gzip.compress(b"\0" * 5_000_000))
    with pytest.raises(TooBig, match="more than 1 MB"):
        slim_file(bomb, tmp_path / "out.step", max_unpacked=1_000_000)
    with pytest.raises(TooBig, match="larger than 0 MB"):
        slim_file(TINY, tmp_path / "out.step", max_unpacked=1000)
    assert [p.name for p in tmp_path.iterdir()] == ["bomb.step.gz"]
    unpack(bomb, tmp_path / "exactly", 5_000_000)


def _zip(*names) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name in names:
            archive.writestr(name, "x")
    return out.getvalue()


_GZIPPED = gzip.compress(b"x" * 1000, mtime=0)
BROKEN = {
    "cut short": _GZIPPED[:-12],
    "only a gzip's first bytes": b"\x1f\x8b" + bytes(range(50)),
    "damaged inside": _GZIPPED[:20] + b"\xff" * 20,
    "only a zip's first bytes": b"PK\x03\x04garbage",
    "two models": _zip("a.step", "b.step"),
    "no model": _zip("a.txt"),
}


@pytest.mark.parametrize("data", BROKEN.values(), ids=BROKEN)
def test_a_broken_archive_is_refused(data, tmp_path):
    source = tmp_path / "in.stpz"
    source.write_bytes(data)
    with pytest.raises(NotSlimmed):
        slim_file(source, tmp_path / "out.step")
    assert [p.name for p in tmp_path.iterdir()] == ["in.stpz"]


def test_in_a_process_of_its_own(tmp_path):
    target = tmp_path / "out.step.gz"
    report = run(FILMED, target)
    here = slim_file(FILMED, tmp_path / "here.step.gz")

    assert target.read_bytes() == (tmp_path / "here.step.gz").read_bytes()
    assert (report.parts, report.dropped, report.after) == (here.parts, here.dropped, here.after)


def test_a_parts_model_keeps_its_films_in_a_process_too(tmp_path):
    """A library part may itself be an exported board: `films=()` leaves it whole."""
    target = tmp_path / "part.step"
    report = run(FILMED, target, films=())

    assert report.dropped == [] and report.after < 0.7 * report.before
    products = {node.product for node in stepmeta.board_nodes(target.read_text("latin-1"))}
    assert {"tiny_pad", "tiny_silkscreen", "tiny_soldermask", "tiny_copper", "tiny_via", "tiny_PCB"} == products
    with pytest.raises(NotSlimmed, match="exit 2"):
        run(FILMED, target, films=("glue",))


def test_the_process_is_stopped_at_its_limits(tmp_path):
    target = tmp_path / "out.step.gz"
    with pytest.raises(TooBig, match="more than 1 MB"):
        run(FILMED, target, unpacked_mb=1)
    with pytest.raises(NotSlimmed):
        run(FILMED, target, memory_mb=40)  # less than Python and numpy take by themselves
    with pytest.raises(TooBig, match="longer than"):
        run(FILMED, target, seconds=0.05)
    # Stopped in the middle of its work, not before: a file it takes seconds for.
    slow = tmp_path / "slow.step.gz"
    slow.write_bytes(gzip.compress(step("\n".join(f"#{n}=A({n}.);" for n in range(1, 1_200_000))).encode(), 1))
    with pytest.raises(TooBig, match="longer than"):
        run(slow, target, seconds=1.5)
    assert sorted(p.name for p in tmp_path.iterdir()) == ["slow.step.gz"], "nothing left beside the target"
    (tmp_path / "bad.step").write_text("hello")
    with pytest.raises(NotSlimmed, match="not a STEP file"):
        run(tmp_path / "bad.step", target)
    assert not target.exists()


def test_a_target_nobody_can_write_to_is_refused_like_the_rest(tmp_path):
    with pytest.raises(NotSlimmed, match="cannot write"):
        run(TINY, tmp_path / "nowhere" / "out.step")
    with pytest.raises(NotSlimmed):
        run(tmp_path / "missing.step", tmp_path / "out.step")
    assert list(tmp_path.iterdir()) == []


def test_a_report_is_short_whatever_the_file_calls_its_parts(tmp_path):
    name = "x" * 1_000_000
    text = DRESSED.replace("board_", name + "_").replace("C_0402", name)
    source = tmp_path / "in.step.gz"
    source.write_bytes(gzip.compress(text.encode()))
    report = run(source, tmp_path / "out.step")

    assert [len(dropped) for dropped in report.dropped] == [120] and len(str(report.to_dict())) < 2000
    assert name in (tmp_path / "out.step").read_text()


def test_the_films_have_names_people_can_read():
    assert FILMS == ("pads", "silkscreen", "soldermask", "copper", "tracks", "zones", "vias")


if __name__ == "__main__":
    sys.exit(pytest.main([__file__]))
