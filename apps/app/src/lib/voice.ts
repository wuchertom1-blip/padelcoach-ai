import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Speech from "expo-speech";
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from "expo-speech-recognition";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Voice for the AI chat. Dictation: the platform's speech recognizer (iOS/Android native,
 * Web Speech API in Chrome/Edge/Safari) with live partial results. Spoken answers: expo-speech,
 * fed sentence by sentence while the answer streams, interruptible at any time.
 */

const VOICE_KEY = "padelcoach.voice";
const LANG = "fr-FR";

export function dictationAvailable(): boolean {
  try {
    return ExpoSpeechRecognitionModule.isRecognitionAvailable();
  } catch {
    return false;
  }
}

export interface Dictation {
  supported: boolean;
  listening: boolean;
  /** What has been heard so far (partial results included). */
  transcript: string;
  error: string | null;
  start: () => Promise<void>;
  /** Stops listening; the final result still arrives and is passed to onFinal. */
  stop: () => void;
  abort: () => void;
}

export function useDictation(onFinal: (text: string) => void): Dictation {
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const finalText = useRef("");
  const delivered = useRef(false);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;
  const supported = dictationAvailable();

  useSpeechRecognitionEvent("start", () => setListening(true));
  useSpeechRecognitionEvent("result", (ev) => {
    const text = ev.results[0]?.transcript ?? "";
    if (ev.isFinal) finalText.current = `${finalText.current} ${text}`.trim();
    setTranscript(ev.isFinal ? finalText.current : `${finalText.current} ${text}`.trim());
  });
  useSpeechRecognitionEvent("error", (ev) => {
    if (ev.error !== "aborted" && ev.error !== "no-speech") setError(ev.error === "not-allowed" ? "denied" : ev.message || ev.error);
  });
  useSpeechRecognitionEvent("end", () => {
    setListening(false);
    if (!delivered.current && finalText.current) {
      delivered.current = true;
      onFinalRef.current(finalText.current);
    }
  });

  const start = useCallback(async () => {
    setError(null);
    Speech.stop(); // talking interrupts the spoken answer
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perm.granted) {
      setError("denied");
      return;
    }
    finalText.current = "";
    delivered.current = false;
    setTranscript("");
    ExpoSpeechRecognitionModule.start({ lang: LANG, interimResults: true, continuous: false, addsPunctuation: true });
  }, []);

  return {
    supported,
    listening,
    transcript,
    error,
    start,
    stop: () => ExpoSpeechRecognitionModule.stop(),
    abort: () => {
      delivered.current = true;
      ExpoSpeechRecognitionModule.abort();
    },
  };
}

/** Plain words for the speech engine: no markdown, no emoji, readable times. */
export function speakable(text: string): string {
  return text
    .replace(/[*_`#>|]/g, "")
    .replace(/\[(.*?)\]\(.*?\)/g, "$1")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/(\d{1,2}):(\d{2})/g, (_, h: string, m: string) => (m === "00" ? `${h} heures` : `${h} heures ${m}`))
    .replace(/\s+/g, " ")
    .trim();
}

/** Speaks a streamed answer sentence by sentence. */
export class Speaker {
  private buffer = "";
  private pending = 0;
  private idleCallbacks: (() => void)[] = [];
  voice: string | undefined;

  feed(delta: string) {
    this.buffer += delta;
    const parts = this.buffer.split(/(?<=[.!?…:])\s+/);
    this.buffer = parts.pop() ?? "";
    for (const p of parts) this.say(p);
  }

  flush() {
    if (this.buffer.trim()) this.say(this.buffer);
    this.buffer = "";
    if (this.pending === 0) this.idle();
  }

  stop() {
    this.buffer = "";
    this.pending = 0;
    Speech.stop();
  }

  get speaking() {
    return this.pending > 0;
  }

  /** Called once when everything queued has been said (hands-free mode listens again). */
  onIdle(cb: () => void) {
    this.idleCallbacks.push(cb);
  }

  private say(sentence: string) {
    const text = speakable(sentence);
    if (!text) return;
    this.pending++;
    const done = () => {
      this.pending = Math.max(0, this.pending - 1);
      if (this.pending === 0 && !this.buffer) this.idle();
    };
    Speech.speak(text, { language: LANG, voice: this.voice, onDone: done, onStopped: () => {
        this.pending = 0;
      }, onError: done });
  }

  private idle() {
    const cbs = this.idleCallbacks;
    this.idleCallbacks = [];
    for (const cb of cbs) cb();
  }
}

export async function frenchVoices(): Promise<{ id: string; name: string }[]> {
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    return voices.filter((v) => v.language?.toLowerCase().startsWith("fr")).map((v) => ({ id: v.identifier, name: v.name }));
  } catch {
    return [];
  }
}

export async function loadVoice(): Promise<string | undefined> {
  return (await AsyncStorage.getItem(VOICE_KEY)) ?? undefined;
}

export async function saveVoice(id: string | null): Promise<void> {
  if (id) await AsyncStorage.setItem(VOICE_KEY, id);
  else await AsyncStorage.removeItem(VOICE_KEY);
}

export function useSpeaker(): Speaker {
  const ref = useRef<Speaker | null>(null);
  if (!ref.current) ref.current = new Speaker();
  useEffect(() => {
    loadVoice().then((v) => {
      if (ref.current) ref.current.voice = v;
    });
    return () => ref.current?.stop();
  }, []);
  return ref.current;
}
