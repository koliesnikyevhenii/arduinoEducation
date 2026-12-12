# CLAUDE.md

Baseline guidance for working in this repo. Keep it short; prefer pointers over copies.

> Architecture and feature plans live in `/docs` (to be created). ALWAYS consult `/docs`
> before making a change. If `/docs` is missing or silent on the area you're touching,
> say so rather than guessing.

## What this is

An IoT telemetry + robot-control backend with a live React dashboard. Devices (an ESP32)
publish sensor values over MQTT to RabbitMQ; a background consumer reads them off an AMQP
queue, writes them to PostgreSQL, and pushes each reading to browsers over SignalR; an
ASP.NET Core minimal API exposes read endpoints. The dashboard also **drives** the robot:
commands flow the other way, browser → API → broker → ESP32 → motors.

Telemetry flow (device → us):
`ESP32 --MQTT--> RabbitMQ (mqtt plugin) --AMQP--> TelemetryConsumer --> PostgreSQL`,
and in parallel `TelemetryConsumer --SignalR--> React dashboard` (see the Architecture section of `README.md`).

Command flow (us → device):
`Browser --HTTP--> RobotEndpoints --AMQP--> RabbitMQ --MQTT--> ESP32 --> motor driver`
(Cytron MDD10A since lesson 30; TB6612FNG before),
on two routing keys: `commands.<device>.drive` (a direction) and `commands.<device>.mode`
(hand the wheel to the robot's own autopilot, lesson 29).

The **current** firmware for both boards is vendored in `firmware/` (PlatformIO, envs
`robot` = lesson 30 and `camera` = lesson 26; see the layout below). Its upstream, with the whole
lesson history, is a **separate repo** (`../scatchesEsp/esp32-lessons`):
lesson 19 = MQTT telemetry, lesson 20 = MPU6050 pitch/roll/yaw, lesson 21 = motor control,
lesson 22 = both at once (drive + tilt in one sketch, plus a device-side tilt cutoff);
lessons 23–26 = **ESP32-S3-CAM** (a second board — HW-679, ESP32-S3-WROOM-1-N16R8: MJPEG video, then an FPV page that
republishes its D-pad into the same `commands/esp32/drive` topic — so **no backend change** was
needed for it, and two clients can drive the robot at once). The dashboard now shows that
camera's feed inline (`dashboard/src/CameraPanel.tsx`): video comes straight from the board
over MJPEG, while its `fps`/`rssi` ride the existing SignalR pipeline — still no API, broker
or schema change.
Lessons 27–29 add an **HC-SR04 rangefinder on an SG90 servo** to the same DevKit: 27 = the
sensor alone, 28 = a sweeping sector, 29 = **autopilot** — the robot drives itself and the
dashboard only decides *whether* it may (`SonarPanel.tsx`). Lesson 29 is the first thing
that needed a new command path: `commands.<device>.mode`, next to the untouched `drive` one.
Lesson 30 = lesson 29 with the motor driver swapped (TB6612FNG → Cytron MDD10A); topics,
payloads and metrics are identical, so it needed **no backend or dashboard change**.
Metrics in play today: `temperature`, `humidity`, `pitch`, `roll`, `yaw`, `guard`,
`distance`, `mode`, `bearing` from device `esp32`, plus `fps` and `rssi` from device
`esp32cam` (the dashboard filters by device, so the camera's own metrics land in PostgreSQL
but aren't charted).

This is a learning / pet project. Some production shortcuts are accepted on purpose and
flagged below — don't "fix" them without checking intent.

## Tech stack

- **.NET 8**, ASP.NET Core minimal API (`TelemetryApi.csproj`).
- **EF Core + Npgsql** against **PostgreSQL**, with `snake_case` naming (`Program.cs:9`).
- **RabbitMQ.Client 7.x** — async-first API, used both to consume telemetry
  (`TelemetryConsumer.cs`) and to publish robot commands (`RobotCommandPublisher.cs`).
- **SignalR** — real-time push of readings to the dashboard (`TelemetryHub.cs`, hub at
  `/hub/telemetry`, camelCase JSON).
- **Swashbuckle/Swagger** for trying the API in dev (`Program.cs`).
- **docker-compose** brings up RabbitMQ + PostgreSQL (`docker-compose.yml`).
- **MQTTnet** in `simulator/` — a console app that fakes an ESP32 over MQTT
  (`simulator/Program.cs`). Publishes telemetry only (incl. `pitch`/`roll`/`yaw`); it does
  **not** send drive commands.
- **React 18 + Vite + TypeScript** dashboard in `dashboard/`, with `@microsoft/signalr`,
  `recharts` (live chart), and `@react-three/fiber` + `three.js` (3D robot model). Driving
  also accepts a **game controller** via the browser Gamepad API (`useGamepad.ts`) — no
  extra dependency, and it funnels into the same command path as the on-screen pad.
  The camera feed is an `<img>` on the board's `:81/stream` (`CameraPanel.tsx`) — MJPEG in
  an image element, so no video library and no CORS involved. `SonarPanel.tsx` shows the
  lesson-29 rangefinder and carries the autopilot switch; `useProximityAlert.ts` does the
  beep / gamepad buzz / (hidden-tab only) browser notification when the robot closes on
  something.

## Repo layout

The **API** is flat at the repo root — no source subfolders. Code is organized by C#
namespace instead of directory:

- `TelemetryApi.Api` — read endpoints (`TelemetryEndpoints.cs`) + robot command endpoints
  (`RobotEndpoints.cs`)
- `TelemetryApi.Data` — `DbContext` (`TelemetryDbContext.cs`)
- `TelemetryApi.Domain` — entities (`SensorReading.cs`)
- `TelemetryApi.Messaging` — broker consumer, command publisher + options
  (`TelemetryConsumer.cs`, `RobotCommandPublisher.cs`, `RabbitMqOptions.cs`)
- `TelemetryApi.Realtime` — SignalR hub + broadcast DTO (`TelemetryHub.cs`)

`Program.cs` is the composition root.

Three subfolders, all **excluded from the Web SDK's globbing** in `TelemetryApi.csproj`:

- **`simulator/`** — a standalone console project (`TelemetrySimulator.csproj`) that publishes
  fake telemetry over MQTT. The API is a `Microsoft.NET.Sdk.Web` project at the repo root and
  globs all `*.cs` recursively, so `simulator/**` is `<Compile Remove>`d to keep the two `Main`
  methods from colliding.
- **`dashboard/`** — the React app. No `.cs`, but its `node_modules/`/`dist/` are removed from
  the SDK's `Content`/`None` globs so the build doesn't scan them.
- **`firmware/`** — a PlatformIO project (C++, not .NET) with the two sketches that talk to
  this backend: `src/robot/lesson30_autopilot_mdd10.cpp` (ESP32 DevKit, env `robot`) and
  `src/camera/lesson26_fpv_robot.cpp` (ESP32-S3-CAM, env `camera`), plus `include/pins.h`.
  They are **snapshots** of the upstream lessons repo. When syncing from upstream, copy the
  committed files and re-apply the one local difference: credentials come from
  `include/secrets.h` (macros `WIFI_SSID`, `WIFI_PASS`, `MQTT_BROKER_IP`, `MQTT_USERNAME`,
  `MQTT_PASSWORD`) instead of string literals. Removed from `Content`/`None` (its `.pio/` build
  output is large). Build: `cd firmware && pio run` (`pio` is at
  `~/.platformio/penv/Scripts/pio.exe` if not on `PATH`).

Deployment (not part of the dev loop): `Dockerfile` (API image) and `deploy/` — the always-on
home-server stack (`deploy/compose.yaml`: RabbitMQ, Postgres, API, and the dashboard built
into nginx, which proxies `/api` + `/hub` so the browser is same-origin and the dev-only
CORS policy is untouched). The server is Debian 13 at ssh host `koleso`, `192.168.0.25`.
`deploy/deploy.sh` ships `git archive HEAD` (committed code only) to `~/robot/src` and runs
`deploy/remote-up.sh` there; the server's passwords live only in `~/robot/.env` on the box;
port 80 belongs to the shared **Caddy edge proxy** (`deploy/edge`, compose project `edge`,
config copied to `~/edge/conf`), which routes `robot.home` → `robot-dashboard` and
`robot.rabbitmq` → `robot-rabbitmq` over the external `edge` network — never publish port
80 from a site's own compose file; add a `deploy/edge/sites/<site>.caddy` instead. The edge
stack also runs **Portainer** (`http://portainer.home`, login `admin`, first-start password
in `~/edge/portainer_admin_password` on the box). It mounts the docker socket (= root), so
it stays LAN-only;
the boards' MQTT user is read from `firmware/include/secrets.h`. Files parsed on Linux are
pinned to LF in `.gitattributes`, so keep new scripts/configs under those patterns.

Home-server state (as of 2026-12-12):
- **Live:** the full stack plus Caddy is deployed and verified end to end (MQTT as `esp` →
  DB → API through Caddy). The dashboard is at `http://robot.home` / `http://192.168.0.25`
  and the RabbitMQ UI at `http://robot.rabbitmq` (`admin`, password in `~/robot/.env` on the
  box). Docker starts on boot, every container is `unless-stopped`, and sleep is masked.
- **Telemetry is persisted** in the server's Postgres (`pgdata` volume) with **no
  retention** — roughly 20 rows/s while the robot is on. It starts empty apart from a few
  simulator test rows (`kitchen`/`livingroom`); the dev PC's local DB was not migrated.
- **Boards reflashed 2026-12-12** to broker `192.168.0.25`, both verified on the broker:
  robot `esp32-lesson30` (DevKit, CP2102 on COM3) sent telemetry over USB power, and the
  camera `esp32cam-lesson26` (S3-CAM, CH340 on COM4) is now at **`192.168.0.11`**, not `.12`
  (DHCP moved it). Next: a battery test drive. **Open issue:** the robot's `distance` was
  `-1` on every sample. `pins.h` has `SONAR_ECHO 14`, but its comment describes GPIO39;
  confirm the real wiring with the user before changing it.
- **Pending:** (1) set the camera URL to `.11` (dashboard panel, or `CAM_URL` in the
  server's `~/robot/.env` + redeploy) once its address is reserved; (2) a DHCP reservation for `192.168.0.25`, and ideally the camera, on the router;
  (3) make `robot.home` / `robot.rabbitmq` / `portainer.home` resolve on clients — the dev
  PC's hosts file has the first two, `portainer.home` still has to be added (admin shell);
  phones need router DNS; (4) optional: `remote-up.sh` never pulls newer images
  (Caddy, Portainer, RabbitMQ, Postgres) — add an opt-in pull step, with Postgres pinned to
  its major version.
- Gotchas met: `firmware/include/secrets.h` is git-ignored and was lost once when
  `firmware/` was recreated — check it exists before flashing or deploying. SSH uses the
  key `~/.ssh/koleso_ed25519`; `sudo` on the box needs the user's password, so anything
  root-only (e.g. `deploy/server-setup.sh`) is run by the user via `ssh -t`.
  The box's hostname is `koleso-2`.

**NEVER** add another `.cs` project — or any large asset folder like `node_modules` — under
the repo root without a matching `<Compile Remove>` / `<Content Remove>` in the API csproj.

## Hard constraints

- **NEVER** commit Wi-Fi or broker credentials. This GitHub repo is **public**. Firmware reads
  them from `firmware/include/secrets.h`, which is git-ignored, with a committed
  `secrets.example.h` template. The upstream lessons repo still has them inline, so scrub
  them on every sync.
- **ALWAYS** set `SensorReading.RecordedAt` to UTC (`DateTimeKind.Utc`). Postgres
  `timestamptz` + Npgsql throw at runtime otherwise. (`SensorReading.cs:19`)
- **NEVER** add telemetry write endpoints to the API. Sensor-reading writes come only from
  the broker via `TelemetryConsumer`; the telemetry API is read-only. (`TelemetryEndpoints.cs:6`)
  (Robot **command** dispatch is a separate concern and *is* allowed: `/api/robot/*` publishes
  to the broker via `RobotCommandPublisher` and never touches PostgreSQL. `RobotEndpoints.cs`)
- **ALWAYS** clamp caller-supplied page sizes. `/latest` clamps `take` to 1–1000; keep
  that bound on any new list endpoint. (`TelemetryEndpoints.cs:29`)
- **ALWAYS** resolve `TelemetryDbContext` from a per-message scope inside the consumer.
  It's a singleton `BackgroundService`; the `DbContext` is scoped. (`TelemetryConsumer.cs:95`)
- **ALWAYS** ack manually after a successful DB write (`autoAck: false`). On failure,
  nack **without requeue** to avoid poison-message loops. (`TelemetryConsumer.cs:71`, `:109`)
- **NEVER** change the routing-key contract `sensors.<device>.<metric>` without updating
  both the parser and the firmware/docs that depend on it. (`TelemetryConsumer.cs:115`)
- **ALWAYS** keep the `(device_id, recorded_at)` index in step with the dominant
  "latest per device" query — don't drop it casually. (`TelemetryDbContext.cs:21`)
- **NEVER** widen CORS beyond what's needed. Only the Vite dev origin
  `http://localhost:5173` is allowed, **with `AllowCredentials()`** (required for the SignalR
  WebSocket handshake — which is why `AllowAnyOrigin()` must never be used here). (`Program.cs`)
- **ALWAYS** broadcast to SignalR only *after* a successful DB write + ack, and never let a
  broadcast failure fail the message (it's already persisted/acked). (`TelemetryConsumer.cs`)
- **NEVER** widen the robot command allowlist without updating the firmware. Only
  `forward`/`back`/`left`/`right`/`stop` are accepted on `/drive`, and only `auto`/`manual`
  on `/mode`; anything else is a 400. (`RobotEndpoints.cs`)
- **NEVER** fold the autopilot switch into the `/drive` allowlist. It is a second routing
  key (`commands.<device>.mode`) precisely so the lesson-26 camera, which republishes its
  D-pad into `commands/<device>/drive` and knows nothing about modes, keeps working
  untouched. (`RobotCommandPublisher.cs`)
- **NEVER** treat `distance == -1` as a distance. It is the firmware's "no echo" sentinel —
  a third state meaning *unknown*, not *far*. An angled wall, a sofa and a detached sensor
  all read the same. The dashboard maps it to `null` and leaves a gap in the chart.
  (`useTelemetry.ts`)
- **NEVER** treat a 202 from `/api/robot/*` as "the robot moved". It means the command
  reached the broker; the device is the authority and may decline (lesson-22 tilt guard).
  (`RobotEndpoints.cs`)

### Accepted pet-project shortcuts (do not "fix" silently)

- Migrations are applied automatically on startup (`Program.cs:30`). Fine here; would be a
  separate step in production.
- Secrets are split: the Postgres password / db are in a git-ignored `.env`
  (template `.env.example`), consumed by `docker-compose.yml` via `${VAR}`; the API's
  Postgres connection string is in **user-secrets** (`appsettings.json` holds the
  `USE_USER_SECRETS` placeholder). RabbitMQ `guest/guest` is still in `appsettings.json` —
  acceptable for local-only use. If this ever leaves localhost, finish moving those out too.
- Postgres is mapped to host port **5433** (`docker-compose.yml`), not the default 5432,
  to avoid colliding with a native Postgres install on the dev machine. The API connects
  via 5433; inside the compose network it's still `postgres:5432`.

## Glossary

- **Routing key** — `sensors.<device>.<metric>`, e.g. `sensors.livingroom.temperature`.
  Body is a bare number like `23.5`. (`TelemetryConsumer.cs:115`)
- **amq.topic** — the topic exchange the RabbitMQ MQTT plugin publishes into; MQTT topic
  levels (`/`) become routing-key segments (`.`). (`RabbitMqOptions.cs:13`)
- **telemetry.ingest** — the durable working queue bound to `amq.topic` with `sensors.#`.
  (`RabbitMqOptions.cs:21`)
- **Metric** — the measured quantity on a reading, e.g. `temperature`, `humidity`.
  (`SensorReading.cs:14`)
- **`guard`** — lesson-22 metric, `0`/`1`: the firmware's tilt cutoff is engaged and the
  device is ignoring drive commands. An *event*, so the device publishes it only when it
  flips (not on the 5 Hz angle timer); the dashboard latches the last value and keeps it out
  of the chart history. Needs no special backend handling — it's just another number.
- **`distance` / `mode` / `bearing`** — lesson-29 metrics. `distance` is centimetres
  straight ahead on the 5 Hz timer, with **`-1` = "no echo"** (see the constraint above);
  `mode` is `0` manual / `1` autopilot and `bearing` is the servo angle the last sweep
  picked (`90` = straight) — both published only on change, like `guard`.
- **Command routing key** — `commands.<device>.drive`, body a bare word
  (`forward`/`back`/`left`/`right`/`stop`). Published by `RobotCommandPublisher` into
  `amq.topic`; the MQTT plugin delivers it to the ESP32's `commands/<device>/drive`
  subscription. Separate namespace from `sensors.#`. (`RobotCommandPublisher.cs`)
- **Mode routing key** — `commands.<device>.mode`, body `auto` or `manual`: hands the robot
  over to its own autopilot (lesson 29) or takes it back. A 202 here means even less than on
  `/drive` — the device may decline to stay in autopilot and reports the truth as `mode`.
  (`RobotCommandPublisher.cs`, `RobotEndpoints.cs`)

## Running locally

See `README.md` (*Getting started*) for the up-to-date commands: `docker compose up -d`,
the Postgres connection string via `dotnet user-secrets`, then `dotnet run` (the `Initial`
migration is committed and applied on startup); `cd simulator && dotnet run` for fake
telemetry; `cd dashboard && npm install && npm run dev` for the dashboard at
`http://localhost:5173`; `cd firmware && pio run -e robot|camera -t upload` for the boards.
The dashboard reads `dashboard/.env` (template `dashboard/.env.example`: `VITE_API_URL`,
`VITE_CAM_URL`, `VITE_PAD_INVERT`). The README is the public, interview-facing
description of the project: keep it in English and in step with features. Don't duplicate
its steps here.
