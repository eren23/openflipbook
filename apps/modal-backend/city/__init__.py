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
    ("build", "Building the place", 31),
)
