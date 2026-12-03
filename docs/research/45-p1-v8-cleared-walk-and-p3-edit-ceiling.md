# Research 45: Cleared P1-v8 Walk and the Full-Frame Edit Ceiling at P3

## Summary

Continuation Envelope 2 spent $2.47 against a $2.50 hard cap. This run resolved the Lantern Forge fixture omission from Research 44. It also certified an upgraded street-level walk (`P1-v8` to `P2-v8` plus a 25-frame H.264 MP4 leg at $0 per leg).

This run also tested `P2-v8` to `P3` continuation across four bounded passes (`P3-v8a` through `P3-v8d`). Fixing `P1` first broke the Forge lantern SOURCE-vs-PREDECESSOR contradiction from Research 44. However, full-frame image edits without pixel masks hit a clear convergence ceiling when repairing one building while locking three others.

## Spend Ledger (Envelope `continuation-2`)

| Step | Artifact | Model | Cost (USD) | Gate Status |
| :--- | :--- | :--- | ---: | :--- |
| `P1-v6` | Add 4th Forge corner-post lantern | `openai/gpt-image-2.5/sunburst/edit` | $0.35 | `REJECTED` (1/3 identity) |
| `P1-v7` | Restore Forge frieze + Conservatory cupola & post lantern | `openai/gpt-image-2.5/sunburst/edit` | $0.35 | `REJECTED` (1/3 identity) |
| `P1-v8` | Widen Forge front cross-gable corner-to-corner | `openai/gpt-image-2.5/sunburst/edit` | $0.35 | **`CLEARED`** (4/4 unanimous) |
| `Depth-v8` | Monocular depth map for `P1-v8` | `fal-ai/image-preprocessors/depth-anything/v2` | $0.02 | Used for `P2-v8` |
| `P2-v8 + MP4` | `copyFirstWarpSmooth` (`tz=0.055`, 25 frames @ 24 fps) | Local CPU (`ffmpeg`) | $0.00 | **`CLEARED`** (6/6 unanimous) |
| `P3-v8a` | Initial forward step from cleared `P2-v8` | `openai/gpt-image-2.5/sunburst/edit` | $0.35 | `REJECTED` (Route PASS, 0/3 identity) |
| `P3-v8b` | Fix Bookshop sign/barrel, Inn chimney/dormer, Forge #2 & chimney | `openai/gpt-image-2.5/sunburst/edit` | $0.35 | `REJECTED` (Bookshop/Forge/Conservatory 3/3 PASS) |
| `P3-v8c` | Fix Inn left wing + level horizon and leftward pan | `openai/gpt-image-2.5/sunburst/edit` | $0.35 | `REJECTED` (Route PASS, Forge/Conservatory 3/3 PASS) |
| `P3-v8d` | Restore Inn glowing embedded dormer + Bookshop 3 risers | `openai/gpt-image-2.5/sunburst/edit` | $0.35 | `REJECTED` (Conservatory 3/3, Forge 2/3, Inn 1/3) |
| **Total** | **Continuation Envelope 2** | | **$2.47 / $2.50** | **$0.03 remaining** |

## Cleared Deliverables

### 1. Start Still `P1-v8` (`gate-sunburst-v8`)

- **Gate result**: `CLEARED` (`failures: []`, binding `e929cc03433822b4930b2bc0be4a3f16a301e6e0c1e9ff2ab741ea14bcf1138b`).
- **Blind route judge (`b1b62adc`)**: `PASS` with zero issues. Camera sits at street-level eye height inland on wet cobblestones with zero banners and zero harbor intrusion.
- **Blind Research 43 v2 source-identity panel (`ba77fecb`, `368731ea`, `2f5e82d4`)**: 3/3 unanimous `PASS` across all four buildings (12/12 building passes). Two judges reported zero `source_diffs` on every building.
- **Upgrades over `P1-v5`**: All four exact Lantern Forge lanterns appear in their source positions. Lantern Forge has a full-width sweeping front cross-gable. Tideglass Conservatory has a steeper octagonal cupola cap and its freestanding left garden post lantern.

