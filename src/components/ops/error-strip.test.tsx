// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { providerKeyMissingMessage, providerKeyRejectedMessage } from "@/lib/api";
import { PanelFrame } from "./shared";
import { KnowledgeSettingsCard, type KnowledgeStatusState } from "./knowledge-settings-card";

const MISSING = providerKeyMissingMessage(
  "provider openrouter: API key not set; set OPENROUTER_API_KEY or store a key in config",
);
const REJECTED = providerKeyRejectedMessage(
  "provider custom:http://h/v1 rejected the credential (HTTP 401)",
);

function statusWithError(error: string): KnowledgeStatusState {
  return {
    data: null,
    error,
    loading: false,
    refreshing: false,
    loaded: false,
    refresh: () => Promise.resolve(),
  };
}

afterEach(cleanup);

describe("error strips keep the whole sentence", () => {
  it.each([MISSING, REJECTED])("PanelFrame refresh-failure banner shows it whole: %s", (message) => {
    render(
      <PanelFrame error={message} loaded onRefresh={() => {}}>
        <div>panel content</div>
      </PanelFrame>,
    );
    const el = screen.getByText(message);
    expect(el.className).not.toContain("truncate");
    expect(screen.getByText("panel content")).toBeTruthy();
    expect(screen.getByText(/Retry/)).toBeTruthy();
  });

  it.each([MISSING, REJECTED])("KnowledgeSettingsCard error shows it whole: %s", (message) => {
    render(<KnowledgeSettingsCard status={statusWithError(message)} />);
    const el = screen.getByText(message);
    expect(el.className).not.toContain("truncate");
    expect(screen.getByText(/Retry/)).toBeTruthy();
  });
});
