# The phone recording

`phone-walk.tum.gz` contains the motion of a phone on a walk of 238 seconds in a courtyard.
Each line gives the time, the position in meters and the rotation as a quaternion.
The film tool uses the footsteps and the small movements of this phone. It does not use the courtyard.

- Data set: [Accord Phone Rig](https://huggingface.co/datasets/BE2R/accord-phone-rig), sequence `vio03`, file `iphone/arkit.tum`.
- Authors: Jaafar Mahmoud, Arthur Movsesyan, Cuong Huynh, Mikhail Iumanov, Sergey Zagoruyko, Sergey Kolyubin. BE2R Lab, ITMO University.
- Paper: [Accord: Universal Online Metric Localization and Dense Mapping from one Camera and an IMU](https://arxiv.org/abs/2611.25279), 2026.
- License: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The MIT license of this repository does not cover this file.
- Change: The file is compressed with gzip. The content is the same. Its SHA-256 is `2899a3ddb04d109ae6a3810b65675ac88a88b2270780a1e760958a6701ff08ae`.
