# Lotsa Latkes!

An interactive Hanukkah poll built with Vite, React, and React Three Fiber. Thirty-two 3D latkes rain into a pile, flex a little on impact, and shed potato shreds when swiped. The poll floats over a lightly blurred hero and presents three two-choice questions, one at a time. The same overlay shows shared results.

The scene uses the [Kiara Interior HDRI from Poly Haven](https://polyhaven.com/a/kiara_interior), released under CC0.

## Run locally

Use Node.js 24 or a Node.js 22 release with built-in SQLite support.

```sh
npm install
npm run dev
```

Open http://127.0.0.1:5173. To run the production build locally, use `npm run build` followed by `npm start` and open http://127.0.0.1:4173.

Ballots are stored in `data/poll.sqlite` by default. Set `LATKES_DB` to use a different SQLite file. All visitors to the same server share its tally. Ballots use a browser-local ID so retrying a submission counts once. The three-question edition starts a fresh tally and keeps earlier ballots in their original table.

## GitHub Pages

`npm run build:pages` builds the static site in `dist/` with project-relative asset paths. Publish that directory at the root of `gh-pages` with a `.nojekyll` file. The `main` branch holds source.

Without a shared endpoint, the Pages build saves a single ballot in the visitor's browser and shows their choices. To enable shared results, build with `VITE_POLL_API_URL` set to the full poll endpoint URL.

- For the existing Node server, use its HTTPS `/api/poll` endpoint and set the server environment variable `LATKES_POLL_ORIGIN=https://daveseidman.github.io`. The SQLite file belongs on persistent storage.
- For Google Sheets, use the [Apps Script setup](deploy/google-sheets/README.md).

## Scene controls

- Drag a latke with the mouse or a finger. It falls back into the pile when released. Resizing moves the floor and nudges the existing pile without starting a new drop.
- Press **D** to toggle the render wireframes, physics constraints, velocity arrows, grab line, and title-safe guide. The settled pile targets roughly the bottom third of the viewport.
- Press **F1** to show Leva, or open `/?controls=1` with the panel already visible. Camera and depth-of-field sliders update the render live. Physics sliders adjust gravity, restitution, friction, air drag, flexibility, inner tension, grab strength, spin transfer and damping, and crumbliness. Lower **Render resolution** to reduce GPU work. **Solver passes** trades contact accuracy for CPU time and updates live. Use **Drop a fresh batch** inside the panel to test settings from the start of the rain.

## Graphics

A custom position-based solver uses a flattened 27-point spring cage for each latke and a separate, higher-resolution render mesh. Collision support uses the 16 rim points or the 26 points on the shell, depending on the contact direction. Edge contacts apply torque over several simulation steps. Stretch-resistant cage links restore shape, and the volume constraint lets a face compress while the rim expands. A damped grab target lets the pulled edge lead the rest of the body. Each latke spawns at a random angle and settles flat after contact. The rim can curl without crossing adjacent segments. Contacts in the plane of a shallow tray use mass-weighted impulses, friction, and low restitution. Hundreds of beveled 3D potato shreds deform with the physics mesh and cast shadows across the surface. Pieces that break away become smaller 3D clusters. The hero uses a 29° perspective camera pitched downward 10° by default, with soft shadows on the floor and depth-of-field behind the pile. Result bars are animated stacks of up to 10 latkes. Each latke represents about 10 percentage points. Each latke sleeps after settling on stable support and wakes when grabbed, struck, or when its support moves. Reduced-motion visitors see the settled scene.

The built-in image generator produced the source for [latke.webp](public/latke.webp), which the model uses as surface color.

> Photorealistic asset for a WebGL food project: exactly one real Hanukkah potato latke, viewed perfectly straight overhead, centered, isolated on true transparent background. A thin handmade grated-potato pancake, irregular roughly circular silhouette, crisp hairlike interwoven potato shreds, rich honey-golden orange with browned chestnut edges and small darker fried flecks. Natural matte to slight oil sheen, diffuse soft overhead studio light, sharp macro detail all the way across. Fill about 86% of square frame. No cast shadow, no plate, no garnish, no text, no props. Appetizing authentic shredded potato, not batter.


The [favicon](public/favicon.webp) was generated separately with the built-in image generator.

> Create one favicon asset for Lotsa Latkes, square canvas, transparent background. Center one small round Hanukkah potato latke, occupying exactly around 75% of the width and height, leaving a generous clear transparent border on every side. Direct overhead view of the crispy potato pancake, with a hand-formed, jagged silhouette. Design specifically for excellent 16px / 32px tab-icon readability: the texture must have bold, distinctive, interwoven grated potato strips, about 14–20 clearly distinguishable thick curved golden-yellow ribbons, contrasted against chestnut-brown crispy edges and dark holes; actual fried potato texture with restrained realistic oil gloss, miniature editorial food illustration with slightly simplified forms. Golden amber colors, strong value contrast and clean edges. One latke only, no plate, no sauce, no text, no letters, no ring, no border, no background, no drop shadow.

The built-in image generator refined the favicon to brighten the crust and soften the orange saturation.

> Precise color correction to the attached 64x64 latke website favicon. Preserve its single center round overhead crispy potato pancake, recognizable texture and silhouette, composition, original margins and true transparent background. Make the orange less saturated and slightly brighten the inner shadows and dark brown crust, so it reads toasted honey beige rather than dark orange, keeping contrast for tiny 16px tabs. No outline, shadow, text, plate or new objects. This is only a subtle brightness and saturation correction to the supplied icon, with same centered proportions.
