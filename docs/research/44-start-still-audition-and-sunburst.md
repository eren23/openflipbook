# 44. Start-Still Audition, Surgical Sunburst v5 Clearance, and Anisotropic Smooth Depth-Warp Motion

Date: 2026-12-01  
Budget cap: $5.00  
Actual spend: $3.59 ($1.41 unspent under the Experiment 1 cap)  
Ledger: `apps/web/test-results/exp1-start-audition/ledger.jsonl` (gitignored, privately staged)

## 1. Goal

Research 43 proved that a strict source-first visual judge catches architectural redesigns that earlier reviews missed.
Before any multi-step walk spend, we ran Experiment 1.
Experiment 1 tested whether wired image-edit models can produce a street-level start still that clears both blind `route_context` and Research 43 v2 `source_identity` judging.
It also tested deterministic local depth-warp motion ($0 per leg) on real Depth Anything V2 depth maps.

## 2. Batch 1: Four-Model Audition Grid ($1.80)

All eight calls conditioned on `original-map.jpg` (`sha256: 63f3112a...`) and the four whole-building source crops (`Bookshop`, `Inn`, `Forge`, `Conservatory`).

| Model | `descA_oblique` | `descB_aligned` | Camera Result | Cost |
|---|---|---|---|---|
| `fal-ai/nano-banana-pro/edit` | `nanopro_descA_oblique.png` | `nanopro_descB_aligned.png` | Stayed aerial (banners removed only) | $0.40 |
| `blackforestlabs/flux-3/edit-image` | `flux3_descA_oblique.png` | `flux3_descB_aligned.png` | Stayed aerial (banners removed only) | $0.40 |
| `bytedance/seedream/v5/pro/edit` | `seedream5_descA_oblique.png` | `seedream5_descB_aligned.png` | Stayed aerial (banners removed only) | $0.30 |
| `openai/gpt-image-2.5/sunburst/edit` | `sunburst_descA_oblique.png` | `sunburst_descB_aligned.png` | Dropped camera to street level, zero banners | $0.70 |

**Finding 1.** Among all four wired image-edit models, only `openai/gpt-image-2.5/sunburst/edit` changes an oblique illustrated map into a street-level view.
NanoPro, FLUX 3, and Seedream 5 Pro stayed aerial on 6 of 6 calls.

Blind review of `sunburst_descB_aligned.png` (`gate-sunburst-b`, binding `61a836e7...`) returned `REJECTED`:
- `route_context`: `FAIL` (the Glossroot Inn terrace rose into a tall retaining wall and hid the front steps).
- `source_identity` v2 (3 blind judges): `UNCERTAIN`, `FAIL`, `FAIL` (all three flagged the flattened Conservatory entrance pediment).

## 3. Targeted Iterations and Surgical Refinement ($1.40)

Each step targeted the exact defects caught by blind judges on the previous pass.

| Iteration | Spend | `route_context` | Bookshop (v2) | Inn (v2) | Forge (v2) | Conservatory (v2) | Gate Status |
|---|---|---|---|---|---|---|---|
| `v2` (`sunburst_fantasy_v2_precise.png`) | $0.35 | FAIL (pulled back over harbor) | 1/3 PASS | 2/3 PASS | **3/3 PASS** | 0/3 (curved dome) | `REJECTED` |
| `v3` (`sunburst_fantasy_v3_streetlevel.png`) | $0.35 | **PASS** | 0/3 (extra right lantern) | **3/3 PASS** | 0/3 (3 vs 4 lanterns) | 0/3 (curved dome) | `REJECTED` |
| `v4` (`sunburst_fantasy_v4_surgical.png`) | $0.35 | **PASS** | **3/3 PASS** | **3/3 PASS** | 2/3 PASS | 0/3 (cupola stretched too tall) | `REJECTED` |
| **`v5` (`sunburst_fantasy_v5_conservatory.png`)** | **$0.35** | **PASS** | **3/3 PASS** | **3/3 PASS** | **3/3 PASS** | **3/3 PASS** | **`CLEARED`** |

**Finding 2 (Behind-Camera Prompt Trap).** Naming map features that sit behind or directly under the starting point (harbor water, pier, sailboat) pushes Sunburst backward into an elevated ~3 m diorama view.
Removing behind-camera features cleared blind `route_context` (`PASS`) in v3, v4, and v5.

**Finding 3 (Two-Stage Surgical Refinement Breaks the Single-Shot Ceiling).** Single-shot whole-scene prompts cleared one or two buildings at a time while dropping lanterns or curving glass roofs elsewhere.
Starting from v3 (passing `route_context` and 3/3 Inn), surgical edit v4 cleared Bookshop 3/3, Inn 3/3, and Forge 2/3, leaving only Conservatory over-stretched.
Surgical edit v5 conditioned only on v4 plus `source-building-4-Conservatory.png` and fixed Conservatory proportions without disturbing any passing landmark.
All four independent blind judges (1 `route_context` + 3 Research 43 v2 `source_identity`) returned unanimous `PASS` (`12/12` building passes).
`image-led-preview-gate.mjs` certified `gate-sunburst-v5` as **`CLEARED`** (`failures: []`, binding `46553606...`, `P1.png` SHA `894489a6...`).