### 2. Walking Sequence `P1-v8` to `P2-v8` (`walk-fantasy-v8-smooth`)

- **Gate result**: `CLEARED` (`failures: []`, binding `cbe58f77e822c2b34c1e07eb4aaccfb360a0b6a9e9f2355a8837a06fea8783ef`).
- **Motion metrics**: 25-frame H.264 MP4 (414 KB, $0/leg), `p1_vs_mp4_first_mad = 0.413`, `p2_vs_mp4_last_mad = 0.349`, `p1_vs_p2_mad = 11.753`, monotonic step MADs `2.08` to `2.19`, zero holes, and zero background fill.
- **Blind identity and temporal judge (`a5317187`)**: 3/3 `PASS` (`position_1_identity`, `position_2_identity`, `temporal_continuity`). Every fixture held rigid across all nine sampled frames.
- **Blind route and motion judge (`2b3b46fa`)**: 3/3 `PASS` (`position_1_route`, `position_2_route`, `motion_quality`). Foreground structures expanded 6.3% to 7.0%, midground structures expanded 3.4% to 4.5%, and distant spires expanded 2.0% to 3.1%. This yields roughly 3x depth-stratified parallax with zero edge tearing.

## Findings from `P3-v8a` through `P3-v8d`

### 1. Fixing `P1` Broke the Forge Lantern Catch-22

In Research 44, `P1-v5` lacked Lantern Forge's second outer-left lantern because the foreground stone well occluded that corner. At `P3`, forward parallax revealed the corner and created an unresolvable conflict between `SOURCE` and `P2`.

`P1-v8` included all four Forge lanterns and `P2-v8` carried them forward. As a result, `P3-v8b` and `P3-v8c` passed Lantern Forge 3/3 unanimously against both `SOURCE` and `P2`. Every individual building and the route check passed at `P3` in at least one pass:

| Pass | Route Judge | Bookshop (3-judge) | Glossroot Inn (3-judge) | Lantern Forge (3-judge) | Conservatory (3-judge) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `P3-v8a` | `PASS` | 0/3 | 1/3 | 0/3 | **3/3** |
| `P3-v8b` | `FAIL` (pan/pitch) | **3/3** | 1/3 | **3/3** | **3/3** |
| `P3-v8c` | **`PASS`** | 1/3 | 0/3 | **3/3** | **3/3** |
| `P3-v8d` | `FAIL` (yaw) | 0/3 | 1/3 | 2/3 | **3/3** |

### 2. Full-Frame Edits Hit a Convergence Ceiling on Multi-Building Continuity

`openai/gpt-image-2.5/sunburst/edit` re-decodes the full 1536x864 canvas on every call. It does not accept a binary edit mask to freeze pixels outside a target region.

This caused repeated cross-building regressions at `P3`:

1. `P3-v8b` cleared Bookshop (3/3), Forge (3/3), and Conservatory (3/3) simultaneously, leaving only Glossroot Inn's upper-left window and mild framing drift.
2. `P3-v8c` fixed the route framing (`PASS`) and held Forge (3/3) and Conservatory (3/3), but darkened Glossroot Inn's left dormer window and stretched Bookshop's upper frieze.
3. `P3-v8d` restored Glossroot Inn's glowing left dormer window (1/3 PASS on Inn). However, it added a third-story window sliver on Bookshop and drifted camera yaw by 3.5 degrees.

### 3. Next Architectural Step for `P3+`

Do not run more unmasked full-frame Sunburst edit loops for multi-building `P3+` keyframes. Instead, adopt one of two concrete engineering unlocks:

1. **Mask-constrained regional inpainting**: Lock passing buildings (`Bookshop`, `Forge`, `Conservatory`) with hard pixel masks. Inpaint only the failing region.
2. **Camera-conditioned multi-view synthesis or 3DGS refinement**: Drive each step with explicit camera extrinsics so pitch and yaw stay fixed.
