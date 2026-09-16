import { useCallback, useEffect, useRef, useState } from "react";
import {
  Area,
  AreaChart,
  ReferenceLine,
  ResponsiveContainer,
  YAxis,
} from "recharts";
import { setAutopilot } from "./robotApi";
import { useProximityAlert, WARN_CM } from "./useProximityAlert";
import type { RangePoint } from "./useTelemetry";

/**
 * The HC-SR04's view of the world (lesson 27/28) plus the switch that hands the robot
 * over to its own autopilot (lesson 29).
 *
 * Both halves live in one panel on purpose: the autopilot decides using exactly the
 * number shown above the switch, so seeing "12 cm, no echo, no echo" right before
 * flipping it on is the point.
 */

/** Full scale of the bar and the sparkline. Past this the autopilot doesn't care either. */
const SCALE_CM = 200;

/** How long to wait for the robot to confirm the mode change before saying it didn't. */
const CONFIRM_TIMEOUT_MS = 4000;

interface SonarPanelProps {
  /** Centimetres ahead; null = no echo, which is NOT "clear" (lesson 27). */
  distance: number | null;
  /** Latched metric `mode`: what the firmware says it is doing. null = not heard yet. */
  autopilot: boolean | null;
  /** Servo angle the last scan picked, 90 = straight ahead. */
  bearing: number | null;
  /** Rolling sonar history for the sparkline. */
  range: RangePoint[];
  /** The tilt guard is tripped — the firmware won't drive, by hand or by itself. */
  blocked?: boolean;
}

export function SonarPanel({ distance, autopilot, bearing, range, blocked = false }: SonarPanelProps) {
  const { near, muted, toggleMute } = useProximityAlert(distance);
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  const on = autopilot === true;

  // The robot has the last word: `mode` coming back ends the wait, whichever way it
  // went. It can also flip on its own (three blind scans in a row, or a lost broker),
  // and then the switch simply follows it — which is why `on` is telemetry, not local
  // state we set optimistically.
  useEffect(() => {
    if (autopilot !== null) setPending(false);
  }, [autopilot]);

  useEffect(() => {
    if (!pending) return;
    const id = window.setTimeout(() => {
      setPending(false);
      setError("no answer from the robot — is it powered and on the broker?");
    }, CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [pending]);

  const send = useCallback(async (next: boolean) => {
    setError(null);
    setPending(true);
    try {
      await setAutopilot(next);
    } catch (err) {
      setPending(false);
      setError(err instanceof Error ? err.message : "request failed");
    }
  }, []);

  // Switching OFF is never confirmed. Asking "are you sure?" before letting go of a
  // moving robot is exactly the wrong place for a second click.
  const onToggle = () => {
    if (on) void send(false);
    else setAsking(true);
  };

  // Focus the safe button when the dialog opens: it puts the keyboard inside the dialog,
  // which is also what makes the local Escape/stopPropagation handler below reliable.
  useEffect(() => {
    if (asking) cancelRef.current?.focus();
  }, [asking]);

  const pct = distance === null ? 0 : Math.min(distance, SCALE_CM) / SCALE_CM;
  const level = distance === null ? "unknown" : near ? "near" : "clear";

  return (
    <div className="sonar">
      <div className="sonar__title">
        <span>Sonar &amp; autopilot</span>
        <span className={`sonar__state sonar__state--${on ? "auto" : "manual"}`}>
          {on ? "AUTOPILOT" : "manual"}
        </span>
      </div>

      <div className={`sonar__readout sonar__readout--${level}`}>
        <span className="sonar__value">
          {distance === null ? "—" : distance.toFixed(0)}
          <span className="sonar__unit">{distance === null ? "no echo" : "cm"}</span>
        </span>
        {/* "No echo" gets its own wording rather than a distance, because it can equally
            mean an empty room or a wall angled away — see lesson 27. */}
        {near && <span className="sonar__warn">WALL AHEAD</span>}
      </div>

      <div className="sonar__bar">
        <div className={`sonar__fill sonar__fill--${level}`} style={{ width: `${pct * 100}%` }} />
        {/* Where the alert fires, drawn to scale so the bar is readable as a distance. */}
        <div className="sonar__mark" style={{ left: `${(WARN_CM / SCALE_CM) * 100}%` }} />
      </div>

      <div className="sonar__spark">
        <ResponsiveContainer width="100%" height={72}>
          <AreaChart data={range} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
            <YAxis domain={[0, SCALE_CM]} hide />
            <ReferenceLine y={WARN_CM} stroke="#7f1d1d" strokeDasharray="3 3" />
            {/* connectNulls stays off deliberately: a gap in the line IS the "no echo"
                reading, and bridging it would draw a distance that was never measured. */}
            <Area
              type="monotone"
              dataKey="cm"
              stroke="#22d3ee"
              fill="#0e7490"
              fillOpacity={0.25}
              isAnimationActive={false}
              dot={false}
              connectNulls={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <div className="sonar__bar-row">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          className={`switch${on ? " switch--on" : ""}`}
          onClick={onToggle}
          disabled={pending}
        >
          <span className="switch__track">
            <span className="switch__knob" />
          </span>
          <span className="switch__label">Autopilot</span>
        </button>

        <span className="sonar__bearing">
          {on && bearing !== null ? (
            <>
              heading <b>{bearing}°</b>
              <span className="sonar__hint"> · 90° = straight</span>
            </>
          ) : (
            <span className="sonar__hint">hold-to-drive stays available</span>
          )}
        </span>

        <button
          type="button"
          className={`sonar__mute${muted ? " sonar__mute--off" : ""}`}
          onClick={toggleMute}
          title="Beep and buzz the controller when the robot closes on something"
        >
          alert: {muted ? "muted" : "on"}
        </button>
      </div>

      {pending && <p className="sonar__note">waiting for the robot to confirm…</p>}
      {error && <p className="sonar__note sonar__note--err">{error}</p>}
      {on && blocked && (
        <p className="sonar__note sonar__note--err">
          tilt guard tripped — the autopilot is stopped until the robot is level again
        </p>
      )}

      {asking && (
        <div
          className="modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="autopilot-confirm-title"
          // Arrow keys and space drive the robot from a window-level listener in
          // RobotControl. React attaches its handlers at the root container, below
          // window, and SyntheticEvent.stopPropagation stops the native event too — so
          // this keeps the dialog from steering the car. It also means Escape never
          // reaches a window listener, hence handling it right here.
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") setAsking(false);
          }}
        >
          <div className="modal__box">
            <h2 id="autopilot-confirm-title">Hand the robot over to its autopilot?</h2>
            <p>
              It will drive itself: forward until the sonar sees something within 30 cm,
              then stop, sweep 30–150° and turn toward whatever is clearest.
            </p>
            <ul>
              <li>Clear the floor around it — one sonar is blind to angled walls, chair legs and anything soft.</li>
              <li>Any drive button, key or gamepad press takes the wheel back instantly.</li>
              <li>It also stops itself if the tilt guard trips or the broker goes away.</li>
            </ul>
            <p className="modal__ask">Are you sure?</p>
            <div className="modal__actions">
              <button type="button" ref={cancelRef} className="modal__btn" onClick={() => setAsking(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="modal__btn modal__btn--go"
                onClick={() => {
                  setAsking(false);
                  void send(true);
                }}
              >
                Start autopilot
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
