import { beforeEach, describe, expect, it } from "vitest";
import {
  listCreationDrafts,
  useCreationDraftStore,
} from "./creationDraftStore";

describe("creationDraftStore", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useCreationDraftStore.setState({ drafts: {} });
  });

  it("creates, autosaves and removes a kind-scoped draft", () => {
    const id = useCreationDraftStore.getState().createDraft("command", {
      name: "",
    });
    expect(id).not.toBe("");

    useCreationDraftStore.getState().saveDraft("command", id, {
      name: "Backup",
      assistantMessages: [
        {
          id: "message-1",
          role: "user",
          text: "Add a retry variable",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    const drafts = listCreationDrafts(
      useCreationDraftStore.getState().drafts,
      "command",
    );
    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.payload.name).toBe("Backup");
    expect(drafts[0]?.payload.assistantMessages).toHaveLength(1);

    // Wrong-kind writes are rejected, so one editor cannot poison another.
    useCreationDraftStore.getState().saveDraft("schedule", id, {
      name: "wrong",
    });
    expect(
      useCreationDraftStore.getState().drafts[id]?.payload.name,
    ).toBe("Backup");

    useCreationDraftStore.getState().removeDraft(id);
    expect(useCreationDraftStore.getState().drafts[id]).toBeUndefined();
  });

  it("writes the whole draft registry to localStorage on every mutation", () => {
    const id = useCreationDraftStore.getState().createDraft("workflow", {
      meta: { name: "Nightly flow" },
    });
    const raw = window.localStorage.getItem("procmix.creation-drafts.v1");
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw ?? "[]") as Array<{
      id: string;
      payload: { meta?: { name?: string } };
    }>;
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.id).toBe(id);
    expect(parsed[0]?.payload.meta?.name).toBe("Nightly flow");

    useCreationDraftStore.getState().removeDraft(id);
    expect(window.localStorage.getItem("procmix.creation-drafts.v1")).toBe(
      "[]",
    );
  });
});
