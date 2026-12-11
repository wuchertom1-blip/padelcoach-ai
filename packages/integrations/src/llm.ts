import Anthropic from "@anthropic-ai/sdk";

/**
 * Provider-neutral shape of a chat with tools. The API's agent loop only speaks this;
 * the Anthropic provider maps it to the Messages API, the fake provider answers from rules
 * (demo without a key, unit and e2e tests).
 */
export type LlmBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; toolUseId: string; content: string; isError?: boolean }
  /** A provider block the loop must send back unchanged within the turn (thinking, fallback markers…). */
  | { type: "opaque"; data: unknown };

export interface LlmMessage {
  role: "user" | "assistant";
  content: LlmBlock[];
}

export interface LlmTool {
  name: string;
  description: string;
  /** JSON Schema of the input object. */
  inputSchema: Record<string, unknown>;
}

export type LlmTier = "router" | "agent";

export interface LlmRequest {
  tier: LlmTier;
  /** Stable instructions (cached). */
  system: string;
  /** Per-request context (date, coach name), sent after the cached part. */
  context?: string;
  tools: LlmTool[];
  messages: LlmMessage[];
  maxTokens?: number;
  /** Called with each piece of visible text as it is generated. */
  onText?: (delta: string) => void;
  signal?: AbortSignal;
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface LlmResponse {
  content: LlmBlock[];
  stopReason: "end_turn" | "tool_use" | "max_tokens" | "refusal" | "other";
  usage: LlmUsage;
  model: string;
}

export interface LlmProvider {
  readonly id: string;
  complete(req: LlmRequest): Promise<LlmResponse>;
}

/** US dollars per million tokens: [input, output]. Cache reads cost 10 % of input, writes 125 %. */
const PRICES: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-fable-5-2": [8, 40],
};

/** Cost in micro-dollars (1e-6 USD), for the per-coach monthly budget. */
export function llmCostMicros(model: string, u: LlmUsage): number {
  const [inp, out] = PRICES[model] ?? [4, 20];
  return Math.round(
    u.inputTokens * inp + u.outputTokens * out + u.cacheReadTokens * inp * 0.1 + u.cacheWriteTokens * inp * 1.25,
  );
}

// ---------------------------------------------------------------------------
// Anthropic (official SDK)
// ---------------------------------------------------------------------------
type BetaParam = Anthropic.Beta.Messages.BetaContentBlockParam;

function toAnthropicContent(blocks: LlmBlock[]): BetaParam[] {
  return blocks.map((b): BetaParam => {
    switch (b.type) {
      case "text":
        return { type: "text", text: b.text };
      case "tool_use":
        return { type: "tool_use", id: b.id, name: b.name, input: b.input as Record<string, unknown> };
      case "tool_result":
        return { type: "tool_result", tool_use_id: b.toolUseId, content: b.content, is_error: b.isError ?? false };
      case "opaque":
        return b.data as BetaParam;
    }
  });
}

function fromAnthropicContent(blocks: Anthropic.Beta.Messages.BetaContentBlock[]): LlmBlock[] {
  return blocks.map((b): LlmBlock => {
    if (b.type === "text") return { type: "text", text: b.text };
    if (b.type === "tool_use") return { type: "tool_use", id: b.id, name: b.name, input: b.input };
    // thinking, redacted_thinking, fallback… go back verbatim inside the same turn.
    return { type: "opaque", data: b };
  });
}

export interface AnthropicLlmOptions {
  apiKey?: string;
  agentModel: string;
  routerModel: string;
}

export class AnthropicLlmProvider implements LlmProvider {
  readonly id = "anthropic";
  private client: Anthropic;

  constructor(private opts: AnthropicLlmOptions) {
    this.client = new Anthropic(opts.apiKey ? { apiKey: opts.apiKey } : {});
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    const model = req.tier === "router" ? this.opts.routerModel : this.opts.agentModel;
    const system: Anthropic.Beta.Messages.BetaTextBlockParam[] = [
      { type: "text", text: req.system, cache_control: { type: "ephemeral" } },
    ];
    if (req.context) system.push({ type: "text", text: req.context });
    const stream = this.client.beta.messages.stream(
      {
        model,
        max_tokens: req.maxTokens ?? (req.tier === "router" ? 2000 : 16000),
        // Opus 5.5 always thinks; effort is the depth control (routing is a quick choice).
        thinking: { type: "adaptive" },
        output_config: { effort: req.tier === "router" ? "low" : "medium" },
        // On a safety decline the API retries on a fallback model inside the same call.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system,
        tools: req.tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema,
          eager_input_streaming: true,
        })),
        messages: req.messages.map((m) => ({ role: m.role, content: toAnthropicContent(m.content) })),
      },
      { signal: req.signal },
    );
    if (req.onText) stream.on("text", (delta) => req.onText!(delta));
    const msg = await stream.finalMessage();
    const stop = msg.stop_reason;
    return {
      content: fromAnthropicContent(msg.content),
      stopReason:
        stop === "end_turn" || stop === "tool_use" || stop === "max_tokens" || stop === "refusal" ? stop : "other",
      usage: {
        inputTokens: msg.usage.input_tokens,
        outputTokens: msg.usage.output_tokens,
        cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: msg.usage.cache_creation_input_tokens ?? 0,
      },
      model: msg.model,
    };
  }
}
