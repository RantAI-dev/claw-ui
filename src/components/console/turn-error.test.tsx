// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { providerKeyMissingMessage, providerKeyRejectedMessage } from "@/lib/api";
import { TurnError } from "./transcript";

/**
 * A failed turn keeps every word of its error: the console's own missing- and
 * rejected-key sentences are visible in full without opening Details, and a
 * dangling lead-in ("… failed. Attempts:") stays today's look — a clean
 * headline, the lead-in plus the attempts in Details.
 */
function everyWordAppears(container: HTMLElement, input: string) {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\w\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
  // textContent concatenates elements without whitespace ("failed.Details"),
  // so walk the text nodes and join with a space.
  const texts: string[] = [];
  const walker = container.ownerDocument.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) texts.push(node.textContent ?? "");
  const shown = new Set(norm(texts.join(" ")));
  for (const word of norm(input)) {
    expect(shown.has(word), `missing word: ${word}`).toBe(true);
  }
}

afterEach(cleanup);

describe("TurnError", () => {
  it("shows the missing-key action without opening Details", () => {
    const message = providerKeyMissingMessage(
      "provider openai: API key not set; set OPENAI_API_KEY or store a key in config",
    );
    expect(message).toBe("No API key is set for openai. Add it in Providers (OPENAI_API_KEY).");
    const { container } = render(<TurnError message={message} />);
    const action = screen.getByText(/Add it in Providers \(OPENAI_API_KEY\)\./);
    expect(action.closest(".turn-error-head")).not.toBeNull();
    expect(container.querySelector("details")).toBeNull();
    everyWordAppears(container, message);
  });

  it("shows the rejected-key parenthetical without opening Details", () => {
    const detail = "provider custom:http://h/v1 rejected the credential (HTTP 401)";
    const message = providerKeyRejectedMessage(detail);
    const { container } = render(<TurnError message={message} />);
    const parenthetical = screen.getByText(new RegExp(`\\(${detail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)`));
    expect(parenthetical.closest(".turn-error-head")).not.toBeNull();
    everyWordAppears(container, message);
  });

  it("keeps today's look for a multi-line gateway report", () => {
    const message = "All providers failed. Attempts:\n- a\n- b";
    const { container } = render(<TurnError message={message} />);
    // Clean headline; the lead-in and both attempts behind Details.
    expect(screen.getByText("All providers failed.").closest(".turn-error-head")).not.toBeNull();
    const pre = container.querySelector("details pre");
    expect(pre?.textContent).toContain("Attempts:");
    expect(pre?.textContent).toContain("- a");
    expect(pre?.textContent).toContain("- b");
    everyWordAppears(container, message);
  });
});
