import { useEffect, useRef, useState } from "react";
import {
  HubConnection,
  HubConnectionBuilder,
  HubConnectionState,
  LogLevel,
} from "@microsoft/signalr";

/** Matches the camelCase ReadingDto broadcast by the API's TelemetryConsumer. */
export interface Reading {
  device: string;
  metric: string;
  value: number;
  recordedAt: string;
}

/** One row of the rolling history chart: latest pitch/roll at a moment in time. */
export interface TiltPoint {
  t: number; // epoch ms, for the time axis
  pitch: number | null;
  roll: number | null;
}

/**
 * One row of the sonar's own history. `cm` is null for "no echo" — lesson 27's third
 * state, which the chart must leave as a gap rather than draw as a number.
 */
export interface RangePoint {
  t: number;
  cm: number | null;
}

export type ConnState = "connecting" | "connected" | "reconnecting" | "disconnected";

const HISTORY_LIMIT = 150; // ~30s of history at 5 readings/sec

interface UseTelemetry {
  device: string;
  metrics?: string[];
}

type LatestValues = { pitch: number | null; roll: number | null; yaw: number | null };

/** Tilt metrics that feed the gauges, the chart and the 3D model. */
const TILT_METRICS = ["pitch", "roll", "yaw"];

/** Lesson 29: sonar range, autopilot on/off, and the heading it last picked. */
const SONAR_METRICS = ["distance", "mode", "bearing"];

/**
 * Subscribes to the API's SignalR hub and keeps the latest pitch/roll plus a
 * rolling window of history for the given device. Pitch and roll arrive as
 * separate messages, so each message appends a point carrying the newest value
 * of both.
 *
 * `guard` (lesson 22) and `mode`/`bearing` (lesson 29) ride the same pipeline as
 * ordinary numbers, but the firmware publishes them only when they change — so
 * they're latched, not charted.
 *
 * `distance` is charted, on its own axis: it's centimetres, not degrees. The
 * firmware sends **-1 for "no echo"**, which this hook turns into `null` — lesson
 * 27's whole point is that an unanswered ping is a third state, and folding it into
 * a number would have the dashboard draw "0 cm" or "very far" for "I don't know".
 */
export function useTelemetry(
  apiUrl: string,
  { device, metrics = [...TILT_METRICS, "guard", ...SONAR_METRICS] }: UseTelemetry
) {
  const [state, setState] = useState<ConnState>("connecting");
  const [pitch, setPitch] = useState<number | null>(null);
  const [roll, setRoll] = useState<number | null>(null);
  const [yaw, setYaw] = useState<number | null>(null);
  const [guard, setGuard] = useState<boolean | null>(null);
  const [distance, setDistance] = useState<number | null>(null);
  const [autopilot, setAutopilot] = useState<boolean | null>(null);
  const [bearing, setBearing] = useState<number | null>(null);
  const [history, setHistory] = useState<TiltPoint[]>([]);
  const [range, setRange] = useState<RangePoint[]>([]);

  // Newest values held in a ref so the SignalR handler (registered once) always
  // sees current state without re-subscribing on every reading.
  const latest = useRef<LatestValues>({ pitch: null, roll: null, yaw: null });

  useEffect(() => {
    const connection: HubConnection = new HubConnectionBuilder()
      .withUrl(`${apiUrl}/hub/telemetry`)
      .withAutomaticReconnect()
      .configureLogging(LogLevel.Warning)
      .build();

    connection.on("reading", (r: Reading) => {
      if (r.device !== device || !metrics.includes(r.metric)) return;

      if (r.metric === "pitch") {
        latest.current.pitch = r.value;
        setPitch(r.value);
      } else if (r.metric === "roll") {
        latest.current.roll = r.value;
        setRoll(r.value);
      } else if (r.metric === "yaw") {
        latest.current.yaw = r.value;
        setYaw(r.value);
      } else if (r.metric === "guard") {
        // Event, not a measurement: latch it and don't add a chart point.
        setGuard(r.value !== 0);
        return;
      } else if (r.metric === "mode") {
        setAutopilot(r.value !== 0);
        return;
      } else if (r.metric === "bearing") {
        setBearing(r.value);
        return;
      } else if (r.metric === "distance") {
        // -1 is the firmware's "no echo / stale" sentinel, not a distance.
        const cm = r.value < 0 ? null : r.value;
        setDistance(cm);
        setRange((prev) => [...prev, { t: Date.parse(r.recordedAt), cm }].slice(-HISTORY_LIMIT));
        return;
      }

      const point: TiltPoint = {
        t: Date.parse(r.recordedAt),
        pitch: latest.current.pitch,
        roll: latest.current.roll,
      };
      setHistory((prev) => [...prev, point].slice(-HISTORY_LIMIT));
    });

    connection.onreconnecting(() => setState("reconnecting"));
    connection.onreconnected(() => setState("connected"));
    connection.onclose(() => setState("disconnected"));

    setState("connecting");
    connection
      .start()
      .then(() => setState("connected"))
      .catch(() => setState("disconnected"));

    return () => {
      // Only stop a live/starting connection; stopping a already-stopped one is a no-op error.
      if (connection.state !== HubConnectionState.Disconnected) {
        void connection.stop();
      }
    };
  }, [apiUrl, device, metrics.join(",")]);

  return { state, pitch, roll, yaw, guard, distance, autopilot, bearing, history, range };
}
