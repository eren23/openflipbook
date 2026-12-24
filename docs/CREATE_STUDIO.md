# Create studio

The Create studio starts from an idea, a picture or a drawing. You add pages, and each page can lead to more pages.
You can also place a camera in a picture, look around in a panorama, or build a street from a map.

The studio is off by default.

## Turn it on

1. Set `NEXT_PUBLIC_CREATE_STUDIO=1`.
2. To give pictures depth and to sharpen panoramas, run `pnpm run fieldbook:setup` in `apps/web`. It downloads 39 MB of
   models and checks each file. The other tools work without this step.
3. Build the web app again.

My Worlds then shows a field for your idea and links to the studio. A saved page in Play shows **Create & film**.
The address of the studio is `/create`.

## Free and paid actions

| Action | Cost |
| --- | --- |
| Crop, draw, compare, write notes, use all 3D tools, plan a route, save a project | Free |
| Generate a page, a view, an explanation, a close-up, an interior or an edit | One paid picture and its checks |

The studio shows an estimate before each paid picture and makes one attempt. The provider can charge for a picture
that you stop or discard.

The studio keeps a new picture on the screen until you choose **Keep in My Worlds**, **Keep on this device** or
**Discard**. The browser asks before it closes a page with an open result or an unsaved change.

## Where your work is

The browser saves a project on your device after each change. Wait for **Saved on this device** before you close the
page. If the browser clears its data, the project is lost. Select **Projects** and **Download project** to keep a copy.
The file contains the pictures, branches, notes, buildings and camera paths.

A project does not contain these things:

- Videos. Download a video before you leave the camera view.
- The cameras of **Plan a route**. Select **Save camera plan** to keep them.

A project can hold 60 pages.

**Keep in My Worlds** saves one page on the server. **Open in editor** then opens the page in Play, and in Sketch or
the 3D editor if they are on.

## Choose a tool

| Goal | Tool | Limits |
| --- | --- | --- |
| Give a picture depth | **Try in 3D**, or **Place a camera** if you selected an area | The model estimates which parts are near. Use small moves. Edges can stretch. |
| Build a street from an overhead map | **Build from map** | The search finds separate, rectangular roofs. You choose the heights. |
| Look around from one point | **More ways to explore**, then **Open as 360°** | Use a picture that is two times as wide as it is high. The camera cannot walk. |
| Walk in a finished scene | **Enter glasshouse** on the Port of Tides example | The scene is an interpretation of the picture. |
| Generate a street, a room or a view from above | **Generate a view** | The camera on the map guides the picture. It does not measure distance or direction. |

To film a move, save two or more cameras and select **Play path**. You can also select **Record path** and move the
camera. Start the video recording before you play the path. The video has no sound.

The models run in the browser. Your picture stays on your device until you generate a page or save a page to My Worlds.

## Make an offline copy

Run these commands in `apps/web`:

1. `pnpm install`
2. `pnpm exec playwright install chromium`
3. `pnpm run fieldbook:setup`
4. `pnpm run fieldbook:export`
5. `pnpm run fieldbook:check`

The export command writes one HTML file with the pictures and models to `docs/research/assets/`. Git ignores that
folder. The check command opens the file in Chromium and goes through all the free tools.

## Licenses of the downloaded files

- Depth Anything V2 Small and the ONNX super-resolution model: Apache 2.0.
- ONNX Runtime Web: MIT.

The setup command saves the license texts next to the models.
