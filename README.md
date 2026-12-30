# Tiny Planet Courier

A 3D arcade delivery game on a tiny spherical planet. Three.js, TypeScript, no downloaded assets:
all models, textures and sounds are generated in code.

## Play

Open `play.html` (double-click it). It is one self-contained file and works offline.

| Action | Keyboard / mouse | Touch |
| --- | --- | --- |
| Move | WASD or arrows | Left thumb stick |
| Camera | Drag | Drag the view |
| Jump | Space | Arrow button |
| Boost | Shift | Bolt button |
| Pause | Esc | Pause button |

Red mushrooms are trampolines. Ponds slow you down. A day lasts 100 seconds: sun, sunset, a night of stars and galaxies, dawn.

## Graphics

Pick a level on the title or pause screen. Auto chooses one for the device and steps down between runs if it struggles.

| Level | For | Adds |
| --- | --- | --- |
| Fast | Phones | Day and night sky with sun, moon, stars and galaxies, mist, shadows, swaying grass and flowers, waves |
| Balanced | Laptops | Normal and roughness detail, ray-marched mist, light shafts, bloom, lens streaks, colour grading, sky reflections in the ponds |
| High | Gaming PCs | Ambient occlusion, screen-space reflections, clear coat, motion blur, denser meadows, finer meshes |
| Ultra | Strong graphics cards | Mirror reflections in the ponds, the densest meadows |

## Develop

Needs Node 22 or newer.

    npm install
    npm run dev      # http://localhost:5173
    npm test         # movement, camera, layout, rules and balance checks
    npm run build    # type-check, then write dist/index.html (copy it over play.html)

URL options: `?seed=3` fixes the destination order, `?quality=low|medium|high|ultra` picks a graphics level, `?debug` shows live vectors, `?debug&bot` lets a path-finder play.

## Where things are

| Path | Job |
| --- | --- |
| `src/config.ts` | Every tuning value |
| `src/core/sphere.ts` | Planet-frame maths: local up, tangents, transport, surface distance |
| `src/player/motor.ts` | Movement, radial gravity, jumping, boost (the only thing that moves the courier) |
| `src/player/courier.ts` | Courier model and animation |
| `src/camera/chaseCamera.ts` | Follow camera |
| `src/world/` | Layout, terrain, colliders, and the meshes built from them |
| `src/game/` | Run rules: timer, missions, route choice, scoring, saving |
| `src/gfx/` | Quality levels, materials, atmosphere, water, meadow, post-processing |
| `src/gfx/daylight.ts` | Length of the day, and the colours of day, sunset, night and dawn |
| `src/audio.ts`, `src/music.ts` | Sound effects, wind, birds and crickets; the tune |
| `src/fx/` | Beacon, arrow, particles, trail |
| `src/ui/` | HUD, edge indicator, globe |
| `src/game.ts` | State machine connecting the above |

Fonts: Lilita One and Fredoka (SIL Open Font License), bundled through Fontsource.
