# ESP32 Robot Telemetry & Control

An end-to-end IoT pet project: a home-built ESP32 robot that streams its sensors to a
.NET backend, shows them live in a React dashboard, and can be driven from the browser,
a game controller, or a phone. It can also drive itself with an ultrasonic autopilot.

Everything is mine end to end: the **C++ firmware** on two microcontrollers, the
**message broker** setup, the **ASP.NET Core** backend, the **PostgreSQL** schema and the
**React + TypeScript** dashboard with a 3D model of the robot.

| | |
| --- | --- |
| **Firmware** | C++ / Arduino on ESP32 + ESP32-S3, PlatformIO, FreeRTOS queues |
| **Messaging** | MQTT (devices) ↔ RabbitMQ topic exchange ↔ AMQP (backend) |
| **Backend** | .NET 8, ASP.NET Core minimal API, `BackgroundService`, EF Core + Npgsql, SignalR |
| **Storage** | PostgreSQL 16 (`timestamptz`, snake_case schema, auto-applied migrations) |
| **Frontend** | React 18, TypeScript, Vite, Recharts, three.js (`@react-three/fiber`), Gamepad API, Web Audio |
| **Infra** | Docker Compose (RabbitMQ with MQTT plugin, PostgreSQL) |

---

## What it does

- **Live telemetry.** Tilt (pitch / roll / yaw from an MPU6050), sonar distance, autopilot
  state and the camera's fps / Wi-Fi signal arrive in the browser within milliseconds and
  are persisted to PostgreSQL.
