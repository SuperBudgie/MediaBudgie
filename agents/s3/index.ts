import type { Agent } from "../../packages/agent/src/contributions.js";

/** Projects a relative object key to a URL path without accessing any bucket. */
export function createAgent(): Agent {
  return {
    handlers: {
      storage: new Map([
        [
          "objects",
          (input: string) => {
            const parts = input.split("/");
            if (
              parts.some((part) => !part || part === "." || part === ".." || part.includes("\\"))
            ) {
              throw new Error("Invalid object key");
            }
            return { key: input, path: parts.map(encodeURIComponent).join("/") };
          },
        ],
      ]),
    },
  };
}
