/** Plain-TS Deepgram live session for the system-audio interview pipeline.
 *
 *  Owns the full media + WS lifecycle so the React provider can stay a
 *  thin wrapper. The caller drives state via the supplied callbacks
 *  (`onState`, `onError`, `onSegment`, ...) and receives back a
 *  `{ stop }` handle. `stop()` is idempotent and tears down everything
 *  the session opened.
 *
 *  On unexpected WebSocket drops while live, re-mints a key and reconnects
 *  with exponential backoff before surfacing a fatal error. */

import {
  type DeepgramProjectKeyResponse,
  closeDeepgramLive,
  connectDeepgramLive,
  deepgramReconnectDelayMs,
  DEEPGRAM_RECONNECT_MAX_ATTEMPTS,
  isDeepgramResultsMessage,
  startDeepgramLiveConnection,
  type DeepgramLiveConnection,
} from "@/lib/transcription/deepgramLiveConnection";
import posthog from "posthog-js";
import { ricFetch } from "@/lib/ric-fetch";
import {
  endLiveSession,
  startLiveSession,
  trackEvent,
} from "@/lib/session-tracking";
import type { TranscriptionSegment, TranscriptionWord } from "@/lib/types";

export type SessionState =
  | "idle"
  | "fetching-key"
  | "connecting"
  | "live"
  | "reconnecting";

interface DeepgramWord {
  word: string;
  punctuated_word?: string;
  start?: number;
  end?: number;
  confidence?: number;
}

export interface DeepgramSessionCallbacks {
  isElectron: boolean;
  nextSegmentId: () => string;
  onState: (state: SessionState) => void;
  onError: (message: string) => void;
  onNotice: (message: string | null) => void;
  onTranscribedText: (updater: (prev: string) => string) => void;
  onSegment: (segment: TranscriptionSegment) => void;
}

export interface DeepgramSessionHandle {
  stop: () => void;
  getLiveSessionId: () => string | null;
}

async function mintDeepgramKey(sessionId: string): Promise<string> {
  const res = await ricFetch(
    `/api/deepgram?sessionId=${encodeURIComponent(sessionId)}`,
    { cache: "no-store" },
  );
  const object = await res.json();
  if (typeof object !== "object" || object === null || !("key" in object)) {
    throw new Error("Сервис не вернул ключ");
  }
  const apiKeyResponse = object as DeepgramProjectKeyResponse;
  if (!apiKeyResponse.key) {
    throw new Error("Сервис вернул пустой ключ");
  }
  return apiKeyResponse.key;
}

const SYSTEM_AUDIO_CAPTURE_TIMEOUT_MS = 15_000;
const SYSTEM_AUDIO_CAPTURE_ATTEMPTS = 3;

async function getDisplayMediaWithTimeout(): Promise<MediaStream> {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      navigator.mediaDevices.getDisplayMedia({
        audio: true,
        // Electron requires a video source for display capture even though
        // only its Windows WASAPI loopback audio track is consumed.
        video: { width: 2, height: 2, frameRate: 1 },
      }),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error("Время ожидания звука истекло")),
          SYSTEM_AUDIO_CAPTURE_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
  }
}

/** Capture the Windows system-output loopback exposed by Electron.
 *
 * Chromium can occasionally resolve getDisplayMedia with only its required
 * video track while the WASAPI loopback endpoint is still being activated.
 * Retrying is cheap and avoids incorrectly falling back to the microphone.
 */
async function captureSystemAudio(isElectron: boolean): Promise<MediaStream> {
  const attempts = isElectron ? SYSTEM_AUDIO_CAPTURE_ATTEMPTS : 1;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    let displayStream: MediaStream | null = null;
    try {
      displayStream = await getDisplayMediaWithTimeout();
      const audioTracks = displayStream.getAudioTracks();
      if (audioTracks.length === 0) {
        throw new Error("Системный звук недоступен");
      }

      // Do not hand MediaRecorder a stream containing an ended video track.
      // On some Chromium builds that makes the recorder stop immediately.
      const audioOnlyStream = new MediaStream(audioTracks);
      displayStream.getVideoTracks().forEach((track) => track.stop());
      return audioOnlyStream;
    } catch (error) {
      displayStream?.getTracks().forEach((track) => track.stop());
      lastError =
        error instanceof Error ? error : new Error(String(error));
      if (attempt < attempts) {
        await new Promise<void>((resolve) => setTimeout(resolve, 250));
      }
    }
  }

  throw lastError ?? new Error("Не удалось получить системный звук");
}

interface MixedAudioStream {
  stream: MediaStream;
  context: AudioContext;
}

/** Mix interviewer loopback and the user's microphone into one track.
 * Deepgram receives the mixed MediaStream exactly as it received the old
 * system-only stream, so the WebSocket/MediaRecorder path stays unchanged. */
