# Wetline

Online 3D driving in the browser. Ten cars, five circuits, up to eight on the grid, and The Long Way: open road
to drive for pleasure, with day and night, four seasons and music. Every car can be customised throughout in the garage.
Nine cars are free from the first launch, and an account opens the tenth as a gift. Races pay XP and prize money, which will buy the exclusive cars now shown as Coming soon.

Guests race the computer. Online and free ride need an account: a username and a password, no email.

## Run it

Needs Node 22 or newer.

    npm install
    npm run dev        # game on http://localhost:5180, race server on 8790

| Command | What it does |
| --- | --- |
| `npm run dev` | Client and race server, both reloading on change |
| `npm run build` | Client into `dist/client`, server into `dist/server` |
| `npm start` | Runs the build: one process serves the game and the races on port 8790 |
| `npm run owner` | Makes and shows the owner page's secret address and password |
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
| Camera (behind, far, driver, bonnet) | C | Y |
| Look left / right | Q / E | |
| Music on or off, next song | M / N | D-pad |
| Pause | Escape | Start |

## Play with other people

Choose Online, open a room and send the invite link. The host picks the track, laps and computer drivers.

- **Same network:** `npm run build`, `npm start`, then others open `http://<your-ip>:8790`. Windows may ask to allow Node through the firewall.
- **Internet, free:** push this folder to a GitHub repository, then on [render.com](https://render.com) choose New > Blueprint and pick it; `render.yaml` holds the settings. The free plan sleeps after 15 quiet minutes, and the next visit takes about a minute to wake it.
- **Internet, elsewhere:** put the build on any host that runs Node and allows WebSockets. It reads `PORT` (or `WETLINE_PORT`). A `Dockerfile` is included. Behind HTTPS the client switches to `wss` by itself.

### Accounts on the internet

Accounts live in `data/wetline.json` when the game runs at home. A free host wipes its disk at every restart, so give it a database: make a free
PostgreSQL one (for example on [neon.tech](https://neon.tech)), then fill in two values under Environment in the Render service.

| Name | Value |
| --- | --- |
| `DATABASE_URL` | The database's connection string |
| `ADMIN_USER` | Your own username in the game. Sign up first, then set it: whoever has that account gets an Admin button in the menu |

A separate secret address works too: set `ADMIN_PATH` and `ADMIN_PASSWORD` to what `npm run owner` prints. Never put any of these in the repository.

Rooms live in memory, so run a single instance; a restart ends the races in progress.

## If it runs slowly

Automatic quality lowers resolution first, then detail in menus. On a laptop with two graphics chips, browsers often use the weak one:
Windows Settings > System > Display > Graphics, add your browser, choose High performance, and restart it.

## Sounds and textures

Engines, tyres, crashes and wildlife are real recordings from freesound.org; surfaces and skies are scans from polyhaven.com; the music is by HoliznaCC0. All are CC0.
The Meridian C is adapted from a CC BY 4.0 model by Eric Chadwick. Everything is listed in [CREDITS](client/public/CREDITS.md).
The game-ready files are in `client/public`. To rebuild them (needs ffmpeg): `node scripts/fetchAssets.mjs`, then `buildAudio`, `buildAmbience`, `buildMusic`, `buildTextures` and `buildCar` in the same folder.

## More

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) covers the layout, networking, rendering features, and how to add cars and tracks.
