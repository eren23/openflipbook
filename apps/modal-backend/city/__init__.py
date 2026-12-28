"""A painting goes in, a place that you can walk through comes out.

This file imports nothing: the backend reads the list of steps without numpy.
"""

STEPS: tuple[tuple[str, str, int], ...] = (  # id, text for a person, usual seconds
    ("view", "Looking for the best view", 5),
    ("read", "Reading the picture", 60),
    ("areas", "Finding water, streets and houses", 40),
    ("clean", "Taking off the letters", 40),
    ("cut", "Cutting out the special places", 15),
    ("harbor", "Finding boats and piers", 23),
    ("find", "Finding houses and trees", 72),
    ("sizes", "Measuring the houses", 1),
    ("shape", "Making 3D models", 160),
    ("stand", "Placing them where they are painted", 36),
    ("apart", "Reading the walls and roofs of small buildings", 60),
    ("build", "Building the place", 31),
)

# How a picture has to look so that this package can build it. The app paints a typed place with these words (generate_modes/tap.py), and view.py repaints an old map with them.
HIGH = "seen from high above at an angle, like from a balloon. The view looks down at about 40 degrees, so that each building shows its roof and its front."
LAND = """Size: all things have their true size next to each other, as if one could walk from each place to the next one in a few minutes. A symbol becomes the real thing. A castle has walls, towers and a gate, and is five to eight times as high as a house. A town has 20 to 50 separate small houses with visible roofs and fronts, with lanes and a square between them. A harbor has piers and ships. A forest is closed and has very many trees. A mountain is bare rock and higher than the castle.
Ground: land and water fill the picture up to all four edges. No sky, no horizon, no clouds, no fog, no frame, no paper, no border.
Style: {style}, in clear daylight.
Do not write anything: no letters, no labels, no numbers, no banners, no compass, no legend. No people and no monsters."""