async function mixSystemAndMicrophone(
  systemStream: MediaStream,
  microphoneStream: MediaStream,
): Promise<MixedAudioStream> {
  const context = new AudioContext();
  try {
    const destination = context.createMediaStreamDestination();
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;
    compressor.connect(destination);

    const systemSource = context.createMediaStreamSource(systemStream);
    const systemGain = context.createGain();
    systemGain.gain.value = 0.8;
    systemSource.connect(systemGain).connect(compressor);

    const microphoneSource = context.createMediaStreamSource(microphoneStream);
    const microphoneGain = context.createGain();
    microphoneGain.gain.value = 1;
    microphoneSource.connect(microphoneGain).connect(compressor);

    await context.resume();
    if (destination.stream.getAudioTracks().length === 0) {
      throw new Error("Не удалось объединить аудиопотоки");
    }
    return { stream: destination.stream, context };
  } catch (error) {
    await context.close().catch(() => undefined);
    throw error;
  }
}

/** Start a Deepgram live transcription session. */
export async function startDeepgramSession(
  callbacks: DeepgramSessionCallbacks,
): Promise<DeepgramSessionHandle> {
  const {
    isElectron,
    nextSegmentId,
    onState,
    onError,
    onNotice,
    onTranscribedText,
    onSegment,
  } = callbacks;

  let connection: DeepgramLiveConnection | null = null;
  let mediaRecorder: MediaRecorder | null = null;
  let mediaStream: MediaStream | null = null;
  let sourceMediaStreams: MediaStream[] = [];
  let mixerAudioContext: AudioContext | null = null;
  let captureMode = "system_audio_loopback";
  let liveSessionId: string | null = null;
  let stale = false;
  let currentState: SessionState = "idle";
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let recordingStarted = false;

  function setState(s: SessionState) {
    currentState = s;
    onState(s);
  }

  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function teardownMedia() {
    if (mediaRecorder) {
      try {
        mediaRecorder.stop();
      } catch {
        /* already stopped */
      }
      mediaRecorder = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
      mediaStream = null;
    }
    for (const stream of sourceMediaStreams) {
      stream.getTracks().forEach((track) => track.stop());
    }
    sourceMediaStreams = [];
    if (mixerAudioContext) {
      void mixerAudioContext.close().catch(() => undefined);
      mixerAudioContext = null;
    }
    recordingStarted = false;
  }

  function teardownConnection() {
    if (connection) {
      closeDeepgramLive(connection);
      connection = null;
    }
  }

  function teardown() {
    clearReconnectTimer();
    teardownMedia();
    teardownConnection();
    setState("idle");
  }

  function stop() {
    stale = true;
    clearReconnectTimer();
    teardown();
  }

  const handle: DeepgramSessionHandle = {
    stop,
    getLiveSessionId: () => liveSessionId,
  };

  function bindMessageHandler(conn: DeepgramLiveConnection) {
    conn.on("message", (data: unknown) => {
      if (stale || !isDeepgramResultsMessage(data)) return;

      const alt = data.channel?.alternatives?.[0];
      if (!alt || !Array.isArray(alt.words)) return;
      const words: DeepgramWord[] = alt.words;
      const caption = words
        .map((word) => word.punctuated_word ?? word.word)
        .join(" ");

      if (caption === "") return;

      onTranscribedText((prev) => (prev ? prev + " " + caption : caption));

      const startTime = words.length > 0 ? (words[0].start ?? 0) : 0;
      const endTime = words.length > 0 ? (words[words.length - 1].end ?? 0) : 0;

      const wordsData: TranscriptionWord[] = words.map((word) => ({
        word: word.word,
        punctuated_word: word.punctuated_word,
        start: word.start,
        end: word.end,
        confidence: word.confidence,
        speaker: data.channel?.speaker,
      }));

      const segment: TranscriptionSegment = {
        id: nextSegmentId(),
        text: caption,
        words: wordsData,
        startTime,
        endTime,
        confidence:
          words.length > 0
            ? words.reduce((acc, w) => acc + (w.confidence ?? 0), 0) /
              words.length
            : 0,
        speaker: data.channel?.speaker,
        isFinal: data.is_final ?? false,
        timestamp: new Date().toISOString(),
      };
      onSegment(segment);
    });
  }

  function startRecorderIfNeeded(media: MediaStream) {
    if (recordingStarted || stale || !connection) return;
    const mic = new MediaRecorder(media);
    mediaRecorder = mic;
    mic.ondataavailable = (e) => {
      if (stale || !connection) return;
      if (e.data.size > 0) {
        try {
          connection.sendMedia(e.data);
        } catch {
          /* connection gone */
        }
      }
    };
    mic.start(500);
    recordingStarted = true;

    if (currentState !== "live") {
      posthog.capture("recording_started", {
        platform: isElectron ? "electron" : "browser",
        capture_mode: captureMode,
      });
      trackEvent("recording_start", {
        sessionId: liveSessionId,
        metadata: {
          platform: isElectron ? "electron" : "browser",
          capture_mode: captureMode,
        },
      });
    }
  }

  function scheduleReconnect(reason: string) {
    if (stale || !liveSessionId || !mediaStream) return;
    if (reconnectAttempt >= DEEPGRAM_RECONNECT_MAX_ATTEMPTS) {
      onError(
        "Связь с распознаванием потеряна. Остановите и снова начните запись.",
      );
      const sid = liveSessionId;
      void endLiveSession(sid, reason);
      liveSessionId = null;
      teardown();
      return;
    }

    teardownConnection();
    setState("reconnecting");
    const delay = deepgramReconnectDelayMs(reconnectAttempt);
    reconnectAttempt++;

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void reconnectLive(reason);
    }, delay);
  }

  async function openConnection(apiKey: string, media: MediaStream) {
    const conn = await connectDeepgramLive(apiKey);
    connection = conn;
    bindMessageHandler(conn);

    conn.on("open", () => {
      if (stale) {
        closeDeepgramLive(conn);
        return;
      }
      reconnectAttempt = 0;
      setState("live");
      startRecorderIfNeeded(media);
    });

    conn.on("close", () => {
      if (connection !== conn || stale) return;
      if (currentState === "live" || currentState === "reconnecting") {
        scheduleReconnect("websocket_closed");
        return;
      }
      teardownConnection();
    });

    conn.on("error", (error) => {
      console.error("Deepgram connection error:", error);
      if (connection !== conn || stale) return;
      if (currentState === "live" || currentState === "reconnecting") {
        scheduleReconnect("websocket_error");
        return;
      }
      teardownConnection();
    });

    startDeepgramLiveConnection(conn);
  }

  async function reconnectLive(reason: string) {
    if (stale || !liveSessionId || !mediaStream) return;
    const sid = liveSessionId;
    const media = mediaStream;

    setState("reconnecting");
    try {
      const apiKey = await mintDeepgramKey(sid);
      if (stale) return;
      await openConnection(apiKey, media);
    } catch (e) {
      console.error("Deepgram reconnect failed:", e);
      if (stale) return;
      scheduleReconnect(reason);
    }
  }

  setState("fetching-key");

  let media: MediaStream;
  try {
    const systemStream = await captureSystemAudio(isElectron);
    sourceMediaStreams = [systemStream];
    media = systemStream;

    if (isElectron) {
      let microphoneStream: MediaStream | null = null;
      try {
        microphoneStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
          video: false,
        });
        sourceMediaStreams.push(microphoneStream);
        const mixed = await mixSystemAndMicrophone(
          systemStream,
          microphoneStream,
        );
        media = mixed.stream;
        mixerAudioContext = mixed.context;
        captureMode = "system_audio_and_microphone";
        onNotice(null);
      } catch (microphoneError) {
        microphoneStream?.getTracks().forEach((track) => track.stop());
        sourceMediaStreams = sourceMediaStreams.filter(
          (stream) => stream !== microphoneStream,
        );
        const microphoneMessage =
          microphoneError instanceof Error
            ? microphoneError.message
            : String(microphoneError);
        onNotice(
          `Микрофон недоступен (${microphoneMessage}). Слушаю только системный звук.`,
        );
      }
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (isElectron) {
      try {
        media = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
          video: false,
        });
        sourceMediaStreams = [media];
        captureMode = "microphone_fallback";
        onNotice(
          `Системный звук недоступен (${msg}). Слушаю только микрофон.`,
        );
      } catch (microphoneError) {
        const microphoneMessage =
          microphoneError instanceof Error
            ? microphoneError.message
            : String(microphoneError);
        onError(
          `Не удалось получить системный звук или микрофон. Проверьте доступ к микрофону в Windows. (${microphoneMessage})`,
        );
        setState("idle");
        return handle;
      }
    } else {
      onError(
        `Не удалось получить системный звук. Выберите вкладку или окно и включите «Общий доступ к аудио». (${msg})`,
      );
      setState("idle");
      return handle;
    }
  }

  mediaStream = media;
  if (stale) {
    teardownMedia();
    return handle;
  }

  const live = await startLiveSession({
    surface: isElectron ? "electron" : "web",
    metadata: { capture_mode: captureMode },
  });
  if (stale) {
    teardown();
    return handle;
  }
  if (!live) {
    onError("Не удалось начать сеанс. Проверьте вход в аккаунт.");
    teardown();
    return handle;
  }
  liveSessionId = live.sessionId;

  setState("connecting");

  try {
    const apiKey = await mintDeepgramKey(live.sessionId);
    if (stale) {
      teardown();
      return handle;
    }
    await openConnection(apiKey, media);
  } catch (e) {
    console.error("Failed to start Deepgram session:", e);
    onError("Не удалось подключиться к распознаванию. Повторите попытку.");
    void endLiveSession(live.sessionId, "deepgram_connect_failed");
    liveSessionId = null;
    teardown();
  }

  return handle;
}
