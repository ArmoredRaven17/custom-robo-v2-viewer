# Custom Robo V2 Viewer

A browser model viewer for Custom Robo V2 (Nintendo 64, Japan): pick a robo body and a gun, bomb, pod and legs, and
see them assembled. It is the Custom Robo N64 Viewer's code (`custom-robo-n64-viewer`) on V2's data: a static page
under `docs/`, three.js vendored, no build step.

## Run
```
python -m http.server 5662 --directory docs
```
then open http://localhost:5662.

## Data
`docs/data` is game-derived and is not in the repository (`.gitignore`). To build it you need your own copy of the ROM
and the extraction tools in the `Custom Robo Extract` folder:

```
python -P tools\n64v2\convert_v2.py     (in the extract folder: ROM -> conv_n64v2)
python -P scripts\build_viewer.py       (here: conv_n64v2 -> docs\data)
```
`CR_CONV_N64V2` overrides where `build_viewer.py` looks for `conv_n64v2`.

## What it shows
- 65 bodies (Deku is hidden), 47 guns, 45 bombs, 49 pods, 24 legs, with the body's face frames and each model's
  colour slots, grouped by the game's 17 body types (the ten of the first game, Strike Vanisher, Burning Beast, the
  illegal bodies and the chick).
- The game's description of each robo and part, in English (my translation) or the original Japanese.
- The customize screen's own ratings (Robo and Parts panels, above the description): bars for robos (defense, endurance, speed,
  air ability) and guns (attack, shot speed, homing, rapid fire, down) with the gun's effective range; words for
  bombs and pods; the robo's style and role; the robo types each set of legs suits.
- Each robo's numbers from its record, recalculated for the equipped legs, and the battle numbers of guns, bombs
  and pods from the weapon records.
- The game's 347 robo motions, posed by the first game's pose builder (`docs/pose.js`). The list shows the motions
  the game assigns to the chosen robo; V2 stores that list per robo.
- Actions (Animation panel; keys Space, F, B, G, C): jump with the body's air dash or air jump, fire the gun, throw
  the bomb, send out the pods, and the body's ground charge attack, driven by the records as in the N64 viewer.

## Known gaps
- No V2 code was read. The file formats are the first game's; the V2 record fields were found by matching them
  against the first game's records, and a few new fields are read by their values only (jump reach, the pods' launch
  headings, the charge attack's wind-up rise). `notes\n64v2.md` in the extract folder says which.
- The pose builder is the first game's. Every body poses sensibly with it, but anything V2 changed is not in.
- Not shown: the air charge attack, stealth air dashes, freeze effects, the pods' wall bounce.
- English names are transliterations or translations of the Japanese ROM text.

The format notes are in the extract folder: `notes\n64v2.md`, on top of `notes\n64-model.md` and `notes\n64-motion.md`.
