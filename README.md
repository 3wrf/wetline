# Wetline

Online 3D racing in the browser. Eight cars, three circuits, up to eight on the grid.
Every car is free and selectable from the first launch; there is no currency, level or unlock anywhere in the code.

## Run it

Needs Node 22 or newer.

    npm install
    npm run dev        # game on http://localhost:5180, race server on 8790

| Command | What it does |
| --- | --- |
| `npm run dev` | Client and race server, both reloading on change |
| `npm run build` | Client into `dist/client`, server into `dist/server` |
| `npm start` | Runs the build: one process serves the game and the races on port 8790 |
| `npm run check` | Type check and tests |
| `npm run laps` | Lap time of every car on every track, for balancing |
| `npm run bots [track]` | Full computer races, to catch stuck bots |

## Controls

| | Keyboard | Gamepad |
| --- | --- | --- |
| Steer | A / D or arrows | Left stick |
| Throttle, brake and reverse | W / S or arrows | RT / LT |
| Boost | Shift | A |
| Handbrake | Space | B |
| Put the car back on track | R | X |
| Camera | C | Y |
| Pause | Escape | Start |

## Play with other people

Choose Online, open a room and send the invite link. The host picks the track, laps and computer drivers.

- **Same network:** `npm run build`, `npm start`, then others open `http://<your-ip>:8790`. Windows may ask to allow Node through the firewall.
- **Internet, free:** push this folder to a GitHub repository, then on [render.com](https://render.com) choose New > Blueprint and pick it; `render.yaml` holds the settings. The free plan sleeps after 15 quiet minutes, and the next visit takes about a minute to wake it.
- **Internet, elsewhere:** put the build on any host that runs Node and allows WebSockets. It reads `PORT` (or `WETLINE_PORT`). A `Dockerfile` is included. Behind HTTPS the client switches to `wss` by itself.

Rooms live in memory, so run a single instance; a restart ends the races in progress.

## If it runs slowly

Automatic quality lowers resolution first, then detail in menus. On a laptop with two graphics chips, browsers often use the weak one:
Windows Settings > System > Display > Graphics, add your browser, choose High performance, and restart it.

## Sounds and textures

Engines, tyres and crashes are real recordings from freesound.org; surfaces and skies are scans from polyhaven.com. All are CC0, listed in [CREDITS](client/public/CREDITS.md).
The game-ready files are in `client/public`. To rebuild them (needs ffmpeg): `node scripts/fetchAssets.mjs`, then `node scripts/buildAudio.mjs` and `node scripts/buildTextures.mjs`.

## More

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) covers the layout, networking, rendering features, and how to add cars and tracks.
