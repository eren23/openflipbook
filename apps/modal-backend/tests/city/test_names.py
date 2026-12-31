"""The places that the app knows keep their names in the built place."""

from city.export import folk
from city.layout import question as plan_question
from city.painted import called
from city.reader import SCHEMA, named, question
from city.ways import streets

PLACES = [
    {"name": "Lighthouse Fortress", "box": [0.34, 0.05, 0.5, 0.31]},
    {"name": "Outer Docks", "box": [0.37, 0.6, 0.7, 0.75]},
]


def thing(kind, box, name=""):
    return {"kind": kind, "name": name, "look": "gray stone castle", "box": box}


def test_the_question_names_the_places_of_the_app():
    asked = question(PLACES)
    assert "- Lighthouse Fortress: [340, 50, 500, 310]" in asked and "- Outer Docks:" in asked
    assert "Lighthouse" not in question([]) and SCHEMA["additionalProperties"] is False


def test_both_questions_ask_for_the_trades_and_the_talk_of_the_place():
    for asked in (question([]), plan_question("a harbor")):
        assert "trades: 12" in asked and "talk: 24" in asked


def test_the_page_learns_from_the_plan_who_lives_there_and_what_they_say():
    shop = {"name": " Net mender ", "like": "tailor"}
    plan = {"first": list("ABCDE"), "last": list("FGHIJ"), "streets": [], "trades": [shop] * 5}
    out = folk({**plan, "talk": ["The tide is late. ", "", "x" * 200]})
    assert out["names"] == {"first": list("ABCDE"), "last": list("FGHIJ")}
    assert out["trades"] == [["net mender", "tailor"]] * 5
    assert out["talk"] == ["The tide is late."], "a sentence that is too long for a bubble stays out"
    assert folk({"first": ["A"], "last": ["B"], "trades": [shop]}) == {}, "too few: the usual ones"
    assert folk({}) == {}, "an old plan"


def test_a_thing_in_the_box_of_a_place_gets_its_name():
    things = [
        thing("hill", [250, 40, 600, 420]),
        thing("landmark", [342, 52, 501, 314]),
        thing("lettering", [340, 50, 500, 310], "LIGHTHOUSE"),
        thing("pier", [373, 666, 423, 757]),
    ]
    got = named(things, PLACES)
    assert [t["name"] for t in got] == ["", "Lighthouse Fortress", "LIGHTHOUSE", ""]


def test_a_name_that_the_answer_already_uses_is_not_given_twice():
    things = [
        thing("landmark", [342, 52, 501, 314], "Old Keep"),
        thing("district", [345, 52, 501, 310], "Lighthouse Fortress"),
    ]
    assert [t["name"] for t in named(things, PLACES)] == ["Old Keep", "Lighthouse Fortress"]


def test_a_whole_sentence_is_no_name_for_a_place():
    assert called("Crescent Bay", "Round Harbor Town") == "Crescent Bay"
    assert (
        called(
            "an island trading port with a grand lighthouse fortress on the cliff",
            "Lighthouse Island",
        )
        == "Lighthouse Island"
    )
    assert called("", "") == "This place" and called("small bay", "") == "Small bay"


def test_a_thing_without_a_written_name_gets_a_fitting_one():
    things = [
        thing("landmark", [342, 52, 501, 314]) | {"call": "North Keep"},
        thing("bridge", [100, 700, 200, 750]) | {"call": "Gull Bridge"},
        thing("gate", [800, 700, 820, 750], "Salt Gate") | {"call": "Old Gate"},
        thing("boat", [700, 900, 720, 950]) | {"call": ""},
    ]
    got = named(things, PLACES)
    assert [t["name"] for t in got] == ["Lighthouse Fortress", "Gull Bridge", "Salt Gate", ""]
    assert not any("call" in t for t in got)


def test_a_street_keeps_its_name_behind_a_corner():
    """The long straight way gets the first name, also where another way crosses it."""
    nodes = [[0, 0], [100, 0], [200, 5], [100, 60], [100, -20]]
    edges = [
        [0, 1, 4.0, [[0, 0], [100, 0]]],
        [2, 1, 4.0, [[200, 5], [100, 0]]],
        [1, 3, 3.0, [[100, 0], [100, 60]]],
        [4, 1, 3.0, [[100, -20], [100, 0]]],
    ]
    got = streets(nodes, edges, ["High Street", "Mill Lane", "Nowhere"])
    assert [s["name"] for s in got] == ["High Street", "Mill Lane"]
    assert got[0]["line"] in ([[0, 0], [100, 0], [200, 5]], [[200, 5], [100, 0], [0, 0]])
    assert len(got[1]["line"]) == 3 and got[1]["wide"] == 3.0
    assert streets(nodes, edges, []) == []


def test_a_ring_street_ends():
    nodes = [[0, 0], [50, 0]]
    edges = [
        [0, 1, 4.0, [[0, 0], [25, 9], [50, 0]]],
        [1, 0, 4.0, [[50, 0], [25, -9], [0, 0]]],
    ]
    assert len(streets(nodes, edges, ["Ring", "Other"])) in (1, 2)
