/**
 * SpeechProvider: transcription of WhatsApp voice notes and synthesis of spoken answers
 * (OGG/OPUS, the format WhatsApp requires). ElevenLabs in production, a text-in-bytes fake otherwise.
 */
export interface SpeechProvider {
  readonly id: "elevenlabs" | "fake";
  transcribe(audio: Uint8Array, mime?: string): Promise<string>;
  /** Returns OGG/OPUS bytes. */
  synthesize(text: string, voiceId?: string | null): Promise<Uint8Array>;
}

export class ElevenLabsSpeechProvider implements SpeechProvider {
  readonly id = "elevenlabs" as const;
  constructor(
    private readonly apiKey: string,
    private readonly defaultVoiceId: string,
    private readonly sttModel = "scribe_v2",
    private readonly ttsModel = "eleven_multilingual_v2",
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async transcribe(audio: Uint8Array, mime = "audio/ogg") {
    const form = new FormData();
    form.append("model_id", this.sttModel);
    form.append("language_code", "fra");
    form.append("file", new Blob([audio as BlobPart], { type: mime }), "audio.ogg");
    const res = await this.fetchImpl("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST",
      headers: { "xi-api-key": this.apiKey },
      body: form,
    });
    const body = (await res.json()) as { text?: string; detail?: unknown };
    if (!res.ok) throw new Error(`ElevenLabs STT ${res.status}`);
    return String(body.text ?? "").trim();
  }

  async synthesize(text: string, voiceId?: string | null) {
    const voice = encodeURIComponent(voiceId || this.defaultVoiceId);
    const res = await this.fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=opus_48000_64`, {
      method: "POST",
      headers: { "xi-api-key": this.apiKey, "content-type": "application/json" },
      body: JSON.stringify({ text, model_id: this.ttsModel }),
    });
    if (!res.ok) throw new Error(`ElevenLabs TTS ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

/** The "audio" is UTF-8 text: a voice note from the sandbox is just what it says. */
export class FakeSpeechProvider implements SpeechProvider {
  readonly id = "fake" as const;
  readonly synthesized: string[] = [];
  async transcribe(audio: Uint8Array) {
    return new TextDecoder().decode(audio);
  }
  async synthesize(text: string) {
    this.synthesized.push(text);
    return new TextEncoder().encode(`OggS:${text}`);
  }
}
