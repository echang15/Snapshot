# Snapshot

A hockey shooting trainer. You shoot a real puck off a shooting pad at a goalie projected on a tarp.
A camera measures where the puck hit and how fast it left your stick, and the goalie tries to stop it.
Each player's records are kept.

**Status:** the game and tracker work together on simulated camera footage. They have not been run with
real cameras yet; expect to tune settings with clips from your space.

## Try it now (no hardware)

Needs [Python 3.10+](https://www.python.org/downloads/) and Chrome or Edge.
The arena needs a computer with a real graphics card. On a slow one the picture gets softer to stay smooth.

    pip install -r requirements.txt
    python -m snapshot              # mouse: hold to charge, aim, release
    python -m snapshot synthetic    # simulated camera footage through the real tracker
    python -m snapshot setup        # set up the room and cameras, step by step

Press `Esc` for the menu, or move the mouse to the top edge for the things you change most. Every item shows its key:

| Group | Keys |
|---|---|
| Play | `1` free shoot, `2` 60 seconds, `3` shootout, `4` rush, `D` which side rushes come from, `7` match |
| Practice | `T` practise the corner the last round suggests, `5` targets, `6` quick release, `8` weekly plan, `H` my shots |
| Player | `W` who's shooting, `N` next shooter, `J` fix the last shot, `P` players and records, `V` avatar, `S`/`A` next/previous shooting spot, `G` difficulty |
| Settings | `L` line up the picture, `M` mute, `-`/`+` volume, `K` announcer, `B` picture, `F` full screen, `O` TV monitor, `C` cameras and setup, `E` export every shot as CSV, `R` clear this session's stats (again to undo) |

`Space` gets on with it: starts a rush early, skips a replay or plays again. During a round the number keys ask for a second press before leaving it.

**Pre-game check** (in the menu under Settings, or on the monitor under **Manage → Setup**) shows whether the cameras, calibration, picture, sound and screen are ready.
Then take a test shot: a gold cross shows where the tracker saw it land. Test shots aren't saved.

If a camera stops or slows down, a red message says so on the game and the monitor. A camera that was unplugged is picked up again by itself when it's back.
If it then sees something different, for example because it was knocked, the message says that too. The screen is kept on until an hour after the last shot or key press.

## Shooting spots and modes

You always shoot from the same pad. The picture turns and moves so the net is where it would be from that spot.

| Spot (`S`) | Distance to the net | |
|---|---|---|
| Front of net, slot, high slot | 18, 25, 35 ft | Straight on |
| Front, butterfly | 18 ft | The goalie waits on his knees: the ice is shut, the top is open. For practising high shots |
| Left and right circle | 30 ft | From the faceoff dot; the goalie comes across to face you |
| Left and right point | 65 ft | A teammate screens the goalie, who sees the puck late. Hit the teammate and the shot is blocked |

Free shoot, 60 seconds and targets use the chosen spot.

- **Free skate (`X`):** shoot from anywhere in the attacking end, out to centre ice. Skate with the arrow keys (up is toward the net), or
  click or drag on the rink map, on the game or on the monitor's **Manage** panel. `Space` or the clicker's Next takes you round the usual spots.
  You always face the net and the goalie follows you. The nearest you can get is 18 ft, because the tarp is 15 ft away. There's no score; your shots are saved.

- **Targets (`5`):** ten shots, each at a ring on the net. A hit is 100 points, plus 50 if it also goes in. Rings show up more often
  where you score least.

The two skating modes give you five attempts each:

- **Shootout (`3`):** you start at centre ice and weave in.
- **Rush (`4`):** you come down one wing at full speed and either cut across the front or stay wide.
  `D`, or **Rush from** in the menu, chooses the wing: random, left, right or alternating (left first). It also works during the countdown.

Put a puck on the pad during the countdown, watch the goalie, and shoot once at any moment. He starts well out and backs in,
follows your sideways moves a little late, and opens his legs when he pushes across. An attempt ends about 19 ft
from the net, because the tarp itself is 15 ft away. Goals are shown again in slow motion; `Space` or a click skips the replay.
Shots during a replay aren't counted. Free shoot and the timed rounds (60 seconds, quick release) never stop for a replay by themselves;
`Y` replays the last shot, except while a timed round is running.

- **Quick release (`6`):** ten shots. The edge of the picture is red; when it turns green and beeps, shoot. The faster the puck leaves
  your stick the more points, if it is on net, plus 50 for a goal. Shooting before 0.1 s counts as too soon and after 4 s as too slow. The time is
  worked out from the shot's speed, so with real pucks it is only as good as the calibration and `display_lag_ms`.

## Stickhandling and dekes

With a **stick camera** looking down at the shooting pad, the goalie plays the puck on your stick before you shoot. He shifts with it from side to side,
backs in as it comes closer and comes out as you pull it back. A quick move across (about 8 inches or more) can make him throw himself that way, and shoving the puck at
the net and holding it up can make him drop. How often he bites depends on the difficulty's **Patience**, how soon and how well he recovers on Reactions and Quickness.
Every move he has just seen through makes the next one less likely to work, so one good fake beats constant dangling. If he was fooled, the goal says so.
Shots are also measured from where the puck really left your stick.

Without the camera, try it with the mouse: hold `Shift` and move to stickhandle (the small pad shows the puck), let go of `Shift`, then aim and shoot.

## Matches

Press `7`, pick a game, and tap the players in shooting order. Everyone faces the goalie at their own difficulty.

- **Shootout:** five attempts each, taking turns, then sudden death.
- **H-O-R-S-E:** the first shooter calls a corner (`Space` or the clicker changes it) and has to hit its ring. If they do, everyone else must hit it
  too or take a letter; if they miss, the call passes on. A save still counts as a hit. Five letters and you're out.

When two people play, the match opens with an introduction: the lights go down, each player skates out with their career numbers (the better one
in gold), and they face off over their record against each other. `Space`, the clicker or a click skips it, and a rematch only shows the face-off.
Press `V` to choose your number, face, skin tone and visor. Records between two players count from this version on, and mouse matches are kept apart from real ones.

## Announcer

An arena announcer introduces the players and reads out the score after each round, and the winner. He also welcomes whoever picks themselves at the start,
and reads the final score of the games you play alone. `K` changes his voice or turns him off. Install the voice once:

    python -m snapshot voice

It downloads about 350 MB and takes about 550 MB in `data/voice/`. It is a computer voice (Kokoro) that runs on this computer, so names are never sent anywhere. Without it, the browser's
plainer built-in voice is used. If he says a name wrong, spell it as it sounds in `data/voice/names.json`, such as `{"Nguyen": "Win"}`, and reload the page.

## After a round

Besides the score you see one thing to take from it, such as the corner you missed most. `T`, the button or the menu gives you ten shots at that corner.
That is practice: the shots are saved, but it can't set a targets record. A new hardest shot or goal streak gets its own banner and announcement while you play.

## Practice plan

Press `8` for this week's 25 shots: ten at each of your two weakest corners, then five rushes. The plan stays the same until Monday, and
the mark to beat is your best from the last week you practised at the same difficulty and spot.

## Clicker

A USB presentation clicker (made for Logitech's; any that sends Page Up and Page Down works) runs everything from the shooting pad.
Plug it in and click the game window once.

| Button | While playing | With a menu open |
|---|---|---|
| Next | Get on with it: start early, skip a replay, play again, change the corner. In free shoot: the next shooter | Move the highlight |
| Back | Open the menu | Choose |
| Black screen, or Play | Open the menu | Close it |

In the main menu, choose a group first, then an item in it. Setup has a page that shows what each button does.

## Difficulty

Press `G`. Pick a preset (Beginner, Kids, Youth, High school, College, Pro) or move the sliders:

| Slider | What it changes |
|---|---|
| Goalie size | Smaller leaves more net open |
| Reactions | How soon he moves after the shot |
| Quickness | How fast his hands, legs and feet are |
| Positioning | How well he covers the angle, reads the shot and follows you across |
| Your skating speed | How fast you come in, in shootout and rush |
| Patience | How rarely he falls for dekes and fake shots. Only matters with the stick camera, or `Shift` and the mouse |

The panel estimates how many shots he will stop at your usual speed. Each player keeps their own difficulty, and it changes
by itself when you switch players. For a young player start with Beginner: a slow shot gives any goalie much more time,
so even Youth stops most shots under 30 mph. Shots slower than `min_speed_mph` (10) are scored without a speed.

## Where you score

Under each result you see where the puck went, or how far it missed by. Press `H` for the whole picture: goals and shots in each part
of the net, what to work on, and how each day went. Players see this session, the last 30 days or all time (their latest 5,000 shots);
guests see this session. A part of the net is only judged after 5 shots on it.

## Picture

Press `B` to set brightness, contrast, colour and shadow detail at the tarp, with the room lit as it will be. It is saved on this computer.
**Projector** is a brighter starting point, not measured on a real projector.

If the picture stutters, press **Balanced** under **Effects** in the same panel. It keeps every effect but the background blur, with a simpler crowd and ice
reflection, and draws at most 1080 lines; it's meant for laptops. **Low hardware** is much plainer. You can also switch effects off one by one: shadows, background blur, contact shadows, glow, ice reflection, crowd, the intro's light show,
and smooth edges. The panel shows the frame rate as you go; the ice reflection, crowd and background blur
cost the most. The choice is saved on this computer. A game that can't keep up lowers its own resolution, and raises it again between shots once it's running smoothly.

## TV monitor

A second screen can show the shooting like a TV broadcast: who is shooting, the round they're in (score, clock or attempt, goals, streak, the last shot and its speed,
where this session's shots went) and their career numbers and personal bests. A goal sweeps across it in the team colours. It is laid out for a 1080p screen and scales to any other.

Press `O` in the game, or open `http://localhost:8000/monitor.html` in another window on the same computer. Drag it to the monitor and click it (or press `F`) for full screen.
It follows the game while the game's window is open and in view; when the game closes it shows the logo until it comes back.

**Manage** in its top corner (or `M`) runs the game from there, so someone at the computer can look after it while others shoot:

- **Play:** start, pause, skip ahead in or end any game, set up a match, hand over to the next shooter, and choose the shooting spot and the side rushes come from.
- **Players:** pick who's shooting, add someone new or from the roster, rename or delete them, and change their goalie and avatar.
- **Setup:** turn the cameras on or off and see whether they're calibrated, line up the picture, adjust picture and sound, clear session stats, export shots, and open the full setup.

Anything that ends a game or deletes something takes a second press. The game's window has to stay open and in view, and full screen for lining up the picture. Only pages on this computer can do this.

## Players and records

**Fix the last shot (`J`, or on the monitor under Manage → Play):** remove a shot that wasn't one, or give it to whoever took it. Records follow;
the score of a game it was part of doesn't change.

**Backups:** each time the app starts, the records are copied to `data/backups/` if anything has changed. The last 10 copies are kept. To go back to one,
stop the app, copy it over `data/snapshot.db`, and start again. They are on the same disk, so copy one to another place now and then.

When you start Snapshot it asks who's shooting: pick someone from the team's roster, or create a player of your own. `W` brings that screen back. The latest players come first,
and once you've picked, a quick start offers free shoot, 60 seconds or a match. Shooting closes it and counts as free shoot. The full intro plays once per window; after that only the title.
Roster players use their picture and number in the game and the match intro. To load or refresh the roster, put pictures named like `jane-doe.png` in a folder and run
`python -m snapshot roster <folder>`. It takes everyone active on deknightshockey.com, plus anyone you have a picture of, and keeps them in `data/roster/`, which isn't committed.

Press `P` to add players and see everyone's records, and `N` or the clicker's Next to hand over between turns. It goes round everyone who has shot in the last 45 minutes, in order; with nobody else it asks who's next. Each player has:

- **Hardest shot:** any shot with a measured speed, including misses.
- **Free shoot best:** the longest run of goals in a row.
- **60 seconds, targets, quick release, shootout and rush bests:** the highest score in each.

These are kept separately for each difficulty (every slider combination counts as its own), and for each spot where you choose one, because a streak against a Youth goalie isn't
comparable to one against a Pro. Mouse and demo shots never count toward real records. Shots by "Guest" aren't saved.
Everything is stored on this computer in `data/snapshot.db`; copy that file to back it up.

## What to set up

**Camera: one mono global-shutter USB camera, 120 fps, without an IR-cut filter** (an OV9281 module, such as the
Waveshare OV9281 USB Camera (A)), with a 50-70 degree low-distortion lens and an **850 nm IR-pass filter** on it, plus one or two **850 nm IR floodlights**.
A second identical camera at the side is optional. It sees much more of the flight, so its speed should be more dependable.
A third, also identical, is the **stick camera**: see [Stickhandling and dekes](#stickhandling-and-dekes). It needs a light-coloured pad, so the black puck stands out.
The HD70 is a DLP projector that flashes its colours one after another, which would flicker in fast cameras.
Working in infrared avoids that and hides the moving picture from the tracker, while the puck should still show
up black. Check that before anything else.

| Item | Where |
|---|---|
| Tarp camera | Near the ceiling, about 4 ft to one side and 11 ft from the tarp, seeing the whole projected image and 1-2 ft of floor in front of it. Never directly in line with the shot, or it can't judge speed |
| Side camera (optional) | Level with the middle of the flight path, about 11 ft to the side and 3 ft up, seeing 3 to 12 ft from the tarp |
| Stick camera (optional) | About 8-9 ft up, a little behind and to the side of the shooter, looking down so it sees the whole pad and neither you nor your stick hides the puck. Out of the reach of a raised stick |
| IR floods | Next to the cameras, so the puck's shadow falls behind it |
| Projector | Out of the puck's path, high enough that you don't block it |

**Projector (Optoma HD70):** this design wants an image 8 ft wide by 4.5 ft high with its bottom edge on the
floor. Before mounting anything, move the projector back until the image is 8 ft wide and measure the
distance. It must not be in line with the shot. Any other size works if you enter it below, but narrower than
about 7 ft crops the net.

**Safety:** pucks rebound and miss. Put netting or padding around and above the tarp, guard the cameras and the
projector, and keep people out of the side camera's area. Hang the tarp loose so it swallows the puck.

## Setting up the software

Run `python -m snapshot setup`, or press `C` in the game. It goes through the room's measurements, choosing cameras, the lens, calibration, light,
the clicker and test shots, and saves as you go. It can show the calibration pattern on the game screen for you, and says when a
changed measurement means calibrating again. After that, start with `python -m snapshot play`.

The same steps by hand:

1. Measure the room and edit `config.json`. All distances are in feet.
   - `puck_to_tarp_ft`, `image_width_ft`, `image_height_ft`, `image_bottom_ft` (height of the image's bottom edge)
   - `puck_to_tarp_ft` also sets the speed scale, so shoot from the spot you measured.
   - `side_camera_ft` (only with a side camera): the side camera's distance from the tarp, height, and distance right of the shooting line
     (negative if it is on the left). This corrects speed on corner shots, so measure it to within a few inches.
   - `view_height_ft`: the viewpoint the picture is drawn from. Leave it at 2 unless the net looks cut off.
2. `python -m snapshot cameras` lists the cameras. Put the right `index` under `tarp`.
3. **Lens, once, before mounting:** with the IR filter off, run `python -m snapshot --no-browser`, open
   `http://localhost:8000/lens.html` full screen on a laptop, and in a second terminal run
   `python -m snapshot lens tarp`. This corrects lens curvature and is required for speed with one camera.
4. **Tarp camera:** mount it with the filter still off. Open `http://localhost:8000/calibration.html` full screen on
   the projector and run `python -m snapshot calibrate tarp`. Refit the filter without moving the camera.
   With the filter on, tape the four image corners and use `calibrate tarp --click` instead.
5. **Side camera, if you have one:** set `enabled` to `true` and its `index`, run `python -m snapshot lens side`, then mark the four `side_marks_ft` points directly above the shooting line (3 and 11 ft from the
   tarp, on the floor and 4 ft up; two upright sticks work). Run `python -m snapshot calibrate side` and click them.
   **Stick camera, if you have one:** set `enabled` to `true` and its `index`, measure the pad into `pad_ft` (`far` and `near`: its edges' distance from the tarp; `centre`: how far
   right of the picture's middle it lies), then run `python -m snapshot lens stick` and `python -m snapshot calibrate stick`, and click the pad's four corners. Tape the pad down: if it moves, calibrate again.
6. `python -m snapshot play`
7. `display_lag_ms` is the delay from the computer to the tarp, used only in shootout and rush to work out what you were looking
   at when you shot. 60 is a guess. To measure it, film the laptop screen and the tarp together in slow motion.

Recalibrate whenever a camera or the tarp moves. If only the projector moved, line the picture up instead:

### Each time you set up the projector

Once, after calibrating, put tape on the tarp at the picture's four corners and leave it there. From then on:

1. Place the projector so its light covers all four marks with a little to spare. Any slant is fine.
2. In the game, press `F` for full screen, then `L`. Move each corner of the gold frame onto its tape mark with the arrow keys, the mouse or the clicker.
   The picture bends to fit, so it is always the same size in the same place, and the camera's calibration still holds.

If the tarp camera hasn't moved and its IR filter is off, **find it for me** does step 2 by itself. If the camera was moved too, line the picture up by hand, then
press **set it from this picture** (also with the filter off). The fit is kept in `calibration.json` and only used on a screen of the size it was made on.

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

- From the front, the goalie stands exactly at the tarp, life-size, with the goal line 3 ft behind him. Other spots
  move both of them back "into" the picture and give him more time to react.
- Your shot's measured speed sets how long he has. The difficulty sets how he uses it. From 15 ft, a 60 mph shot takes 0.17 s, so even good
  goalies mostly rely on position, as in real life.
- The result uses measured speed and placement, so projector lag doesn't matter except in shootout and rush (see `display_lag_ms`).
- If speed can't be measured, placement still counts and the speed shows `--` rather than a guess. The goalie then
  reacts as if it were a 50 mph shot.

## Code

| Path | Purpose |
|---|---|
| `game/skate.js`, `icemap.js` | Free skate: moving round the ice, and the map |
| `game/sim.js` | Physics, goalie, scoring |
| `game/guard.js` | How the goalie follows the puck on your stick, and when he falls for a deke |
| `game/goalie.js`, `rig.js`, `assets/` | The goalie: animation, skeleton, models |
| `game/main.js` | Game loop and stats |
| `game/rink.js` | Arena: stands, net and lights |
| `game/check.js` | The pre-game check and its test shot |
| `game/awake.js` | Keeps the screen on while someone plays |
| `game/pace.js` | Lowers the resolution when the computer can't keep up, and raises it again |
| `game/boards.js`, `ice.js`, `crowd.js` | Boards and glass; ice and its reflections; fans. Edit `SPONSORS` in `boards.js` to change the boards; sponsors' pictures are in `game/assets/sponsors/` |
| `game/match.js`, `plans.js` | Rules of the matches; the weekly practice plan |
| `game/calls.js`, `announcer.js`, `snapshot/voice.py`, `speak.py` | The announcer: what he says, when, and his voice |
| `game/clicker.js` | Presentation clicker |
| `game/onair.js`, `monitor.html`, `monitor.js`, `monitor.css` | The TV monitor: what the game sends it, and how it is drawn |
| `game/manage.js`, `manage.css` | The monitor's Manage panel. What it asks for is done by `managed` in `main.js` |
| `game/setup.html`, `setup.js`, `snapshot/bench.py` | The setup screen, and the server's side of it |
| `game/moves.js` | The goalie's reactions and habits, which never affect scoring |
| `game/replay.js` | Slow-motion replays and their cameras |
| `game/feedback.js`, `report.js` | Strong and weak spots, targets; the My shots screen |
| `game/turns.js` | Whose turn it is, and who played lately |
| `game/motion.js`, `tools/build_motion.py` | Recorded human movement for the goalie. The data used in this project was obtained from mocap.cs.cmu.edu; the database was created with funding from NSF EIA-0196217 |
| `game/audio.js`, `tools/build_sounds.py` | Sounds, and how they were made from public-domain recordings (BigSoundBank, CC0, and Wikimedia Commons) |
| `tools/build_fans.py` | Builds the detailed fans in the front rows from public-domain MakeHuman models |
| `game/post.js` | The "TV camera": background blur, contact shadows, glow and colour |
| `game/assets/knights.png` | The team logo, used on the sweaters, gear, boards, puck and score panels |
| `game/effects.js` | Puck, its motion blur, and ice spray |
| `tools/build_goalie.py` | Builds the goalie and the teammate. Edit its colours to match your team |
| `tools/prepare_head.py`, `tools/head/` | The five realistic faces, made from public-domain MakeHuman models. They depict nobody in particular |
| `tools/build_fabric.py` | Makes the knit, folds and leather grain on the skaters' gear |
| `tools/check_outline.cjs` | Checks that the visible goalie matches the scoring |
| `game/players.js`, `snapshot/players.py` | Players screen; saved shots and records |
| `snapshot/geometry.py` | Lens correction and camera position |
| `snapshot/tracking.py` | Finds the puck; works out release, speed and impact |
| `snapshot/synthetic.py` | Simulated camera footage |
| `snapshot/capture.py`, `calibrate.py`, `server.py` | Cameras, calibration, local web server |

Tests: `npm test` and `python -m pytest` (needs `pip install pytest`).
