# Landmark Labelling Procedure (Research 43 v2 — World-Agnostic)

Use this procedure to produce landmark boxes for `apps/web/scripts/image-led-v2-sheets.mjs` before running blind `source_identity` judges.

## Rules

1. Supply the labelling agent with:
   - The original source map image.
   - **ALL** named landmark source crops from `manifest.references` (with one-line descriptions and map lettering removed or ignored). Never pass only the target crop: an agent given one crop tends to misidentify another building as that crop (Research 42).
   - Each candidate still overlaid with a labelled 100 px coordinate grid.
2. For each candidate still and each landmark in `manifest.references` (plus any salient context features such as plazas, fountains, wells, bridges, or shoreline edges):
   - Compare against **ALL** source crops before naming it.
   - State which crop it matches (`matches_crop`) and what rules out the other crops (`rules_out_others`). Never assume the largest or nearest building is a given landmark.
   - Record the pixel bounding box `[left, top, right, bottom]`, which edges clip (`left`, `right`, `top`, `bottom`, or `none`), and a confidence score in `[0, 1]`.

## Output JSON Shape

```json
{
  "position-1": {
    "<landmark-id>": {
      "visible": true,
      "box": [120, 180, 540, 720],
      "clipped": "none",
      "matches_crop": "<reference id>",
      "rules_out_others": "Distinct roof silhouette and facade openings exclude all other reference crops.",
      "confidence": 0.92
    }
  }
}
```

## Generating Comparison Sheets

```bash
node --import tsx apps/web/scripts/image-led-v2-sheets.mjs \
  --manifest <manifest.json> \
  --asset-root <trusted-asset-root> \
  --labels <labels.json> \
  --out <output-dir>
```

Each emitted PNG shows, left to right:
1. `SOURCE <landmark>` (the original map crop)
2. `PREDECESSOR` (the grey-padded predecessor window, when position > 1)
3. `CANDIDATE` (the grey-padded candidate window)

Outside-frame pixels are padded with flat neutral grey (`rgb(128,128,128)`) so landmarks leaving the frame are visually obvious instead of hidden by an inward-shifted crop.
