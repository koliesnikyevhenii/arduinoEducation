import { useCallback, useEffect, useRef, useState } from "react";
import { rumbleGamepads } from "./useGamepad";

/**
 * Warns the driver that the robot is closing on something, on the rising edge only.
 *
 * Three channels, because the person driving is rarely looking at this panel: they're
 * looking at the camera feed, or at the robot itself across the room, or at another tab.
 *   - a beep (WebAudio, no asset and no dependency),
 *   - a buzz on the game controller, if one is plugged in — their hands are there,
 *   - a browser notification, but *only* while the tab is hidden: a toast on top of a
 *     panel that is already flashing red would be noise.
 *
 * WHY A RISING EDGE AND NOT A LEVEL
 * ---------------------------------
 * `distance` arrives 5x a second. Firing on every reading below the threshold would
 * mean five beeps a second for as long as the robot sits near a wall — which is most
 * of the time in a small room, and which trains you to ignore it. So it alerts once on
 * the way in and re-arms only after backing off past `clearCm`. That gap is deliberate
 * hysteresis: a sonar reading wobbling either side of a single threshold would re-arm
 * and re-fire on the wobble alone.
 *
 * "No echo" (`null`) deliberately does NOT alert and does NOT re-arm. Lesson 27: an
 * unanswered ping is a third state, so it is neither "clear" (which would re-arm and
 * then beep again on the next reading) nor "close" (which would beep at an empty room).
 * The firmware is the one that acts on repeated silence; the panel just says "no echo".
 */

/** Default warning distance, a little further out than the firmware's own 30cm brake. */
export const WARN_CM = 40;

/** Back off past this before the alert can fire again. */
const CLEAR_CM = 60;

const MUTE_KEY = "sonar.muted";

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === "true";
  } catch {
    return false; // storage blocked — default to audible, that's the safer direction
  }
}

/** Two short square-wave blips, parking-sensor flavoured. */
function beep(ctx: AudioContext) {
  const now = ctx.currentTime;
  for (const at of [0, 0.18]) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = 880;
    // Ramp instead of a hard stop: a square wave cut mid-cycle clicks.
    gain.gain.setValueAtTime(0.0001, now + at);
    gain.gain.exponentialRampToValueAtTime(0.18, now + at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.12);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + at);
    osc.stop(now + at + 0.14);
  }
}

export function useProximityAlert(distance: number | null, warnCm = WARN_CM) {
  const [muted, setMuted] = useState(readMuted);
  const [near, setNear] = useState(false);
  /** False once we've alerted, until the robot backs off past CLEAR_CM. */
  const armed = useRef(true);
  const audio = useRef<AudioContext | null>(null);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(MUTE_KEY, String(next));
      } catch {
        /* remembering is a nicety; the toggle still works this session */
      }
      // Un-muting is a user gesture, which is exactly what the autoplay policy wants:
      // build (and un-suspend) the audio context here so the first real alert is audible.
      if (!next) {
        try {
          audio.current ??= new AudioContext();
          void audio.current.resume();
          if (typeof Notification !== "undefined" && Notification.permission === "default") {
            void Notification.requestPermission();
          }
        } catch {
          /* no WebAudio / no Notification API — the visual warning still stands */
        }
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (distance === null) return; // no echo: neither arms nor fires (see the note above)

    const close = distance <= warnCm;
    setNear(close);

    if (close && armed.current) {
      armed.current = false;
      if (!mutedRef.current) {
        try {
          audio.current ??= new AudioContext();
          void audio.current.resume();
          beep(audio.current);
        } catch {
          /* context blocked until a gesture — the visual warning carries it */
        }
        rumbleGamepads(500);
        if (
          document.visibilityState === "hidden" &&
          typeof Notification !== "undefined" &&
          Notification.permission === "granted"
        ) {
          new Notification("Robot: obstacle ahead", {
            body: `${distance.toFixed(0)} cm to the wall`,
            tag: "sonar-proximity", // replaces the previous one instead of stacking
          });
        }
      }
    } else if (!close && distance > CLEAR_CM) {
      armed.current = true;
    }
  }, [distance, warnCm]);

  return { near, muted, toggleMute };
}
