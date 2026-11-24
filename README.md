# Plundertectonics — Live Rendering

A browser app (Babylon.js) for viewing and rendering the Plundertectonics building in Yiwu, China.

## Run it locally
Open this folder in VS Code and click **Go Live** (Live Server). Opening `index.html` directly from disk will not load the models.

## Publish
Commit and push with GitHub Desktop. With GitHub Pages turned on (Settings → Pages → deploy from `main`), the app is at
`https://<your-username>.github.io/<repo-name>/`.

## Folders
| Folder | Contents |
|---|---|
| `models/` | Exported geometry: one `.glb` per part, plus `.json`/`.bin` for repeated blocks, and `manifest.json` |
| `textures/` | Photo textures (one subfolder per material) and the sky HDRI |
| `js/materials.js` | The material library: colours, roughness, tiling, texture files |
| `tools/export_rhino.py` | Rhino exporter used to make `models/` |

## Updating the model
1. In Rhino, keep layer names the same (the exporter maps layers to materials by name).
2. Run `tools/export_rhino.py`, then `export_part(...)` for each part and `write_manifest()`.
3. Commit and push. The manifest's version number makes browsers load the new files.

## Layer → material
| Material | Layers |
|---|---|
| Green glass | `Layer 06::glass::*` (inside the facade blocks) |
| Light aluminum | X / Y / Z mullions, building columns, `Site Plan::Building` |
| Red LED (toggle) | `Layer 06::led` |
| Dark aluminum | Dougong Trellis: Arms, Beams, Ang |
| Black walnut | Dougong Trellis: Cap Blocks, Columns |
| Off-white paint | floorplate, core |
| Pea gravel | `Courts` and all sublayers |
| Black tezontle | stairs (retaining wall skipped for now) |
| Grass | `SiteTOPO` |
| Concrete | `Site Plan::Sidewalk`, `Site Plan` (lane dividers) |

Skipped on export: curves, the `clips` layer, the retaining wall, and objects hidden individually in Rhino.