- **3D robot model** that leans and turns with the real robot.
- **Remote driving** from on-screen buttons, WASD / arrow keys, or a USB / Bluetooth
  **game controller** (with rumble when the robot's tilt guard trips).
- **FPV camera.** A second board (ESP32-S3-CAM) streams MJPEG video straight into the
  dashboard, and it can also drive the robot from its own phone-friendly page.
- **Autopilot.** An HC-SR04 sonar on a servo lets the robot drive itself: it stops at a
  wall, sweeps the sector, picks the clearest heading, and turns using the gyro to count
  the degrees. The browser only grants or revokes permission to drive.
- **Safety on the device, not just in the UI:** a 700 ms command failsafe, a debounced
  tilt cutoff, and autopilot that hands control back the moment a human touches a control.
- **No hardware needed to try it.** A .NET simulator publishes realistic fake telemetry
  over MQTT.

---

## Architecture

```mermaid
flowchart LR
    subgraph Devices
        R["ESP32 DevKit — robot<br/>MPU6050 · MDD10A motors<br/>HC-SR04 sonar · SG90 servo"]
        C["ESP32-S3-CAM<br/>MJPEG video · FPV page"]
    end

    subgraph Docker
        MQ[("RabbitMQ<br/>amq.topic<br/>MQTT plugin :1883")]
        PG[("PostgreSQL")]
    end

    subgraph API["ASP.NET Core (.NET 8)"]
        TC["TelemetryConsumer<br/>BackgroundService"]
        RE["RobotEndpoints<br/>/api/robot/*"]
        TE["TelemetryEndpoints<br/>/api/telemetry/*"]
        HUB["SignalR hub<br/>/hub/telemetry"]
    end

    UI["React dashboard"]

    R -- "MQTT sensors/esp32/*" --> MQ
    C -- "MQTT sensors/esp32cam/*" --> MQ
    MQ -- "AMQP queue telemetry.ingest" --> TC
    TC -- "INSERT" --> PG
    TC -- "push after commit" --> HUB
    HUB -- "WebSocket" --> UI
    TE -- "SELECT" --> PG
    UI -- "HTTP GET" --> TE

    UI -- "HTTP POST drive / mode" --> RE
    RE -- "AMQP commands.esp32.*" --> MQ
    MQ -- "MQTT commands/esp32/*" --> R
    C -- "MQTT commands/esp32/drive" --> MQ
    C -- "MJPEG :81/stream" --> UI
```

There are two independent flows over one broker.

**Telemetry (device → browser).** The ESP32 publishes a bare number to an MQTT topic such
as `sensors/esp32/pitch`. RabbitMQ's MQTT plugin turns that into routing key
`sensors.esp32.pitch` on the `amq.topic` exchange. A durable queue bound to `sensors.#`
feeds `TelemetryConsumer`, which saves the reading, acks it, and only then pushes it to
every connected browser over SignalR.

**Commands (browser → device).** The dashboard POSTs `{"command":"forward"}` to
`/api/robot/esp32/drive`. The API validates it against an allowlist and publishes it to
`commands.esp32.drive`. The broker delivers it to the ESP32's MQTT subscription
`commands/esp32/drive`. Commands are never stored: this path doesn't touch PostgreSQL at all.

The camera board joins both flows without any backend change. It publishes its own metrics
under device id `esp32cam`, and it republishes its FPV page's D-pad into the same
`commands/esp32/drive` topic the robot already listens to.

---

## Repository layout

```
.                          ASP.NET Core API (flat; organized by namespace)
├── Program.cs             composition root: EF Core, RabbitMQ, SignalR, CORS, Swagger
├── TelemetryConsumer.cs   broker → PostgreSQL → SignalR (BackgroundService)
├── RobotCommandPublisher.cs  API → broker (drive + mode routing keys)
├── RobotEndpoints.cs      POST /api/robot/{device}/drive | /mode
├── TelemetryEndpoints.cs  GET  /api/telemetry/latest | /devices
├── TelemetryHub.cs        SignalR hub
├── SensorReading.cs       entity
├── TelemetryDbContext.cs  DbContext + (device_id, recorded_at) index
├── Migrations/            EF Core migrations (applied on startup)
├── docker-compose.yml     dev infra: RabbitMQ (+ management, mqtt plugins) and PostgreSQL
├── Dockerfile             API image (used by deploy/)
├── deploy/                always-on server stack: compose, setup + deploy scripts
│   └── edge/              Caddy edge proxy shared by all sites on the server
├── dashboard/             React + Vite + TypeScript dashboard
├── simulator/             .NET console app that fakes the ESP32 over MQTT
└── firmware/              PlatformIO project for both boards
    ├── platformio.ini     envs: robot, camera
    ├── include/pins.h     wiring: the single source of truth for GPIO numbers
    ├── include/secrets.example.h
    ├── src/robot/         ESP32 DevKit: telemetry, drive, tilt guard, sonar autopilot
    └── src/camera/        ESP32-S3-CAM: MJPEG stream, FPV page, MQTT bridge
```

---

## Getting started

### Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/)
- [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0)
- [Node.js 18+](https://nodejs.org/)
- For the hardware only: [PlatformIO](https://platformio.org/install) (CLI or the VS Code extension)

### 1. Start RabbitMQ and PostgreSQL

```bash
cp .env.example .env          # Postgres password / database name, git-ignored
docker compose up -d
```

| Service | Address |
| --- | --- |
| RabbitMQ management UI | http://localhost:15672 (guest / guest) |
| MQTT (devices, simulator) | `localhost:1883` |
| AMQP (the API) | `localhost:5672` |
| PostgreSQL | `localhost:5433` (host port 5433, so it doesn't collide with a native install on 5432) |

### 2. Run the API

The connection string is kept in .NET user-secrets, not in `appsettings.json`. Use the
values from your `.env`:

```bash
dotnet user-secrets set "ConnectionStrings:Postgres" \
  "Host=localhost;Port=5433;Database=telemetry;Username=postgres;Password=secret"

dotnet run
```

Migrations are applied automatically on startup. The API listens on
`http://localhost:54344`. Swagger UI is at http://localhost:54344/swagger.

### 3. Run the dashboard

```bash
cd dashboard
cp .env.example .env          # API URL, camera address, gamepad axis inversion
npm install
npm run dev                   # http://localhost:5173
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_URL` | `http://localhost:54344` | API and SignalR hub base URL |
| `VITE_CAM_URL` | `http://192.168.0.12` | ESP32-S3-CAM address (also editable in the UI) |
| `VITE_PAD_INVERT` | `true` | Flip the game controller's axes (also a toggle in the UI) |

### 4. Feed it data without hardware

```bash
cd simulator
dotnet run                                # every 500 ms, forever (Ctrl+C to stop)
dotnet run -- --interval 1000 --count 20  # 20 messages, one per second
```

Options: `--host`, `--port` (1883), `--user` / `--pass` (guest / guest), `--interval` (ms),
`--count` (0 = endless). The simulator publishes room temperature / humidity and the
robot's `pitch` / `roll` / `yaw`, so the gauges and the 3D model move. It doesn't send drive
commands, and it doesn't publish sonar, guard or camera metrics.

### 5. Flash the real hardware (optional)

1. **Create a broker user for the devices.** RabbitMQ only accepts `guest` from
   localhost. In the management UI go to *Admin → Add user* (for example `esp`), then give
   it permissions on vhost `/`.
2. **Configure credentials:**
   ```bash
   cd firmware
   cp include/secrets.example.h include/secrets.h
   ```
   Fill in your **2.4 GHz** Wi-Fi network, the **LAN IP** of the PC running Docker (not
   `localhost`), and the broker user from step 1.
3. **Build and flash:**
   ```bash
   pio run -e robot  -t upload && pio device monitor    # ESP32 DevKit
   pio run -e camera -t upload && pio device monitor    # ESP32-S3-CAM
   ```
   If the camera upload doesn't start: hold **BOOT**, tap **RST**, release **BOOT**. With
   several boards connected, set `upload_port` in `platformio.ini`.
4. The camera prints its IP on the serial monitor. Open `http://<cam-ip>/` for the
   stand-alone FPV page, or set that address in the dashboard's camera panel.

---

## Always-on home server

The steps above are for development. To have the robot drivable any time, without a dev
PC running, the whole stack also runs on a small always-on Linux box (Debian 13 here) from
`deploy/`:

```mermaid
flowchart LR
    B["Phone / laptop browser"] -- "robot.home :80" --> C["Caddy edge proxy<br/>routes by host name"]
    C --> N["nginx<br/>dashboard + reverse proxy"]
    C -- "robot.rabbitmq" --> R
    N -- "/api, /hub" --> A["API container"]
    E["ESP32 robot + camera"] -- "MQTT :1883" --> R[("RabbitMQ")]
    A --- R
    A --- P[("PostgreSQL")]
```

- **One origin.** nginx serves the built dashboard and proxies `/api` and the SignalR
  WebSocket `/hub` to the API container, so the browser never makes a cross-origin call
  and the API's CORS policy stays dev-only.
- **Room for more sites.** A shared **Caddy** edge proxy (`deploy/edge`, its own compose
  project) owns port 80 and routes by host name: `http://robot.home` → dashboard,
  `http://robot.rabbitmq` → RabbitMQ UI. Another site joins the `edge` Docker network and
  adds one file to `sites/`. The names need to resolve to the server, via router DNS or the
  hosts file of each client.
- **Portainer** (also in `deploy/edge`) at `http://portainer.home` gives a web UI for every
  container on the box: logs, restarts and stats. Its admin password is generated on the
  server (`~/edge/portainer_admin_password`, login `admin`).
- **Only what devices and people need is exposed:** port 80 (Caddy), 1883 (MQTT) and
  15672 (RabbitMQ UI). PostgreSQL and AMQP stay on the internal Docker network.
- **Real credentials.** The broker has its own admin user, which the API uses, and a
  separate device user. Passwords are generated on first deploy into a server-side `.env`
  that never leaves the box. The device user is read from `firmware/include/secrets.h`, so
  the firmware and the broker can't drift apart.
- **Survives reboots and crashes:** `restart: unless-stopped` everywhere, Docker enabled at
  boot, sleep disabled, and data on named volumes.

**One-time server setup:** give the server a fixed IP (a DHCP reservation on the router),
then:

```bash
scp deploy/server-setup.sh koleso:/tmp/
ssh -t koleso sudo bash /tmp/server-setup.sh     # Docker Engine + compose, no sleep
```

**Deploy and update** from the dev PC (Git Bash). This ships the committed tree and rebuilds:

```bash
deploy/deploy.sh            # ssh host "koleso" by default
```

Then point the boards at the server: in `firmware/include/secrets.h` set
`MQTT_BROKER_IP` to the server's address and reflash both boards (`pio run -e robot -t upload`
and `pio run -e camera -t upload`). The dashboard is at `http://robot.home/` (or
`http://<server-ip>/`), the broker UI at `http://robot.rabbitmq/`.

---

## Hardware

| Part | Role |
| --- | --- |
| ESP32-WROOM-32 DevKit | Robot brain: MQTT client, motors, sensors, autopilot |
| HW-679 ESP32-S3-CAM (ESP32-S3-WROOM-1-N16R8, GC2145 sensor) | FPV camera + MQTT bridge |
| Cytron MDD10A | Dual 10 A motor driver (DIR + PWM per channel); it replaced a TB6612FNG |
| MPU6050 / MPU6500 | Accelerometer + gyroscope: pitch, roll, yaw |
| HC-SR04 | Ultrasonic rangefinder (5 V echo → 1k/2k divider to the ESP32) |
| SG90 | Servo that sweeps the sonar (powered from 5 V, **not** the board's 3V3) |
| 2 DC gear motors, battery, MP1584EN buck converter (5 V rail) | Drivetrain and power |

Robot wiring (see `firmware/include/pins.h` for the full annotated map):

| Signal | GPIO |
| --- | --- |
| MPU6050 SDA / SCL | 32 / 17 |
| MDD10A left: DIR1 / PWM1 | 13 / 25 |
| MDD10A right: DIR2 / PWM2 | 26 / 33 |
| HC-SR04 TRIG / ECHO (via divider) | 12 / 14 |
| SG90 signal | 19 |

Driver GND, sensor GND and ESP32 GND must be common.

---

## API

| Method | Route | Body | Result |
| --- | --- | --- | --- |
| `GET` | `/api/telemetry/latest?device=esp32&take=100` | | Latest readings, newest first. `take` is clamped to 1–1000 |
| `GET` | `/api/telemetry/devices` | | Every device id that has ever reported |
| `POST` | `/api/robot/{device}/drive` | `{"command":"forward"}` | `202`. Allowed: `forward` `back` `left` `right` `stop` |
| `POST` | `/api/robot/{device}/mode` | `{"mode":"auto"}` | `202`. Allowed: `auto` `manual` |
| WS | `/hub/telemetry` | | SignalR; each reading is sent as `{ device, metric, value, recordedAt }` |

Anything outside an allowlist returns `400`.

### MQTT topic contract

| Topic | Direction | Payload |
| --- | --- | --- |
| `sensors/<device>/<metric>` | device → broker | a bare number, for example `23.5` |
| `commands/<device>/drive` | broker → device | `forward` \| `back` \| `left` \| `right` \| `stop` |
| `commands/<device>/mode` | broker → device | `auto` \| `manual` |

Metrics in use:

| Device | Metric | Meaning |
| --- | --- | --- |
| `esp32` | `pitch`, `roll`, `yaw` | degrees, 5 Hz |
| `esp32` | `guard` | `1` = the tilt cutoff is engaged. Sent only when it changes |
| `esp32` | `distance` | cm straight ahead, 5 Hz. **`-1` = no echo** |
| `esp32` | `mode` | `0` manual / `1` autopilot. Sent only when it changes |
| `esp32` | `bearing` | servo angle the last sweep chose (`90` = straight ahead). Sent only when it changes |
| `esp32cam` | `fps`, `rssi` | camera frame rate and Wi-Fi signal |

---

## Design decisions worth talking about

**Backend**

- **Telemetry writes come only from the broker.** The HTTP API is read-only for sensor
  data, so there's one ingestion path to secure and reason about.
- **At-least-once ingestion without poison loops.** The consumer acks manually only after
  a successful DB write. A message that fails is nacked *without* requeue, so one bad
  payload can't spin forever.
- **Persist, then broadcast.** SignalR push happens after the write and the ack, and a
  failed broadcast never fails the message, because it's already stored.
- **Scoped `DbContext` in a singleton consumer:** a fresh DI scope per message.
- **`202 Accepted`, not `200`, for commands.** The API only knows the command reached the
  broker. The robot is the authority: it can decline (tilt guard) or leave autopilot on
  its own, and it reports what really happened as telemetry. The UI follows the
  telemetry, not the click.
- **A second routing key instead of a wider allowlist.** Autopilot is
  `commands.<device>.mode`, not two more words on `/drive`. Because of that, the camera's FPV
  page, which only knows about `drive`, kept working with zero changes.
- **Indexed for the dominant query:** `(device_id, recorded_at)` serves
  "latest readings per device".
- **Tight CORS.** One explicit origin plus `AllowCredentials()`, which SignalR's WebSocket
  handshake requires and which rules out `AllowAnyOrigin()`.

**Firmware**

- **Failsafe by keepalive.** While a direction is held, the browser resends it every
  300 ms. If the robot hears nothing for 700 ms, it stops. A closed tab or dropped Wi-Fi
  can't leave it driving.
- **A tilt guard that doesn't trip on its own motors.** Pitch and roll come from the
  acceleration vector, so the jolt of starting the motors read as a 45° tilt on a level
  floor. The fix has two filters: samples count only while |a| ≈ 1 g, and the tilt has to
  persist for 300 ms. Hysteresis is 45° on and 35° off.
- **Non-blocking autopilot.** The sonar sweep is a state machine, one small step per
  `loop()`. A blocking `delay()` sweep would starve the MQTT keepalive, the failsafe and
  the tilt guard.
- **Closed-loop turns without encoders.** The robot turns until the gyro's yaw has
  changed by the required angle, with a timeout in case the wheels slip.
- **"No echo" is a third state.** The sonar's `-1` means *unknown*, not *far away*. The
  autopilot treats it as danger, and the dashboard draws a gap instead of a line.
- **Thread-safe MQTT on the camera.** HTTP handlers run in their own FreeRTOS task, and
  PubSubClient isn't thread-safe. Handlers push commands into a FreeRTOS queue, and
  `loop()` publishes them.
- **Software JPEG.** The camera's GC2145 sensor has no hardware JPEG encoder, so frames
  are captured as RGB565 and compressed on the S3 (`frame2jpg`). At QVGA that gives about
  10 fps.

**Frontend**

- The proximity alert fires on the **rising edge** only and re-arms after the robot backs
  off. A level-triggered beep at 5 Hz gets ignored.
- Turning the autopilot **on** asks for confirmation. Turning it **off** never does.
- The game controller feeds the same code path as the on-screen buttons, so it gets
  the keepalive and failsafe for free.
- Video is a plain `<img>` on the MJPEG stream: no video library, and no CORS involved.

---

## Deliberate shortcuts (it's a pet project)

- EF Core migrations run on startup. In production they'd be a separate deployment step.
- RabbitMQ `guest/guest` sits in `appsettings.json`. That's fine on localhost, but it would
  move to secrets before this ever left the machine.
- Payloads are bare numbers, not JSON. The schema is one row per reading.

## Ideas for next steps

- Per-device SignalR groups instead of filtering all readings client-side.
- A dead-letter exchange for malformed messages.
- Batched inserts, or TimescaleDB, for higher write rates.
- JSON payloads with device timestamps and QoS metadata.
- Wheel encoders plus a proper SLAM-lite map from the sonar sweeps.
