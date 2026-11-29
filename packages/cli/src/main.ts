#!/usr/bin/env node
import { CommanderError } from "commander";
import { createProgram } from "./program.js";

async function main(): Promise<void> {
  await createProgram().parseAsync(process.argv);
}

main().catch((error: unknown) => {
  // Commander already prints its diagnostics. MCP reserves stdout for protocol messages.
  if (error instanceof CommanderError) {
    process.exitCode = error.exitCode;
    return;
  }
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
