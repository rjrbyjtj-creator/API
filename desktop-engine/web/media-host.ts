/** Media host page: microphone, speaker and the official Gemini WebRTC transport. No UI logic. */
import { GoogleGenAI, InteractionWebRTCTransport } from "@google/genai";

type Command =
  | { type: "start"; interactionId: string; authToken: string; expiresAt: number | null }
  | { type: "stop" }
  | { type: "mute"; muted: boolean }
  | { type: "silence" }
  | { type: "function_result"; callId: string; name: string; ok: boolean; text: string; imageDataUrl?: string };

const audio = document.getElementById("remote") as HTMLAudioElement;
const status = document.getElementById("status")!;
const token = location.hash.slice(1);
history.replaceState(null, "", "/");
const bridge = new WebSocket(`ws://${location.host}/media?token=${encodeURIComponent(token)}`);
const emit = (message: Record<string, unknown>): void => { if (bridge.readyState === WebSocket.OPEN) bridge.send(JSON.stringify(message)); };

let session: any = null;
let stream: MediaStream | null = null;
let muted = false;
let closing = false;
let tokenExpiresAt: number | null = null;

function release(): void {
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  audio.srcObject = null;
}

async function shutdown(reason: string): Promise<void> {
  if (closing) return;
  closing = true;
  audio.muted = true;
  release(); // microphone off first
  try { await Promise.race([session?.complete(), new Promise((r) => setTimeout(r, 1500))]); } catch { /* already closed */ }
  try { session?.detach?.(); } catch { /* already closed */ }
  emit({ type: "closed", reason });
  bridge.close();
  window.close();
}

async function openMicrophone(): Promise<MediaStream> {
  const opened = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  for (const track of opened.getAudioTracks()) track.addEventListener("ended", () => void replaceMicrophone(opened));
  return opened;
}

/** The device was unplugged or taken away: move to the current default and reconnect the same interaction. */
async function replaceMicrophone(lost: MediaStream): Promise<void> {
  if (closing || stream !== lost) return;
  emit({ type: "error", message: "microphone disconnected; switching to the default device" });
  try {
    const next = await openMicrophone();
    if (closing) return next.getTracks().forEach((track) => track.stop());
    release();
    stream = next;
    session?.detach?.(); // ends receive(), and the loop below reconnects with the new stream
  } catch {
    void shutdown("microphone unavailable");
  }
}

async function connect(client: GoogleGenAI, interactionId: string): Promise<void> {
  const transport = new InteractionWebRTCTransport({ mediaStream: stream!, audioElement: audio });
  session = await client.interactions.connect(interactionId, { transport, api_version: "v1beta" }, { timeout_ms: 30_000 });
  if (muted) session.transport.setAudioEnabled(false);
}

async function run(interactionId: string, authToken: string, expiresAt: number | null): Promise<void> {
  tokenExpiresAt = expiresAt;
  stream = await openMicrophone();
  emit({ type: "mic" });
  const client = new GoogleGenAI({ apiKey: authToken, apiVersion: "v1beta" });
  await connect(client, interactionId);
  emit({ type: "connected" });
  status.textContent = "تماس برقرار است. میکروفون فعال است.";

  let retries = 0;
  while (!closing) {
    try {
      for await (const event of session.receive() as AsyncIterable<any>) {
        if (closing) return;
        const type: string = event.event_type;
        if (type === "function_call" && event.call_id && event.name) emit({ type: "function_call", callId: event.call_id, name: event.name, args: event.arguments ?? {} });
        else if (type === "output.audio.start") { audio.muted = false; void audio.play().catch(() => {}); retries = 0; emit({ type: "output", kind: "start" }); }
        else if (type === "output.audio.stop") emit({ type: "output", kind: "stop" });
        else if (type === "output.interrupted") emit({ type: "output", kind: "interrupted" });
        else if (type === "error") emit({ type: "error", message: String(event.error?.message ?? event.message ?? "live error") });
        else if (type === "interaction.completed" || type === "interaction.cancelled" || type === "interaction.canceled") return shutdown("ended by server");
        // Terminal states that arrive only as a status; without this the microphone would stay open.
        else if (type === "interaction.status_update" && (event.status === "failed" || event.status === "budget_exceeded")) return shutdown(`interaction ${event.status}`);
        else if (type === "interaction.requires_reconnection") break;
      }
    } catch (error) {
      emit({ type: "error", message: error instanceof Error ? error.message : "connection lost" });
    }
    if (closing) return;
    if (!tokenExpiresAt || Date.now() + 5_000 >= tokenExpiresAt) return shutdown("live credential expired or expiry unavailable; start a new session");
    if (++retries > 3) return shutdown("network connection lost");
    status.textContent = "در حال اتصال دوباره…";
    await new Promise((r) => setTimeout(r, 1000 * 2 ** (retries - 1)));
    try { session?.detach?.(); } catch { /* already closed */ }
    try { await connect(client, interactionId); status.textContent = "تماس برقرار است."; }
    catch (error) { emit({ type: "error", message: error instanceof Error ? error.message : "reconnect failed" }); }
  }
}

bridge.onopen = () => emit({ type: "ready" });
bridge.onclose = () => void shutdown("engine disconnected");
bridge.onmessage = ({ data }) => {
  const command = JSON.parse(String(data)) as Command;
  if (command.type === "start") {
    run(command.interactionId, command.authToken, command.expiresAt).catch((error: unknown) => {
      emit({ type: "error", message: error instanceof Error ? error.message : "could not start audio" });
      void shutdown("could not start the call");
    });
  } else if (command.type === "stop") void shutdown("stopped");
  else if (command.type === "mute") { muted = command.muted; session?.transport.setAudioEnabled(!muted); }
  else if (command.type === "silence") audio.muted = true;
  else if (command.type === "function_result") {
    const image = command.imageDataUrl?.split(",")[1];
    void session?.send({
      event_type: "function_result", call_id: command.callId, name: command.name, is_error: !command.ok,
      result: image ? [{ type: "text", text: command.text }, { type: "image", data: image, mime_type: "image/jpeg" }] : command.text,
    }).catch((error: unknown) => emit({ type: "error", message: error instanceof Error ? error.message : "tool result not delivered" }));
  }
};
window.addEventListener("pagehide", release);
