import type { AgentPersona } from "../ai/student-agent.js";
import type { Deps } from "../context.js";

/** The coach's enabled agent for a student-facing channel (WhatsApp), if any. */
export function dbPersona(deps: Deps) {
  return async (coachId: string, channel: "whatsapp"): Promise<AgentPersona | undefined> => {
    const [a] = await deps.sql`
      select name, address, emojis, instructions, tools from custom_agents
      where coach_id = ${coachId} and enabled and ${channel} = any(channels) order by updated_at desc limit 1`;
    if (!a) return undefined;
    return {
      name: a.name as string,
      tone: { address: a.address as "tu" | "vous", emojis: a.emojis as boolean },
      instructions: a.instructions as string,
      tools: a.tools as string[],
    };
  };
}
