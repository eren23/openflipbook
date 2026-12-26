"""The places that the app knows keep their names in the built place."""

from city.painted import called
from city.reader import SCHEMA, named, question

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
