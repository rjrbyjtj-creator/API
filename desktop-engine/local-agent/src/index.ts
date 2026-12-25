import "dotenv/config";
import { AgentConnection, parseAgentConfig } from "./connection.js";
import { closeApprovalInput } from "./approval.js";

const config = parseAgentConfig(process.env);
const agent = new AgentConnection(config);

console.log("Madar Desktop Engine — local runtime");
console.log("Only the existing Render API receives the outbound secure connection.");
console.log("Mutating desktop actions require confirmation in this terminal.");
console.log("Press Ctrl+C to stop.\n");

agent.start();

let stopping = false;
function shutdown(): void {
  if (stopping) return;
  stopping = true;
  console.log("\nStopping Madar Local Agent...");
  agent.stop();
  closeApprovalInput();
  setTimeout(() => process.exit(0), 100).unref();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);