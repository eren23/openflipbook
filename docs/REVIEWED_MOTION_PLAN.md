# Compare two ways to animate a street walk

Use the offline planner to compare two inputs before you order a video.
One input uses the first and last paintings. The other includes each intermediate painting in route order.
Both use the same prompt, duration, resolution and endpoints.

To place viewpoints on the source map first, open the [offline camera planner](OFFLINE_MAP_WALK.md).

## Prepare the route

1. Choose a route with three to ten PNG paintings. Use the same map, path and landmark references throughout.
2. Use the `v2-source-first` review protocol. Register both independent reports for each prefix of the route.
3. Check that the selected landmark has a passing verdict and a comparison sheet at each position.
4. Keep the route drawing, source files, requests and review journal under the asset directory.

Each continuation must identify the preceding review in `route.continuation.ledger`.
Use the previous painting as the first entry in `conditioning`.
For a repair, supply the repair target first and the previous painting second.
Link `route.continuation.repair` to the review that rejected that target at the same route position.
The request record lists each PNG reference without its extension.
The planner checks this order against the files and hashes in the review.

## Create the plan

Run this command from the repository root. Replace the three example arguments with the asset directory,
the final review file relative to that directory, and the landmark ID.

```sh
node --import tsx apps/web/scripts/plan-atlas-motion.mjs ./assets final.reviewed.json gate
```

The command prints a JSON plan. It makes no network requests and reserves no funds.
The plan contains the map hash, normalized positions, review hashes, fixed controls and two variants.
It omits the image data and local file paths.

Compare `body_sha256` to check the exact request. Compare `input_sha256` to check the request together with its route and reviews.
A new review journal changes the input hash even if the paintings stay the same.

If a check fails, correct the source or review record and run the command again.
A plan grants no permission to submit a job or show a video.
