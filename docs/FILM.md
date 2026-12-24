# Make a film of a walk on a map

The film tool makes a short first-person film of a walk through an illustrated map.
You give a map, a route and a few lines of text. The tool runs in the terminal. The app does not use it.

The tool keeps each request, price and review in one private folder.
Two independent reviewers must clear the start picture and the film. A failed review blocks the page.

![The route of the example on the map of Meridian](images/film-route.jpg)

## Before you start

1. Install the workspace dependencies, `ffmpeg` and `ffprobe`.
2. Run `pnpm --filter @openflipbook/web fieldbook:setup` once. It downloads the depth model (about 40 MB).
3. Start MongoDB. The [local stack](DOCKER.md) contains it.
4. Set these variables in your shell. The tool does not read `.env` files.

| Variable | Use |
| --- | --- |
| `FAL_KEY` | The key for fal, the provider of both models. |
| `MONGODB_URI`, `MONGODB_DB` | The database that records the spending. |
| `FILM_LIMIT_USD` | The total that you allow for all films together. The tool has no default. |
| `FILM_LEDGER` | The name of this total. The default is `film:total`. |
| `FILM_REVIEWER` | A command that starts one reviewer. This variable is optional. |

The daily limits of the app also apply: `MOTION_DAILY_CAP_USD` for films and `ILLUSTRATION_DAILY_CAP_USD` for pictures.

## Make a film

Try the first step with [the example](../apps/web/scripts/film/example.json). It is free.
Choose a new folder for each film. Keep the folder out of Git. It holds private pictures and receipts.

```sh
pnpm film new ~/films/bridge apps/web/scripts/film/example.json
pnpm film ~/films/bridge
```

The first command writes the route drawing, the landmark crops and the text for the start picture.
The second command shows the next step at any time. It never sends a request.
Write a file like the example for your own map.

| Step | What it does | Cost |
| --- | --- | --- |
| `price` | Gets the price and checks it against your limit. | Free |
| `buy <quote>` | Sends the request one time. The quote is good for 10 minutes. | See below |
| `get` | Collects the result. Repeat it while the provider works. | Free |
| `use 1` or `use 2` | Chooses one of the two start pictures. | Free |
| `review` | Writes the comparison sheets and the instructions for the reviewers. | Free |
| `gate` | Reads both reports and decides. | Free |
| `depth` | Measures the start picture and shows a rough preview of the film. | Free |
| `approve "<words>"` | Records that the owner allows the film. | Free |
| `check` | Compares all reviewed files with their saved hashes. | Free |

After `approve`, use `price`, `buy`, `get`, `review` and `gate` again for the film.

## Settings

| Field | Meaning |
| --- | --- |
| `map` | The picture of the map: PNG, JPEG or WebP. Paths start at the folder of the settings file. |
| `after` | The folder of an earlier film. Use it in place of `map` to continue a walk. |
| `pixels`, `labels` | Two to six stops with their position on the map and one label for each stop. |
| `camera_plan` | A file from [the planner](OFFLINE_MAP_WALK.md). It gives the stops. It also gives the landmarks if `references` is empty. |
| `references` | One to eight landmarks. Mark each whole building on the map with a rectangle. |
| `view` | What a person sees at the first stop. |
| `rules` | Facts that the map does not show clearly. The picture model and the reviewers get them. |
| `picture` | Your own start picture. Use a landscape picture in 16:9. Without it, the tool can buy one. |
| `style` | A picture that shows only the paint style. |
| `detail` | The part of the map that the route drawing enlarges. The default is a square around the route. |
| `motion.steps` | One text for each stop. |
| `motion.planned` | Changes that the reviewers must expect. |
| `motion.phone_rotation` | How much of the hand movement stays, from 0 to 1. Use 0.35 for a calm film. |

The tool writes the motion settings to `motion.json`. Each change of this file needs a new `approve` before the film goes to the provider.
It does not need a new review of the start picture. The approved film keeps its own copy of the settings.

## Check the depth before you pay

