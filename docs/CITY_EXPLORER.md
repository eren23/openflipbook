# City explorer

The city explorer shows an illustrated map with landmarks. You can move around the map, zoom, and search for a
landmark. You can open a saved street view and return to the same position on the map.

The explorer is off by default.

## Turn it on

Set `NEXT_PUBLIC_CITY_EXPLORER=1` and build the web app again.

My Worlds then shows a card for each starter city. **Explore Meridian** makes a private copy of the city in your
worlds. The copy is free and uses no model. **Resume Meridian** opens the same copy again.

You can also explore your own worlds. Open a world in Play and select **Explore** next to **atlas**.

## Free and paid actions

| Action | Cost |
| --- | --- |
| Move, zoom, search, open a saved view, mark a place | Free |
| Walk here in 3D, on a map with a finished [3D place](WALKABLE_PLACES.md) | Free |
| Create street view, Create district detail, Enter building | One paid picture and its checks |

The button shows an estimate before you select it. New views need `MODAL_API_URL` and `WORLD_IDENTITY_STRICT=true`.
Without them, the buttons for new views stay disabled.

**Walk here in 3D** replaces **Create street view** on a map with a 3D place. The link opens the place at this landmark.

The app checks each new view before it saves the view. If a view fails the checks, your world does not change. The
provider can still charge for that picture.

You can go back while the app makes a view. The map lists the view when it is ready. Keep the page open until then. The
browser asks before it closes the page.

## Add a city

A city needs one entry in the code and two files.

1. Prepare one PNG map that you have the right to publish.
2. Copy `apps/web/scripts/pack-meridian.ts`. Change the title, the picture size, the checksum of the map and the
   landmarks. Each landmark has an id, a name, a box in picture pixels (left, top, width, height) and a description.
3. Run `pnpm exec tsx scripts/pack-<city>.ts <map.png>` in `apps/web`. The script writes the archive to `starters/`
   and prints its checksum.
4. Make a small picture for the card. Save it as `public/demos/<city>/map.webp`.
5. Add the title, the text, the picture path and the archive checksum to `apps/web/lib/starters.ts`.

Do not change an archive after you publish it. People keep their copy of the first version. Publish a new version as a
new entry.

## Limits

- Only the browser that owns a world can open it in the explorer.
- A landmark position is a position in the picture. It is not a distance or a direction on the ground.
- The Meridian archive contains the map and nine landmarks. It contains no street views.
