# Research Note 46: Regional Mask-Lock Compositing and Cleared Four-Position Walk

Date: 2026-12-03
Branch: `feat/image-led-regional-mask-lock`
Envelope: `regional-mask-3` ($0.67 total spend across all image and depth calls)

## Summary

Full-frame image editing models could not clear position 3 (`P3`) in Research Note 45. Each full-frame retry repaired one building and broke another building or moved the camera.

We implemented deterministic regional mask-lock compositing in `apps/web/lib/image-led-regional-lock.ts` and allowlisted `fal-ai/flux-pro/v1/fill` in both web profiles and the Modal backend. We combined this hard pixel lock with scaled copy-first landmark patches and targeted masked repairs.

This pipeline cleared a three-position walking sequence (`P1 -> P2 -> P3`, `gate-fantasy-p3-v16`) under Research 43 v2 and Research 40 blind review with zero failures. We then rendered a deterministic `$0/leg` smooth motion clip from `P3` to `P4` with one `$0.02` Depth Anything V2 map. That four-position walk (`walk-fantasy-p3-p4-smooth`) also cleared independent blind review.

## Architecture Changes

### 1. Deterministic Regional Pixel-Lock Library

We added `apps/web/lib/image-led-regional-lock.ts` with unit tests in `apps/web/lib/image-led-regional-lock.test.ts`.

1. `buildRegionalRepairMask` creates a single-channel binary mask (`255` editable, `0` locked). It subtracts all locked landmark rectangles plus a safety margin from the editable boxes.
2. `compositeRegionalRepair` copies every pixel where `mask === 0` directly from the base RGB buffer. It applies inward-only feathering strictly inside the editable region.
3. `compositeRegionalRepair` returns cryptographic provenance hashes (`mask_sha256`, `locked_region_sha256`, `output_sha256`) and counts outside-mask pixel changes (`changed_outside_mask: 0`).
4. `verifyLockedPixelsUnchanged` checks any candidate buffer against the base buffer and mask. It flags any single-level RGB drift outside the mask.

### 2. Allowlisted Masked Inpaint Provider

We allowlisted `fal-ai/flux-pro/v1/fill` in `apps/web/lib/image-led-walk.ts`, `apps/web/lib/image-led-walk-profiles.ts`, and `apps/modal-backend/providers/image_led_walk.py`.

1. Both TypeScript and Python schemas mark `fal-ai/flux-pro/v1/fill` with `mask: true` and `requires_repair_mask: true`.
2. Submitting this model without a hash-bound repair mask raises a validation error before any provider upload occurs.
3. The backend sends a singular `image_url`, a singular `mask_url`, and a descriptive prompt matching `providers/inpaint.py`.
4. Even masked diffusion models introduce VAE encode-decode drift outside the mask (`provider_max_diff_outside_mask = 74` to `98` in our trials). Deterministic post-compositing with `compositeRegionalRepair` enforces `enforced_changed_outside_mask = 0`.

## Experimental Progression (`regional-mask-3`)

All rejected candidates remain preserved on disk and recorded in their respective `image-led-review-index.jsonl` files.

