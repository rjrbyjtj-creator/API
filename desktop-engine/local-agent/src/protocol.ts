export type ServerMessage =
  | { type: "pair.code"; code: string; expiresAt: number }
  | { type: "tool.execute"; id: string; name: string; args: Record<string, unknown> };

export type AgentMessage =
  | { type: "agent.status"; status: "ready" | "busy" }
  | { type: "tool.result"; id: string; ok: boolean; text: string; imageDataUrl?: string };

export interface ToolResult {
  text: string;
  imageDataUrl?: string;
}

export const TOOL_NAMES = [
  "view_screen", "view_region", "move_mouse", "left_click", "right_click",
  "double_click", "drag", "scroll", "type_text", "press_key", "open_url", "wait",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];
export const READ_ONLY_TOOLS = new Set<ToolName>(["view_screen", "view_region", "wait"]);