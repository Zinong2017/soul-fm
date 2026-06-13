import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/radio/defaults";
import {
  RADIO_STORAGE_KEY,
  parseStoredState,
  serializeStoredState,
} from "@/lib/radio/storage";
import { usePersistentRadioState } from "./usePersistentRadioState";

function createStorageMock(): Storage {
  const values = new Map<string, string>();

  return {
    get length() {
      return values.size;
    },
    clear: vi.fn(() => values.clear()),
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    key: vi.fn((index: number) => [...values.keys()][index] ?? null),
    removeItem: vi.fn((key: string) => values.delete(key)),
    setItem: vi.fn((key: string, value: string) => values.set(key, value)),
  };
}

describe("usePersistentRadioState", () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createStorageMock();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: storage,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads settings and confirmed memories from versioned storage", () => {
    window.localStorage.setItem(
      RADIO_STORAGE_KEY,
      serializeStoredState({
        settings: { ...DEFAULT_SETTINGS, djName: "Nova" },
        memories: [
          {
            id: "memory-1",
            text: "The listener likes late-night soul.",
            createdAt: "2026-06-13T08:00:00.000Z",
          },
        ],
      }),
    );

    const { result } = renderHook(() => usePersistentRadioState());

    expect(result.current.settings.djName).toBe("Nova");
    expect(result.current.memories).toHaveLength(1);
    expect(result.current.memories[0].text).toBe(
      "The listener likes late-night soul.",
    );
    expect(result.current.storageAvailable).toBe(true);
    expect(Object.keys(result.current)).toEqual([
      "settings",
      "memories",
      "storageAvailable",
      "updateSettings",
      "confirmMemory",
      "updateMemory",
      "deleteMemory",
      "clearMemories",
      "resetSettings",
    ]);
  });

  it("creates and persists a memory only when it is confirmed", async () => {
    const { result } = renderHook(() => usePersistentRadioState());

    expect(result.current.memories).toEqual([]);

    act(() => {
      result.current.confirmMemory("The listener prefers quiet mornings.");
    });

    expect(result.current.memories).toEqual([
      expect.objectContaining({
        id: expect.any(String),
        text: "The listener prefers quiet mornings.",
        createdAt: expect.any(String),
      }),
    ]);

    await waitFor(() => {
      const stored = parseStoredState(
        window.localStorage.getItem(RADIO_STORAGE_KEY),
      );
      expect(stored.memories).toEqual(result.current.memories);
    });
  });

  it("updates, deletes, and clears confirmed memories", () => {
    const { result } = renderHook(() => usePersistentRadioState());

    act(() => {
      result.current.confirmMemory("First memory");
      result.current.confirmMemory("Second memory");
    });

    const [first, second] = result.current.memories;

    act(() => {
      result.current.updateMemory(first.id, "Updated first memory");
    });
    expect(result.current.memories[0].text).toBe("Updated first memory");

    act(() => {
      result.current.deleteMemory(second.id);
    });
    expect(result.current.memories.map(({ id }) => id)).toEqual([first.id]);

    act(() => {
      result.current.clearMemories();
    });
    expect(result.current.memories).toEqual([]);
  });

  it("updates settings and resets them to fresh defaults", () => {
    const { result } = renderHook(() => usePersistentRadioState());

    act(() => {
      result.current.updateSettings({ djName: "Nova", ttsRate: 1.25 });
    });
    expect(result.current.settings.djName).toBe("Nova");
    expect(result.current.settings.ttsRate).toBe(1.25);

    act(() => {
      result.current.resetSettings();
    });
    expect(result.current.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.current.settings).not.toBe(DEFAULT_SETTINGS);
    expect(result.current.settings.schedule).not.toBe(DEFAULT_SETTINGS.schedule);
  });

  it("marks storage unavailable when reading localStorage throws", () => {
    vi.spyOn(storage, "getItem").mockImplementation(() => {
      throw new DOMException("Storage is unavailable", "SecurityError");
    });

    const { result } = renderHook(() => usePersistentRadioState());

    expect(result.current.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.current.memories).toEqual([]);
    expect(result.current.storageAvailable).toBe(false);
  });

  it("marks storage unavailable when a quota write throws", async () => {
    vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });

    const { result } = renderHook(() => usePersistentRadioState());

    await waitFor(() => {
      expect(result.current.storageAvailable).toBe(false);
    });

    expect(() => {
      act(() => {
        result.current.updateSettings({ djName: "In-memory DJ" });
      });
    }).not.toThrow();
    expect(result.current.settings.djName).toBe("In-memory DJ");
  });
});
