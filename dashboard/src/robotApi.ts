const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:54344";

export type DriveCommand = "forward" | "back" | "left" | "right" | "stop";

/**
 * POSTs a drive command to the API, which relays it over the broker to the ESP32.
 * Fire-and-forget from the UI's point of view — errors are logged, not thrown, so a
 * dropped packet never breaks the control loop (the next keepalive resends anyway).
 */
export async function sendDrive(command: DriveCommand, device = "esp32"): Promise<void> {
  try {
    await fetch(`${API_URL}/api/robot/${device}/drive`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command }),
    });
  } catch (err) {
    console.warn("drive command failed", command, err);
  }
}

/**
 * Hands the robot over to its own autopilot (lesson 29), or takes it back.
 *
 * Unlike {@link sendDrive} this one reports failure: it is a deliberate, one-off act
 * behind a confirmation, so "the request never left the browser" has to be visible
 * rather than logged. A resolved promise still only means the broker took it — the
 * robot is the authority, and what it actually did comes back as metric `mode`.
 */
export async function setAutopilot(on: boolean, device = "esp32"): Promise<void> {
  const res = await fetch(`${API_URL}/api/robot/${device}/mode`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: on ? "auto" : "manual" }),
  });
  if (!res.ok) throw new Error(`mode request failed: ${res.status}`);
}
