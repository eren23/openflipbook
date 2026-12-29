"""python -m city [--free] <folder of one place>"""

import os
import sys

os.environ.setdefault(
    "OMP_NUM_THREADS", "1"
)  # before numpy loads: the steps have their own processes

from city.steps import main

sys.exit(main())
