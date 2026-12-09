# Sundown Rides

A small open-world riding demo for the web. Procedural hills, meadows, forest and
five villages at golden hour — walk it on foot or saddle up and gallop. No missions,
no menus; just country to travel.

Built with Three.js and Vite. The terrain, grass, sky and houses are generated
in code. The horse and the rider are skinned GLB models in `public/models/`.

## Run it

```bash
npm install
npm run dev      # http://localhost:3000  (hot reload)
```

To serve the optimised build instead:

```bash
npm run build
npm run preview  # http://localhost:3000
```

## Controls

| Key | Action |
| --- | --- |
| `W` `A` `S` `D` / arrows | walk, or ride the horse |
| `Shift` | sprint on foot, gallop in the saddle |
| `E` | mount / dismount (stand next to the horse) |
| `Space` | jump on foot |
| Click | lock the mouse to look (Esc releases) |
| Mouse wheel | zoom |

The camera eases in behind you as you travel, so you can steer with just `W` and
`A`/`D`. Moving the mouse takes over for a couple of seconds, then it settles back.

## What's in the world

- **Terrain** — a 1800 × 1800 m heightfield with rolling hills, a flat basin, and a
  ridged mountain rim that closes the map. Vertex-coloured by height and slope.
- **Grass** — ~85,000 instanced blades in a ring of tiles that recycles around you,
  with travelling wind, a trample effect around the horse and rider, and meadow
  flowers mixed through it.
- **Sky** — shader dome with a low sun, corona, cloud banks and a warm horizon.
- **Horse** — a skinned model with walk, idle and run clips that cross-fade by
  speed, a saddle, collar and bridle, and a stride rate that follows the ground
  speed. The rider's seat follows the spine bone, so he rides the back.
- **Rider** — a skinned cavalryman with idle, walk, run and seated clips that
  cross-fade by speed, and a thigh splay so the boots clear the barrel.
- **Villages** — five of them, with houses, wells, barrels, paddocks and a windmill.
- **Ponds** — four shallow ponds with rippling water, sandy shores and a sun glint.
- **Collision** — houses, fences, wells, barrels, the windmill and tree trunks are all
  solid; you slide along them instead of passing through.

## Project layout

```
index.html          page shell, inline loader styles
src/main.js         renderer, camera, input, game loop, staged boot
src/config.js       world size, sun direction, palette
src/terrain.js      heightfield generation, sampling, vertex colours
src/grass.js        instanced grass + flowers, wind/trample shader
src/sky.js          sunset sky shader
src/scenery.js      trees, rocks, villages, fences, props
src/collision.js    box/segment/circle collider set
src/rider.js        skinned GLB rider, clip blending
src/character.js    fallback rider built from primitives
src/horse.js         GLB horse, clip blending, fallback built horse
src/noise.js        value noise, fbm, seeded RNG, math helpers
src/style.css       HUD styling
```

## Credits

Two models by [Polyfork](https://polyfork.dev), licensed CC BY 4.0:

- "Lancer Rider" — the rider. Used unmodified apart from a 0.93 scale and a
  Lambert material swap.
- "Saddled Horse" — the horse. Used unmodified apart from a Lambert material swap.

## Performance notes

The scene is deliberately lightweight (~550k triangles, one instanced draw call per
grass tile). If the frame rate drops below ~34 fps the app automatically thins the
grass, drops to 1× pixel ratio, and finally disables shadows.
