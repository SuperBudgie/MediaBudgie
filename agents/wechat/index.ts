import type { Agent } from "../../packages/agent/src/contributions.js";

function paragraphs(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Provides an offline preview, formatting action and native list view. */
export function createAgent(): Agent {
  return {
    handlers: {
      channels: new Map([
        [
          "preview",
          (input: string) => ({
            html: paragraphs(input)
              .map(
                (line) =>
                  "<p>" +
                  line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") +
                  "</p>",
              )
              .join("\n"),
          }),
        ],
      ]),
      commands: new Map([["format", (input: string) => paragraphs(input).join("\n\n")]]),
      views: new Map([["templates", () => ({ type: "list", items: ["standard", "compact"] })]]),
    },
  };
}