| Candidate | Cost | Technique | Blind Judge Outcome | Finding |
| --- | ---: | --- | --- | --- |
| `P3-v9` | $0.15 | 3x `flux-pro/v1/fill` + hard lock | `REJECTED` | Right half (Forge, Conservatory, Route) stayed bit-identical; single-image fill invented Inn chimney colors. |
| `P3-v9b` | $0.35 | Sunburst edit locked to Inn roof box | `REJECTED` | Hard pixel lock preserved Forge, Conservatory, and Route; Inn roof still differed from source. |
| `P3-v10` / `P3-v11` | $0.00 | Scaled copy-first `P2` Bookshop (`1.24x`) and Inn roof (`1.095x`) on byte-locked `P3-v8c` | `REJECTED` | Route, Bookshop, Forge, and Conservatory passed 3/3. Exposed the second occlusion Catch-22: Inn upper-left window was missing in `P1-v8`/`P2-v8`. |
| `P1-v9` + `P3-v12` | $0.10 | 2x byte-locked `flux-pro/v1/fill` adding Inn upper-left glowing window to both `P1` and `P3` | `REJECTED` | Broke the second Catch-22. Judge 1 returned `PASS` across all 4 buildings. Judges 2 and 3 flagged faint Inn shed roof vent. |
| `P3-v13` | $0.05 | `flux-pro/v1/fill` on Inn shed vent (`[344,136,432,214]`) | `REJECTED` | Fill painted a glowing triangular gable instead of a dark unlit shed vent. |
| `P3-v14` | $0.00 | Copied `P3-v8c` dark unlit shed vent (`64x60 px`) onto `P3-v12` | `REJECTED` | Route `PASS`, Identity 2/3 `PASS`. Judge 1 missed the low-contrast shed vent. |
| `P3-v15` | $0.00 | Contrast lift on Inn shed vent cap/shadow + window seam feather (`0.229%` of frame) | `REJECTED` | Route `PASS`, Identity Judge 2 `PASS`. Judge 3 returned `source_diffs: []` on all 4 buildings and flagged that `P2` lacked the crisp dark vent. |
| **`gate-fantasy-p3-v16`** (`P1-v10 -> P2-v10 -> P3-v15`) | **$0.00** | Copied matching dark unlit shed vent (`0.182%` of frame) onto `P1-v9`, warped `P2-v10` via `copyFirstWarpSmooth` (0 holes), paired with `P3-v15` | **`CLEARED`** | **3/3 unanimous blind `PASS`** (Route `6f5d63a9`, Identity v2 #1 `39363f8f`, Identity v2 #2 `265dc08c`). `failures: []`. |
| **`walk-fantasy-p3-p4-smooth`** (`P1 -> P4` + MP4) | **$0.02** | Depth Anything V2 on cleared `P3-v15` + 25-frame `copyFirstWarpSmooth` H.264 MP4 (`tz = 0.055`, `$0/leg`) | **`CLEARED`** | **2/2 unanimous blind `PASS`** (Identity & Temporal `bee738d4`, Route & Motion `a5c6fc64`). Zero holes, tears, or flicker. |

Total spend in envelope `regional-mask-3` is **$0.67**.

## Gate-Cleared Artifacts and Hashes

### 1. Three-Position Walk (`gate-fantasy-p3-v16`)

- Status: `CLEARED` (`failures: []`)
- Binding SHA-256: `f8407ba36edd3d797c8bdb5b82c30ca2cc20971a23a6b6b3ffed3cab41e8516a`
- Position 1 (`P1.png`): `0a10e75c1d61` (`2,317,295` bytes)
- Position 2 (`P2.png`): `67a965bd48f6` (`3,436,235` bytes)
- Position 3 (`P3.png`): `431becf98620` (`2,461,841` bytes)
- Independent blind judges: `6f5d63a9` (`route_context`), `39363f8f` (`source_identity` v2), `265dc08c` (`source_identity` v2)

### 2. Four-Position Walk and Smooth `P3 -> P4` Motion (`walk-fantasy-p3-p4-smooth`)

- Status: `CLEARED` (`failures: []`)
- Binding SHA-256: `1b3622aedb7c8c0e0552c11f61674d8f91180bb20c5b3892fd12b340225f1bca`
- Position 4 (`P4.png`): `23d81093339b` (`3,519,638` bytes, `0` warp holes, `0` background ring fills)
- Smooth MP4 (`leg-p3-p4-smooth.mp4`): `792b13785677` (`487,776` bytes, 25 frames at 24 fps, H.264 `yuv420p`)
- Decoded 9-frame contact sheet (`leg-p3-p4-contact-sheet.png`): `da579f5bcdc7` (`4,015,022` bytes)
- Independent blind judges: `a5c6fc64` (`route_context` + motion), `bee738d4` (`source_identity` + temporal)

## Key Takeaways

1. Hard pixel locking breaks the full-frame edit ceiling. Passing buildings and camera extrinsics stay byte-identical while isolated landmark defects get repaired.
2. Provider-side mask parameters do not stop outside-mask VAE drift. Deterministic client or pipeline post-compositing is mandatory.
3. Single-image inpaint models cannot see multi-image architectural references. For large structural elements already visible in a cleared predecessor, scaled copy-first pixel placement outperforms blind inpainting at `$0.00` cost.
4. Once a keyframe clears the blind gate, a single `$0.02` depth map enables smooth `$0/leg` forward parallax clips with zero temporal popping.
