# Walk in a place

Play can build a 3D place from one of its own pictures. You can walk in this place. From far away the place looks like
the picture, and each building stands where the picture shows it.

## Use it

1. Type a place in Play, for example "a desert city". The app shows a map from straight above first, and then the picture.
2. Select **Walk in this place** above the picture. The app shows the usual price and the maximum price.
3. Select **Build it**. A place that you typed takes about one minute. Another picture takes 8 to 15 minutes. You can use
   Play or close the tab during the build.
4. Select **Walk in this place** again.

To fly to one place, right-click it in the picture and select **Fly there**. This works for each point of the picture
after the build.

The place shows the picture first. Click a building to land in front of it, or select **Walk**.

| Key | Action |
| --- | --- |
| W A S D or arrows | Walk |
| Drag | Look around |
| Shift | Run |
| Draw a line between two places in the picture | A golden line shows the way along the streets. You land at the first place and walk to the second. Hold Shift to go faster |
| F | Walk without your help |
| V | Rise and fly over the place, or land |
| M | Map |
| P | Go back to the picture |
| T | Hold it to let the time run. A day takes 48 seconds then |
| Z | Change the weather: the usual weather of the hour, clear, clouds, rain or smog. Over white land the rain falls as snow |
| N | Sound on or off |
| R | Record what you see. Press it again to stop. The browser saves a video file with sound. This is free |
| H | Hide or show the list of keys |

In a place that you typed, the special buildings follow the words of the plan and the painting. They have real windows
that light up in the evening, and round tops on their doors where the painter shows them. A tower with battlements has
teeth, a market has open stalls with goods, and a golden statue shines. A lamp is a lantern, and a forge has a fire.

To go into a building, walk up to its door. Each house has rooms. Behind the door of a special building is a hall that
fits it, for example a throne room in a castle or millstones in a mill. People work and eat there during the day.
The plan of a place also has the trades of its shops and what its people say. Look at somebody near you, and they
tell you something: a sentence of the plan, or where they work and where they go next.

## Paint what you see

1. Walk to a view that you like.
2. Select **Paint this view**. The button shows the usual price, about $0.08. The maximum is $0.20, if the painter needs a
   second try.
3. Walk on while the painter works. The page tells you when the paint is on the walls.

The painter gets your view and paints exactly these walls. The app compares the painting with the 3D place. It refuses a
painting that moved a wall. Then nothing changes, and the page tells you why.

The paint stays on the walls. You see it from each side, and also when you open the place again. A painted door keeps its
paint when it opens. The painting is also a
new page in Play, one step below the picture.

**Take the last paint off** removes the newest paint from the walls. The page in Play stays, and you do not get money back.

Only the browser that owns the world shows these buttons. The app paints one view of a place at a time.

## Make a film of a walk

1. Select **Draw a line to make a film**. It takes you back to the picture, like **P**. Draw a line between two places.
2. Select **Make it a film**. The button shows the usual price, about $1.60. The maximum is $2.00, if the pictures of the
   film need a second try.
3. Stay in this tab for about 10 seconds. The app goes the way again and takes 385 pictures. You cannot walk during this
   time.
4. Walk on while the app makes the film. This takes a few minutes. You can also close the tab and open the place again
   later. The app does not order the film twice.

The film opens over the walk when it is ready. You can save the file or open its page in Play, one step below the
picture. **Show the film** opens the last film again.

The film has 5.3 seconds with 60 pictures per second. It shows the whole way, or the last 45 meters of a longer way. It goes at an even speed and ends
with a look at the goal. A way of less than 8 meters gets no film.

The app makes the film in five steps:

1. It joins the pictures of the walk to two silent guide films. Both start at the middle picture. One guide goes back to
   the start of the walk, and the other guide goes on to the end. The guides are gray and show only shapes and movement,
   because the video model copies each color and surface that it sees there.
