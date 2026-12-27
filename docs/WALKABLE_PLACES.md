# Walk in a place

Play can build a 3D place from one of its own pictures. You can walk in this place. The painting stays the source: from
far away the place looks like the picture, and each building stands where the picture shows it.

## Use it

1. Type a place in Play and wait for the picture.
2. Select **Walk in this place** below the picture. The app shows the usual price and the maximum price.
3. Select **Build it**. A build usually takes 8 to 15 minutes. You can use Play or close the tab during the build.
4. Select **Walk in it**.

To fly to one place, right-click it in the picture and select **Fly there**. This works for each point of the picture
after the build.

The place shows the picture first. Click a building to land in front of it, or select **Walk**.

| Key | Action |
| --- | --- |
| W A S D or arrows | Walk |
| Drag | Look around |
| Shift | Run |
| F | Walk without your help |
| V | Rise and fly over the place, or land |
| M | Map |
| P | Go back to the picture |

To go into a house, walk up to its door.

## Price

One place usually costs $0.90 to $1.50. The app never spends more than the maximum that it shows. The backend reads the
live price before each order. It writes each order to disk before it sends the order. If an answer gets lost, the app counts
that order as paid. **Go on** can send it one more time, but only inside the same maximum.

You can stop a build. **Go on** continues it later. The app keeps the finished steps and does not pay for them again.

`CITY_DAILY_CAP_USD` limits the sum of all builds in one day. The default is $4. The app counts the maximum of a build
while the build runs, and the real cost after that.

## Which pictures work

The builder needs one whole place, painted from above at an angle. A model looks at the picture first. If the picture is a
map or shows the place in another way, the builder orders one new picture. The new picture shows the same place as a
landscape, with the same things at the same positions. This order costs about $0.08 and is part of the maximum price.
Play keeps your picture. The page that you walk in shows the new one, and **Fly there** finds the same place in it.

| Your picture | Result |
| --- | --- |
| A town, a harbor or an island, painted from above at an angle | The builder uses it as it is |
| A map with labels, a frame, a legend or symbols | The builder paints it as a landscape first |
| A kingdom with forests and mountains | The same. The land has the size of one large town, and you can walk through all of it |
| A view from the street | The builder paints the whole place from above first |
| A room, a diagram, or a picture without a place | The app says that nobody can walk there. You pay only for the look, less than $0.03 |

## Limits

- The app knows only one picture. The backs of the buildings are invented once, during the build, and then saved.
- The ground is flat, except for terraces, mountains and hills with buildings. Cliffs at a coast stay low.
- The builder reads the height of a mountain from its outline. A flat hill becomes too high.
- Most houses come from a small set of parts. The builder takes their position, size, colors and kind of roof from the
  picture. The roof is steep or flat.
- A forest gets its place, its kind of tree and the height of its trees from the picture. The single trees are new.
- Only the browser that owns the world can open the place.
- One backend builds one place at a time.
- The Modal deployment does not build places. Use the Docker stack or a local backend.

## How it works

The builder is the Python package `apps/modal-backend/city`. It runs as its own process: `python -m city <folder>`.
Each step writes a file. A second run does only the steps that have no file.

| Step | What it does | Model |
| --- | --- | --- |
| View | Looks at the picture, and paints a map as a landscape | Gemini 3.7 Flash, Nano Banana 3 |
| Read | Lists the special buildings, walls, gates, boats, mountains and districts, and gives names to people and streets | Claude Opus 5.6 |
| Areas | Paints water, streets, houses, gardens and forests in flat colors | Nano Banana 3 |
| Clean | Removes letters from the picture | Nano Banana 3 |
| Cut out | Cuts out each special building | SAM 3.1 |
| Houses | Finds the outline of each house and tree | SAM 3.1 |
| Models | Makes a 3D model of each special building | SAM 3D, Tripo H3.5 |
| Place | Finds the camera of the painter and puts all things where the picture shows them | None |
| Build | Makes the ground, mountains, forests, streets, walls and houses, and packs the files | None |

The page that shows the place is `apps/web/city-engine`. It has no code for a single place. It reads the files of the
place, and it makes the houses, rooms, people, light and sound in the browser.

`apps/modal-backend/providers/city_build.py` starts, stops and reports builds. `apps/web/lib/city-build.ts` asks for
consent, reserves the money, and copies the finished files to the picture store.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `CITY_DAILY_CAP_USD` | `4` | Limit for all builds of one day |
| `CITY_BUILDER` | on | `0` hides the button and refuses new builds |
| `CITY_BUILDS_DIR` | `apps/modal-backend/.city-builds` | Work folder of the backend. Keep it, because it holds the paid answers |

A local backend needs the packages in `apps/modal-backend/requirements-city.txt`. The Docker image has them.

## Test it without keys

`make demo-mock` starts the app without keys. Its builder does the real steps with a small made-up harbor town
(`apps/modal-backend/city/small.py`). The answers of the models are ready, so nothing is sent and nothing costs money.

```bash
cd apps/modal-backend
pytest tests/city tests/test_city_build.py       # the builder: the measures of the small town are known
python -m city.mock .city-builds/small           # makes the small town
pnpm --filter @openflipbook/web test:city        # the page that shows the place
```
