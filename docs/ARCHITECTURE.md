# Architecture

    shared/   Rules with no browser or Node dependency: tracks, cars, physics, laps, bots, Room, wire format
    server/   HTTP and WebSocket host around shared Rooms
    client/   Rendering, input, audio, menus
    tests/    Vitest, including real WebSocket races
    scripts/  Balance and bot checks

`Room` (`shared/src/race/room.ts`) is the authority for one race and does not know how messages reach it. Solo play runs a Room
in the browser through `SoloTransport`; online play runs the same class on the server through `SocketTransport`. There is one set of rules.

## Networking

- Each client simulates its own car at 120 Hz and reports it 30 times a second. The server broadcasts everyone at 30 Hz.
- Car state is binary (`net/codec.ts`); everything else is JSON (`net/protocol.ts`).
- Clocks are aligned from the lowest-latency ping. Other cars are extrapolated to the present and errors are blended out.
- The server owns the lights, clock, laps, results and bots. It checks reported speed, jumps in position and early starts, and
  answers bad moves with `correct`.
- **Trust limit:** driving is client-simulated, so a modified client could still drive unrealistically well inside those checks.
  Fixing that means simulating every car on the server from inputs.
- **No reconnect:** a dropped connection leaves the race.

## Accounts and the owner page

`shared/src/career` holds the rules of levels, prize money, frames and the cars for sale. On the server, `store.ts` keeps players in memory and writes them behind to a
file or PostgreSQL, `accounts.ts` signs people in and pays them, `api.ts` is the HTTP side, and `admin.ts` with `adminPage.ts` is the owner's page. Any address the server does not know,
a wrong guess at the owner's included, gets the game itself. Online races are paid by the server's own results. A solo race runs in the page, so the server hands out a ticket at the start
and checks that the time taken is possible before paying.

`npm run dev`, then `node scripts/pictures.mjs` and `await wetlineDev.pictures('http://localhost:8977')` in the console redraw the small car pictures after a car changes.

## Vehicle physics

`vehicle/physics.ts` is a bicycle model with load transfer, magic-formula tyres sharing one grip budget, aero, gearbox, boost,
traction control and ABS. Cars follow the road surface: no jumps or rollovers.

## Rendering

WebGL2 through three.js, with custom passes. Frame order (`render/pipeline.ts`): reflection, HDR scene, volumetrics, bloom, grade.

| Feature | Where | How |
| --- | --- | --- |
| Procedural instancing | `world/instancing.ts`, `world/props.ts` | Trees, grass, barriers, crowd, lamps and cones placed from the track seed, one `InstancedMesh` per world tile so off-screen tiles are culled |
| PBR textures | `world/textures.ts`, `vehicle/carBody.ts`, `world/sky.ts` | Albedo, normal and roughness generated at start-up; clear-coat flake paint; prefiltered sky for ambient light |
| Planar reflections | `render/planarReflection.ts`, `world/ground.ts` | Scene mirrored in the road plane near the camera, mixed in by puddle mask, roughness and Fresnel |
| Emissive bloom | `render/bloom.ts` | HDR mip chain; lamps, brake lights, neon and boost flames (`vehicle/exhaustFlame.ts`) exceed 1.0 |
| Volumetric light | `render/volumetrics.ts` | Fog march through the sun or moon shadow map, plus analytic cones for headlights and floodlights, at reduced resolution |
| Colour grading | `render/grade.ts` | ACES tone map, then a 32³ LUT baked from the Settings sliders and look |

Street and neon light is baked into a top-down light field (`render/lightField.ts`) instead of using dozens of real lights.
`render/quality.ts` holds the Low, Medium and High budgets; `render/autoQuality.ts` moves between them.

Reflections use one plane, so on steep hills distant reflections drift slightly.

## Adding a car

Append an entry to `shared/src/vehicle/cars.ts`: physics numbers and body shape. The garage, bots, server and tests read that list.
Run `npm run laps` for balance and `npm test` for geometry.

## Adding a track

Append to `shared/src/track/tracks.ts`: control points, width, sky, wetness and scenery density. Barriers, scenery, racing line and
map are generated. The first straight must hold the grid. Run `npm test` and `npm run bots <id>`.

## Development tools

In dev builds, `wetlineDev` in the browser console can freeze the loop, step it by hand and let the computer drive. It is left out of production.

## Cars, sound and scenery

- **Car bodies** (`vehicle/carSurface.ts`, `carBody.ts`, `carWheel.ts`, `carStyle.ts`): shaped from curves, with windows, lamps, vents and shut lines cut in. Built in a worker at start-up at three levels of detail; the simplest also stands in for reflections and shadows (`CarView.simple`).
- **Engines** (`audio/engineCore.ts`): plays whole engine cycles taken from recorded rev sweeps, cross-faded on cycle boundaries, in an AudioWorklet. `audio/voices.ts` tunes each car's exhaust. `scripts/pitch.mjs` finds the cycles.
- **Scenery** (`world/city.ts`, `landmarks.ts`, `foliage.ts`, `props.ts`): instanced per world tile. Solid things draw nearest first (`nearestFirst` in `world.ts`), so hidden pixels are not shaded.
- **Noise** in shaders is one read of a shared texture (`uNoise`), not computed.
- **Automatic detail** (`render/autoQuality.ts`) starts from the graphics chip's name, then follows measured frame times. Mid-race it changes resolution and picture passes only; the world is rebuilt afterwards.
- **Menus** rebuild their markup freely; `morph` in `ui/dom.ts` applies only the differences, so focus and transitions survive. Handlers must therefore reach other elements through the event or the root, never a captured variable.
- In development, `wetlineDev.profile()` and `wetlineDev.shading()` time the frame part by part.