2. A language model looks at the first, the middle and the last picture. It writes what is there.
3. An image model paints these three pictures like photos. Each later photo gets the look of the earlier ones. The
   language model compares each photo with the 3D place. If something is gone, new or moved, the app orders one more photo
   and takes the better one.
4. A video model makes both halves at the same time. It takes the look from the photos, and the camera and the buildings
   from the guides. The model holds only the look of the photo that it starts from. For this reason, both halves start in
   the middle, where no part of the walk is far away. The model chooses the colors of a thing that no photo shows.
5. The app turns the first half around and joins both halves to one film. It leaves out the last half second of each half.
   There the model changes over to the photo of that end, and a thing of another size fades like a ghost.

If a step needs too much time, the page shows **Go on with the film**. The app then fetches what is ready and does not pay
for it again. Only the browser that owns the world can make a film, one at a time for each place.

## A typed place has a plan first

The app does not let a painter invent the place. It works in this order:

1. **Plan.** A language model writes the place as numbers in meters: land, water, hills, walls, streets, squares and
   districts, and each special building with its position, size and height. Then it says in words what each part of the
   building is. A painter believes words more than a drawing, so the words name only parts that the plan has.
2. **Check.** The app moves buildings out of the water, away from streets and away from each other. It connects each
   special building to a street.
3. **Map from above.** The app draws the plan from straight above. You see this map while the painter works.
4. **Drawing.** The app draws the same plan at an angle, with each house, tree and wall.
5. **Painting.** An image model paints over this drawing. It must keep the parts of each building. The app compares the painting with the drawing. If things moved,
   the app orders the painting one more time.
6. **Walk.** The 3D place comes from the same plan. So nothing has to be guessed from the picture.

The app also knows each special building in the picture from the plan. It does not have to look for them.

A plan needs the settings of the builder (see below) and the usual picture shape 16:9. The **Fast** preset and an image
model of your own choice have no plan. If a step fails, or if both paintings moved things, the picture still arrives.
Then **Walk in this place** builds the place from the picture, as for all other pictures.

## Price

| Place | Picture | Walk | Maximum for the walk |
| --- | --- | --- | --- |
| Typed, with a plan | about $0.25 | $0.16 | $0.32 |
| Any other picture | the usual price | $1.20 to $1.80 | $2.00 |

The app never spends more than the maximum that it shows. The backend reads the live price before each order. It writes each order to disk before it sends the order. If an answer gets lost, the app counts
that order as paid. **Go on** can send it one more time, but only inside the same maximum.

You can stop a build. **Go on** continues it later. The app keeps the finished steps and does not pay for them again.

`CITY_DAILY_CAP_USD` limits the sum of all builds, painted views and films in one day. The default is $4. The app counts
the maximum of an order while it runs, and the real cost after that.

## Build a finished place again

A place keeps the files of the builder that made it. Each new version of the builder can do more. For example, places
from before December 29, 2026 have no halls behind the doors of their special buildings.

If the builder has changed since it made a place, Play shows **Build again (free)** next to **Walk in this place**. The
builder then works with the saved answers. This takes about a minute. No order can leave the computer.

- A place that was planned from words gets all of it again, also the forms and the paint of its special buildings.
- A place from a picture gets only the last step again: the ground, the houses, the doors and the halls. The models of its
  special buildings stay.

You cannot walk in the place while the builder works. If the build fails or you stop it, the old place opens again.
Painted views stay.

## Which pictures work

This part is about pictures without a plan. The builder needs one whole place, painted from above at an angle. A model looks at the picture first. If the picture is a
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
- On an uploaded map, the 3D models of the large buildings come without doors. The builder looks for the best place: a
  flat wall, a street before it, and space for a room behind it. The page draws the door there. An open pavilion or a
  very small tower gets none.
- A small building that the page makes from parts has simple shapes. If the parts do not agree with the outline in the
  picture, the builder keeps the 3D model.
- Most houses come from a small set of parts. The builder takes their position, size, colors and kind of roof from the
  picture. The roof is steep or flat.
