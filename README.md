# Snapshot

A hockey shooting trainer. You shoot a real puck off a shooting pad at a goalie projected on a tarp.
Two cameras measure where the puck hit and how fast it left your stick, and the goalie tries to stop it.

**Status:** the game and tracker work together on simulated camera footage. They have not been run with
real cameras yet; expect to tune settings with clips from your space.

## Try it now (no hardware)

Needs [Python 3.10+](https://www.python.org/downloads/) and Chrome or Edge.

    pip install -r requirements.txt
    python -m snapshot              # mouse: hold to charge, aim, release
    python -m snapshot synthetic    # simulated camera footage through the real tracker

Move the mouse to the top edge for the menu. Keys: `1` free shoot, `2` 60-second challenge, `G` goalie level,
`D` shot distance, `F` full screen, `E` export CSV, `R` clear stats.

## What to set up

**Cameras: two mono global-shutter USB cameras, 120 fps, without an IR-cut filter** (OV9281 modules are the
usual choice), each with an **850 nm IR-pass filter** on the lens, plus one or two **850 nm IR floodlights**.
The HD70 is a DLP projector that flashes its colours one after another, which would flicker in fast cameras.
Working in infrared avoids that and hides the moving picture from the tracker, while the puck should still show
up black. Buy one camera and check that first.

| Item | Where |
|---|---|
| Tarp camera | Near the ceiling, off to one side, about 11 ft from the tarp, seeing the whole projected image |
| Side camera | Level with the middle of the flight path, about 11 ft to the side and 3 ft up, seeing 3 to 12 ft from the tarp |
| IR floods | Next to the cameras, so the puck's shadow falls behind it |
| Projector | Out of the puck's path, high enough that you don't block it |

**Projector (Optoma HD70):** this design wants an image 8 ft wide by 4.5 ft high with its bottom edge on the
floor. Before mounting anything, move the projector back until the image is 8 ft wide and measure the
distance. It must not be in line with the shot. Any other size works if you enter it below, but narrower than
about 7 ft crops the net.

**Safety:** pucks rebound and miss. Put netting or padding around and above the tarp, guard the cameras and the
projector, and keep people out of the side camera's area. Hang the tarp loose so it swallows the puck.

## Setting up the software

1. Measure the room and edit `config.json`. All distances are in feet.
   - `puck_to_tarp_ft`, `image_width_ft`, `image_height_ft`, `image_bottom_ft` (height of the image's bottom edge)
   - `side_camera_ft`: the side camera's distance from the tarp, height, and distance right of the shooting line
     (negative if it is on the left). This corrects speed on corner shots, so measure it to within a few inches.
   - `view_height_ft`: the viewpoint the picture is drawn from. Leave it at 2 unless the net looks cut off.
2. `python -m snapshot cameras` lists the cameras. Put the right `index` under `tarp` and `side`.
3. **Tarp camera:** take the IR filter off, run `python -m snapshot --no-browser` and open
   `http://localhost:8000/calibration.html` full screen on the projector. In a second terminal run
   `python -m snapshot calibrate tarp`. Refit the filter without moving the camera.
   With the filter on, tape the four image corners and use `calibrate tarp --click` instead.
4. **Side camera:** mark the four `side_marks_ft` points directly above the shooting line (3 and 11 ft from the
   tarp, on the floor and 4 ft up; two upright sticks work). Run `python -m snapshot calibrate side` and click them.
5. `python -m snapshot play`

Recalibrate whenever a camera, the projector or the tarp moves.

## Tuning with real clips

    python -m snapshot record first-test --seconds 20
    python -m snapshot replay first-test

| Problem | Change in `config.json` |
|---|---|
| Shots not detected | Lower `threshold`; add IR light; check the puck is at least 25 pixels in area |
| False shots | Raise `threshold`, or raise `stick_zone_ft` if the stick triggers them |
| Smeared puck | Make `exposure` more negative (Windows) or smaller (Linux), then add IR light |
| "flight time says ... mph" warning | Remeasure `side_camera_ft` and `puck_to_tarp_ft`; recalibrate |

## How scoring works

- The goalie stands exactly at the tarp, life-size, with the goal line 3 ft behind him. Longer shot distances
  move both of them back "into" the picture and give him more time to react.
- Your shot's measured speed sets how long he has. The levels change reaction time, hand and leg speed, how well
  he reads the shot and how well he covers the angle. From 15 ft, a 60 mph shot takes 0.17 s, so even good
  goalies mostly rely on position, as in real life.
- The result uses measured speed and placement, so projector lag never costs you a goal.
- If the side camera misses a shot, placement still counts and the speed shows `--` rather than a guess.

## Code

| Path | Purpose |
|---|---|
| `game/sim.js` | Physics, goalie, scoring |
| `game/goalie.js`, `rink.js`, `main.js` | 3D model, arena, game loop and stats |
| `snapshot/tracking.py` | Finds the puck; works out release, speed and impact |
| `snapshot/synthetic.py` | Simulated camera footage |
| `snapshot/capture.py`, `calibrate.py`, `server.py` | Cameras, calibration, local web server |

Tests: `npm test` and `python -m pytest` (needs `pip install pytest`).