The film model follows the depth of the start picture. Parts that only seem to touch can move apart in the film.
In one of our films, a hand slid off a rail because the rail was twice as far away as the hand.

1. Find the point where the two edges of the way meet in the start picture.
2. Write its position to `motion.json`: `"lens": { "meets": [672, 400] }`.
3. Write the parts that touch: `"parts": { "hand": [836, 402], "rail": [805, 408] }, "contacts": [["hand", "rail"]]`.
4. Run `pnpm film <folder> depth`.
5. Copy `nearest` and the first view to `motion.json`.
6. Look at `depth-preview.jpg`. The film model must invent the grey areas.

The first view uses this form: `"looks": [{ "yaw_degrees": 0, "pitch_degrees": 7 }, …]`. Give one entry for each stop.
Repair the start picture if the tool warns about a contact. These numbers are estimates from one picture.

## Reviews

A reviewer is a person or an agent who can look at pictures. The two reviewers must not talk to each other.
`review` prints one request for each reviewer. Set `FILM_REVIEWER` to start both automatically.
The tool starts the command two times in the film folder and sends one request to its standard input.
The command does not get `FAL_KEY` or `MONGODB_URI`, so a reviewer cannot spend money.

| Reviewer | Question |
| --- | --- |
| `source_identity` | Is each building the building on the map, in all frames? |
| `route_context` | Do the start, the turns, the places and the pace follow the route? |

A failure, a doubt or a missing report rejects the picture or the film.

- After a rejected start picture, copy `s1-inputs.json` to `s2-inputs.json`. Then change its text or add your own `s2.png`.
- A rejected film stays private. The money is spent.
- The owner can still accept a rejected film with `accept "<words>"`. The film stays out of the page. A next film can continue from it.

## Show or continue a film

This command writes one page with one cleared film or more films in a row:

```sh
pnpm film page ~/films/page bridge=~/films/bridge square=~/films/square
```

For a next film, set `after` to the folder of the last film. The new film starts with the exact last frame.
Its first stop must be the last stop of the film before it. Its first part must keep the last direction.
For a camera plan, open `map.png` from the folder of the last film in the planner.

## Cost

- A request for a start picture reserves $0.15. It returns two pictures.
- A film costs $0.08 for each second. Each part of the route takes 3 seconds. A film with three stops costs $0.48.
- The tool stops when the provider changes its price.
- The tool sends each request one time.

## If something goes wrong

| Message | What to do |
| --- | --- |
| The provider refused the request. | It costs nothing, and the tool gives the reserved amount back. Repair the cause, for example the balance of your account. Then use `price` and `buy` again. |
| The answer of the provider is missing. | The request can exist. Look for it in the request list of your fal account. Then use `get <number>` with its number. |
| The provider could not finish this request. | The reserved amount stays in the total. For a picture, copy `s1-inputs.json` to `s2-inputs.json`. For a film, make a new folder with the cleared start picture as `picture`. Change a line of the text, because the tool sends each request one time. |
| The name of a report and a mistake | Repair this report and use `gate` again. You can also delete the reports of this reviewer and use `review`. It starts only the missing reviewer. |
| A file with the ending `.lock` exists. | A step stopped while it saved a decision. Make sure that no other step runs. Then delete this file and use `gate` again. |

The tool never sends a request again when its answer is missing. If the list does not show the request after ten minutes, do these steps:

1. Delete `s1-claim.json` for a picture or `route-phone-claim.json` for a film.
2. Use `price` and `buy` again.
3. If the tool says that the request was already sent, change a line of its text and start again with step 2. A film also needs a new `approve`.

The reserved amount of the missing request stays in the total.

## Limits

- A film has 3 to 15 seconds. Each stop must stay within 90 degrees of the first direction.
- All directions are directions on the drawing. The tool does not measure streets, distances or a real camera.
- The walk comes from one recorded phone. See [its source and license](../apps/web/scripts/film/phone-walk.md).
- Expect rejected films. The film model can invent windows, doors and people.
