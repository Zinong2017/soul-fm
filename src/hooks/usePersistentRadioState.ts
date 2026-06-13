"use client";

import { useCallback, useEffect, useState } from "react";
import {
  RADIO_STORAGE_KEY,
  parseStoredState,
  serializeStoredState,
  type PersistentRadioState,
} from "@/lib/radio/storage";
import type { ConfirmedMemory, RadioSettings } from "@/lib/radio/types";

interface RadioState extends PersistentRadioState {
  storageAvailable: boolean;
}

function loadInitialState(): RadioState {
  if (typeof window === "undefined") {
    return { ...parseStoredState(null), storageAvailable: false };
  }

  try {
    return {
      ...parseStoredState(window.localStorage.getItem(RADIO_STORAGE_KEY)),
      storageAvailable: true,
    };
  } catch {
    return { ...parseStoredState(null), storageAvailable: false };
  }
}

function createMemoryId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
      return crypto.randomUUID();
    }
  } catch {
    // Fall through to a local identifier when secure randomness is unavailable.
  }

  return `memory-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function usePersistentRadioState() {
  const [state, setState] = useState<RadioState>(loadInitialState);

  useEffect(() => {
    if (!state.storageAvailable) {
      return;
    }

    try {
      window.localStorage.setItem(
        RADIO_STORAGE_KEY,
        serializeStoredState({
          settings: state.settings,
          memories: state.memories,
        }),
      );
    } catch {
      queueMicrotask(() => {
        setState((current) =>
          current.storageAvailable
            ? { ...current, storageAvailable: false }
            : current,
        );
      });
    }
  }, [state.memories, state.settings, state.storageAvailable]);

  const updateSettings = useCallback((updates: Partial<RadioSettings>) => {
    setState((current) => ({
      ...current,
      settings: { ...current.settings, ...updates },
    }));
  }, []);

  const confirmMemory = useCallback((text: string) => {
    const memory: ConfirmedMemory = {
      id: createMemoryId(),
      text,
      createdAt: new Date().toISOString(),
    };

    setState((current) => ({
      ...current,
      memories: [...current.memories, memory],
    }));
  }, []);

  const updateMemory = useCallback((id: string, text: string) => {
    setState((current) => ({
      ...current,
      memories: current.memories.map((memory) =>
        memory.id === id ? { ...memory, text } : memory,
      ),
    }));
  }, []);

  const deleteMemory = useCallback((id: string) => {
    setState((current) => ({
      ...current,
      memories: current.memories.filter((memory) => memory.id !== id),
    }));
  }, []);

  const clearMemories = useCallback(() => {
    setState((current) => ({ ...current, memories: [] }));
  }, []);

  const resetSettings = useCallback(() => {
    setState((current) => ({
      ...current,
      settings: parseStoredState(null).settings,
    }));
  }, []);

  return {
    settings: state.settings,
    memories: state.memories,
    storageAvailable: state.storageAvailable,
    updateSettings,
    confirmMemory,
    updateMemory,
    deleteMemory,
    clearMemories,
    resetSettings,
  };
}