- A forest gets its place, its kind of tree and the height of its trees from the picture. The single trees are new.
- Only the browser that owns the world can open the place.
- One backend builds one place at a time.
- The Modal deployment does not build places. Use the Docker stack or a local backend.

## How it works

The builder is the Python package `apps/modal-backend/city`. It runs as its own process: `python -m city <folder>`.
Each step writes a file. A second run does only the steps that have no file. With `--free` it can send no order. A place with a plan needs only one order,
for a larger copy of the painting, and the last step. Another picture needs all steps:

| Step | What it does | Model |
| --- | --- | --- |
| View | Looks at the picture, and paints a map as a landscape | Gemini 3.7 Flash, Nano Banana 3 |
| Read | Lists the special buildings, walls, gates, boats, mountains and districts, gives names to people and streets, and says which trades the shops have and what people say | Claude Opus 5.6 |
| Areas | Paints water, streets, houses, gardens and forests in flat colors | Nano Banana 3 |
| Clean | Removes letters from the picture | Nano Banana 3 |
| Cut out | Cuts out each special building | SAM 3.1 |
| Houses | Finds the outline of each house and tree | SAM 3.1 |
| Models | Makes a 3D model of each special building | SAM 3D, Tripo H3.5 |
| Place | Finds the camera of the painter and puts all things where the picture shows them | None |
| Take apart | Lists the walls, roofs, doors and windows of up to 8 buildings that are small in the painting, or whose 3D model is far from the painted outline. The page builds them from these parts | Claude Sonnet 5.6 |
| Build | Makes the ground, mountains, forests, streets, walls and houses, and packs the files | None |

The page that shows the place is `apps/web/city-engine`. It has no code for a single place. It reads the files of the
place, and it makes the houses, rooms, people, light and sound in the browser.

`apps/modal-backend/providers/planned_place.py` plans and paints a typed place. `python -m city.sketch <folder>` draws the
plan and checks the painting. The plan stays in the work folder of the builder, in `plans/`. The name of its folder is the
SHA-256 of the picture.

`apps/modal-backend/providers/city_build.py` starts, stops and reports builds. `apps/web/lib/city-build.ts` asks for
consent, reserves the money, and copies the finished files to the picture store. `apps/web/lib/city-views.ts` does the same
for a painted view, and `python -m city.plate <folder>` paints and checks it. A film uses the same functions
(`apps/web/lib/city-films.ts`), and `python -m providers.walk_film <folder>` makes it. `apps/web/city-engine/film.mjs` is the
camera of the film.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `CITY_DAILY_CAP_USD` | `4` | Limit for all builds, painted views and films of one day |
| `CITY_BUILDER` | on | `0` hides the buttons and refuses new builds, painted views and films. Typed places get no plan |
| `CITY_BUILDS_DIR` | `apps/modal-backend/.city-builds` | Work folder of the backend. Keep it, because it holds the plans and the paid answers |
| `PLAN_PLACES_FIRST` | on | `false` paints typed places from the text alone |
| `PLACE_PLANNER_MODEL` | `anthropic/claude-sonnet-5.6` | Writes the plan |
| `PLACE_PAINTER_MODEL` | `google/nano-banana-3/edit` | Paints over the drawing |

A local backend needs the packages in `apps/modal-backend/requirements-city.txt`. The Docker image has them.

## Test it without keys

`make demo-mock` starts the app without keys. Type `a small harbor town` in Play. This place has a ready plan
(`apps/modal-backend/city/reed-bank.json`), and its drawing is also the painting. For another picture, the builder does
all steps with a small made-up town (`apps/modal-backend/city/small.py`). The answers of the models are ready, so nothing
is sent and nothing costs money. **Paint this view** also works: a small program draws the brush strokes. The film of
**Make it a film** is the walk itself then.

```bash
cd apps/modal-backend
pytest tests/city tests/test_city_build.py tests/test_planned_place.py   # the measures of both towns are known
python -m city.mock .city-builds/small           # makes the small town
pnpm --filter @openflipbook/web test:city        # the page that shows the place
```
