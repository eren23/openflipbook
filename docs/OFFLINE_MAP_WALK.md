# Plan a walk on a map

The planner runs in one local HTML file. It uses no server, API key or generation credits.
Use it to mark turns, aim cameras and save directions for the next street view.

![Four camera positions across Brass Bridge and Sator Square](images/offline-camera-planner.jpg)

## Open the sample map

Install the workspace dependencies. Run these commands from the repository root.

```sh
cd apps/web
node --import tsx scripts/map-walk/export.mjs public/demos/ankh-morpork/map.png test-results/walk --map
```

Open `apps/web/test-results/walk/planner.html` in a browser.
Select **Open a map** to use a PNG, JPEG or WebP file.
Use a map up to 32 MiB with 32 to 4,096 pixels on each side.

1. Select **Add**. Click the starting position, then a point at each turn.
2. Select a camera number. Use **Move** to place it or **Aim** to face a landmark.
3. Choose the viewpoint and view angle. Select **Fit path** to see the route.

4. Select **Find landmarks**. Check the suggested outlines against the map.
5. Select **Save camera plan**. Keep the JSON file with the exact original map.
6. Select **Save guide** for a camera to download its PNG guide.

You can also type `Turn camera 2 left 25 degrees` and select **Apply**.
The editor interprets directions on the drawing. It cannot infer ground distances or a calibrated camera from a picture.

To resume, open the original map and select **Open camera plan**.
The editor checks the map dimensions and file hash. It calculates the headings again.
The plan contains no picture bytes or review decisions.

## Use the plan in Play

Play accepts a plan only for the exact same picture. Get the picture from Play before you plan.
Turn on `NEXT_PUBLIC_WORLD_ROUTE_DRAW` to see **Route**. Making pictures also needs the settings in
[Image-led walking](IMAGE_LED_WALKING.md#backend-configuration).

1. In Play, open the context menu on the map. Select **Download image**.
2. Open this file in the planner. Place the cameras and select **Save camera plan**.
3. In Play, open the same map. Select **Route**, then **Open saved illustrated walks**.
4. If a saved walk opens, select **Prepare another route**.
5. Select **Use a saved camera plan**. Then select the JSON file.
6. Check the places and the source crops. Then select **Save image-led route — free**.

Play uses the camera positions, heights and view angles. It calculates the directions again.
It ignores landmarks, approvals and headings in the file.
The camera notes and your description share 1,024 characters.
To go back to your drawn path, select **Use the drawn path**. A new path on the map also replaces the plan.

## Prepare a private review

Use two to twelve cameras and one to eight landmarks. Choose a new private folder for each study.
The command below expects the original map and the plan that you saved.
Run it from `apps/web`. Replace the example paths with your files.

```sh
node --import tsx scripts/map-walk/stage.mjs /path/map.png /path/plan.json /path/study
```

The command writes the source, route drawing, reference crops and first request.
It sends no job. Keep candidates and review records in the study folder.
Check each picture against the original source before you show it.
Two independent reviewers must inspect the source, path, landmarks, previous picture and candidate.
A failed or missing review blocks the walk.

## Export a reviewed walk

Use the original folder with the full review journal and all prior review files.
For a final review named `n3.reviewed.json`, run this command from `apps/web`.

```sh
node --import tsx scripts/map-walk/export.mjs /path/study test-results/walk n3
```

The exporter checks each position, the predecessor chain, corrections and the current journal.
It also checks the position and picture at each join between chapters.
The exported walk uses the original map, landmark details and reviewed paintings.
Check the labels and landmark observations before you share it.

- Open `index.html` to explore and edit a route.
- Send only `share.html` to share the walk without the editor. It works offline.
- Use **W** and **S** to move between views. At a fork, select a street on the picture.
- Select **Play storyboard** to see the map and each painting in order.

The storyboard uses stills. The walk exporter excludes generated video.
For a separate motion study, see [Compare two ways to animate a street walk](REVIEWED_MOTION_PLAN.md).
For a short film with a moving camera, see [Make a film of a walk on a map](FILM.md).