## 4. Depth-Warp Motion Progression Across Three Kernels ($0.37 on Fishing Village)

We tested a non-fantasy coastal map (`fishing_village.jpg`, zero fantasy terms) with Sunburst (`$0.35`) and `fal-ai/image-preprocessors/depth-anything/v2` (`$0.02`).
We then benchmarked three local copy-first warp kernels ($0 per leg) on `sunburst_nonfantasy_village.png` + `nonfantasy_village_depth.png`, judging every run with two independent blind visual judges on `P2` and the decoded 9-frame MP4 contact sheet.

| Kernel | Step `tz` | Holes | Honest `bgFilled` | Blind Judge Findings |
|---|---|---|---|---|
| `copy-first-warp-v1` (4-pass `Math.min` nearest dilation) | 0.10 | 0 | 546 (0.041%, under-counted) | **FAIL**: shredded masts, cyan water smeared across bollard caps, streaked pier pilings. |
| `copy-first-warp-v2` (1-pass depth-aware crack close + background-only ring fill) | 0.08 | 0 | 33,022 (2.488%, honest) | **FAIL**: exposed Depth Anything V2's physical floor (blurred 3-6 px depth skirts around bollards and thin masts assigned sky depth). |
| `copy-first-warp-smooth-v1` isotropic (`r = 17 px`) | 0.06 | 0 | 0 | **Zero tears, zero mast shredding, zero halos**, but ~9-10 px C-bowing on rigid foreground stall post and chimney lean. |
| `copy-first-warp-smooth-v1` anisotropic (`rx = 22 px`, `ry = 138 px`) | 0.045 | 0 | 0 | **Zero tears, zero mast shredding, zero C-bowing**, chimney upright (`-0.8°`), lighthouse upright (`0.0°`), `temporal_continuity: PASS` (only flagged 11 px top headroom on P1 lighthouse spire). |

**Finding 4 (Why Anisotropic Continuous Depth-Field Warping Wins on Monocular Depth).** Forward-splat DIBR (`v1` and `v2`) assumes razor-sharp depth silhouettes.
Depth Anything V2 produces blurred silhouette skirts and assigns sky depth to thin 2 px lines, so forward splatting always shreds thin structures and floats ghost halos over bollards.
Vertical-coherent anisotropic smoothing (`ry > rx`) removes discontinuity tearing and keeps vertical architectural lines upright while preserving 2x-4x horizontal foreground-vs-background parallax at $0 per leg.

## 5. Cleared Fantasy Walk Pilot (`walk-fantasy-v5-smooth`, $0.02 Depth + $0/Leg Motion)

We ran one Depth Anything V2 pass (`$0.02`, `fantasy_v5_depth.png`, SHA `ad44fa0d...`) on the cleared `v5` start still (`P1.png`), then generated `P2.png` and a 25-frame, 24 fps silent H.264 MP4 (`leg-p1-p2-smooth.mp4`, 439,011 bytes) using `copyFirstWarpSmooth` (`tz = 0.055`, `yaw = 0`, `pitch = 0`).

Two independent blind judges inspected `original-map.jpg`, all four source crops, `P1.png`, `P2.png`, and the decoded 9-frame MP4 contact sheet:
- **Blind Identity and Temporal Judge (`6ad9f73e`)**: `position_1_identity: PASS`, `position_2_identity: PASS`, `temporal_continuity: PASS`. All 9 visible lanterns, both hanging signs, doors, windows, stone well, Conservatory cupola/mullions, Inn terrace piers, and Forge hearth stayed rigid with zero morphing, tearing, or flickering.
- **Blind Route and Motion Judge (`95985738`)**: `position_1_route: PASS`, `position_2_route: PASS`, `motion_quality: PASS`. Measured 3x-4x depth-stratified forward parallax (far spire `+2.22%`, fountain `+3.47%`, mid Inn/Conservatory `+4.84%` to `+5.38%`, near Bookshop/Well/Forge `+7.91%` to `+11.14%`), steady horizon (`dy = 0 ± 1 px`), and strictly monotonic subpixel trajectories across all 9 panels.

`image-led-preview-gate.mjs` certified `walk-fantasy-v5-smooth` (`positions: [1, 2]`, binding `815b37a2...`) as **`CLEARED`** (`failures: []`).
Note for future steps beyond `P2`: Glossroot Inn's stone chimney cap approaches the top border by `P2` (~1-5 px margin), so additional forward continuation steps should use a fresh Sunburst keyframe anchored to `P2` or a slight sky-margin start crop.
