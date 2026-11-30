# Lane Center Trainer

A small browser driving game for people on a learner's permit. It trains one skill:
**keeping the car centered in the lane even though you aren't sitting in the middle of the car.**

The camera sits where a real driver's eyes are, about 37 cm (15 in) to one side of the car's
center line. The hood, dashboard, A-pillars and steering wheel are modeled to scale, so the lane
lines line up with the hood the way they would in a real car.

**▶ Play it in your browser: http://www.akiratakaki.com/lane-center-trainer/**

## Run it locally

Any static file server works. From this folder:

```sh
python3 -m http.server 8080     # or: npm start
```

Then open <http://localhost:8080>. Three.js loads from a CDN, so you need an internet connection.
There is nothing to install.

## How to practice

1. **Coach mode:** a top-down lane meter and a green center guide line show where the car is.
   The white dot in the meter is *you*, and it isn't in the middle of the car.
2. Press **R** for the **reference view**. The car freezes perfectly centered, and the view marks
   where the left line, right line and lane center meet the front of your hood.
3. Switch to **Meter only**, then **Blind** mode. With no help on screen, press **Space** whenever
   you think you're centered, and the game tells you how far off you were.
4. At the end of each drive you get coaching. It shows your average drift (toward the center line
   or toward the edge), whether you cut or run wide on curves, and how often you touched a line.

Your tires rumble when they touch the paint: the camera shakes, the dice bounce and you hear
the rumble.

## Realism

- **Vehicle dynamics:** a dynamic "bicycle" model with tire cornering stiffness, mild understeer
  and self-centering steering. Like a real car, it responds smoothly rather than instantly, and it
  feels calmer at highway speed.
- **Mirrors:** working rear-view and side mirrors. Use the side mirror to check your gap to the
  lane line.
- **Driver's view:** your head turns slightly into curves, the body leans in turns and dips when
  slowing, and the road vibrates through the seat.
- **Time of day:** day, dusk or night, with low and high beams. At night, retroreflective lane
  paint and roadside reflectors catch your headlights, and you'll be told to dim your high beams
  for oncoming cars.
- **Rain:** falling rain, drops on the windshield that the wipers clear, and a wet, shiny road.
- **Sound:** engine with gear changes, wind, road noise, rain and rumble strips, all synthesized.
- **Fuzzy dice:** fuzzy or classic dice hang from the mirror in any color you pick, and swing with
  the car's motion.

## Controls

| Key | Action |
| --- | --- |
| ← → / A D | Steer (tap for small corrections; the wheel self-centers) |
| ↑ ↓ / W S | Cruise speed up/down |
| Space | "Am I centered?" check |
| R | Reference view (what centered looks like) |
| V | Wipers: off / normal / fast |
| L | Headlights: off / low / high |
| M | Sound on/off |
| H / G | Toggle lane meter / green center guide |
| P / Esc | Pause |

Mouse steering and a gamepad (left stick; A = check, Y = reference, Start = pause) are also
supported. Choose them on the menu.

## Options

- Driving side: on the right (seat on the left) or on the left (seat on the right)
- Road: two-lane road, narrow country road, or the middle lane of a highway
- Vehicle: compact, sedan, or SUV. Each has its own width, seat height and hood shape, so the
  reference points change.
- Oncoming or same-direction traffic, and wind plus road crown that slowly push the car off center
- Steering sensitivity: gentle, normal or quick
- Time of day, weather, mirror dice style and color, and sound

## Code layout

- `src/road.js`: random road generation, lane markings, scenery, lane-position math
- `src/car.js`: car presets and the cockpit model seen from the driver's seat
- `src/hud.js`: lane meter and reference-view annotations (2D canvas overlay)
- `src/environment.js`: time of day, sky, stars, rain and windshield drops
- `src/audio.js`: synthesized engine, wind, road, rain and rumble sounds
- `src/main.js`: game loop, steering and vehicle physics, scoring, menus

Add `?autostart` to the URL to skip the menu, or `?autostart&ref` to open the reference view.
Any setting can also be set in the URL, for example `?autostart&time=night&weather=rain`.

> This is a practice aid, not a replacement for supervised driving. Real reference points depend
> on your car and seat position. Check them in a parked car with your instructor.
