import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSpeech } from "./useSpeech";

type UtteranceHandler = ((event: SpeechSynthesisEvent) => void) | null;

class MockSpeechSynthesisUtterance {
  text: string;
  voice: SpeechSynthesisVoice | null = null;
  rate = 1;
  onstart: UtteranceHandler = null;
  onend: UtteranceHandler = null;
  onerror: UtteranceHandler = null;

  constructor(text = "") {
    this.text = text;
  }
}

function createVoice(
  voiceURI: string,
  lang: string,
  name = voiceURI,
): SpeechSynthesisVoice {
  return {
    default: false,
    lang,
    localService: true,
    name,
    voiceURI,
  };
}

function createSpeechSynthesisMock(initialVoices: SpeechSynthesisVoice[] = []) {
  let voices = initialVoices;
  const listeners = new Set<EventListener>();

  const synthesis = {
    speaking: false,
    pending: false,
    paused: false,
    onvoiceschanged: null as ((this: SpeechSynthesis, ev: Event) => unknown) | null,
    speak: vi.fn<(utterance: SpeechSynthesisUtterance) => void>(),
    pause: vi.fn(),
    resume: vi.fn(),
    cancel: vi.fn(),
    getVoices: vi.fn(() => voices),
    addEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === "voiceschanged" && typeof listener === "function") {
        listeners.add(listener);
      }
    }),
    removeEventListener: vi.fn(
      (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === "voiceschanged" && typeof listener === "function") {
          listeners.delete(listener);
        }
      },
    ),
    dispatchEvent: vi.fn(() => true),
    setVoices(nextVoices: SpeechSynthesisVoice[]) {
      voices = nextVoices;
    },
    emitVoicesChanged() {
      const event = new Event("voiceschanged");
      listeners.forEach((listener) => listener(event));
      synthesis.onvoiceschanged?.call(
        synthesis as unknown as SpeechSynthesis,
        event,
      );
    },
  };

  return synthesis;
}

type SpeechSynthesisMock = ReturnType<typeof createSpeechSynthesisMock>;

function installSpeechMocks(voices: SpeechSynthesisVoice[] = []) {
  const synthesis = createSpeechSynthesisMock(voices);

  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: synthesis,
  });
  Object.defineProperty(window, "SpeechSynthesisUtterance", {
    configurable: true,
    value: MockSpeechSynthesisUtterance,
  });
  Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
    configurable: true,
    value: MockSpeechSynthesisUtterance,
  });

  return synthesis;
}

function utteranceAt(synthesis: SpeechSynthesisMock, index: number) {
  return synthesis.speak.mock.calls[index][0] as unknown as MockSpeechSynthesisUtterance;
}

function fireUtterance(
  utterance: MockSpeechSynthesisUtterance,
  type: "start" | "end" | "error",
) {
  const handler = utterance[`on${type}`];
  handler?.(new Event(type) as SpeechSynthesisEvent);
}

describe("useSpeech", () => {
  beforeEach(() => {
    installSpeechMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not speak before enable and exposes only the public API", () => {
    const synthesis = window.speechSynthesis as unknown as SpeechSynthesisMock;
    const { result } = renderHook(() => useSpeech());

    act(() => {
      result.current.speak("Do not speak yet.");
    });

    expect(synthesis.speak).not.toHaveBeenCalled();
    expect(result.current.enabled).toBe(false);
    expect(Object.keys(result.current)).toEqual([
      "supported",
      "enabled",
      "speaking",
      "voices",
      "enable",
      "speak",
      "pause",
      "resume",
      "cancel",
    ]);
  });

  it("enables without speaking automatically", () => {
    const synthesis = window.speechSynthesis as unknown as SpeechSynthesisMock;
    const { result } = renderHook(() => useSpeech());

    act(() => {
      result.current.enable();
    });

    expect(result.current.enabled).toBe(true);
    expect(synthesis.speak).not.toHaveBeenCalled();
  });

  it("speaks sentence segments in order without overlap", () => {
    const synthesis = window.speechSynthesis as unknown as SpeechSynthesisMock;
    const { result } = renderHook(() => useSpeech());

    act(() => {
      result.current.enable();
    });
    act(() => {
      result.current.speak("First sentence. Second sentence!");
      result.current.speak("Third sentence?");
    });

    expect(synthesis.speak).toHaveBeenCalledTimes(1);
    expect(utteranceAt(synthesis, 0).text).toBe("First sentence.");

    act(() => {
      fireUtterance(utteranceAt(synthesis, 0), "end");
    });
    expect(synthesis.speak).toHaveBeenCalledTimes(2);
    expect(utteranceAt(synthesis, 1).text).toBe("Second sentence!");

    act(() => {
      fireUtterance(utteranceAt(synthesis, 1), "end");
    });
    expect(synthesis.speak).toHaveBeenCalledTimes(3);
    expect(utteranceAt(synthesis, 2).text).toBe("Third sentence?");
  });

  it("uses an exact voice URI and clamps the configured rate", () => {
    const selected = createVoice("voice-selected", "en-US");
    const synthesis = installSpeechMocks([
      createVoice("voice-zh", "zh-CN"),
      selected,
    ]);
    const { result } = renderHook(() =>
      useSpeech({ voiceURI: "voice-selected", rate: 3 }),
    );

    act(() => {
      result.current.enable();
      result.current.speak("Selected voice.");
    });

    expect(utteranceAt(synthesis, 0).voice).toBe(selected);
    expect(utteranceAt(synthesis, 0).rate).toBe(1.3);
  });

  it.each([
    [0.1, 0.7],
    [Number.NaN, 1],
  ])("validates rate %s as %s", (rate, expected) => {
    const synthesis = window.speechSynthesis as unknown as SpeechSynthesisMock;
    const { result } = renderHook(() => useSpeech({ rate }));

    act(() => {
      result.current.enable();
      result.current.speak("Rate check.");
    });

    expect(utteranceAt(synthesis, 0).rate).toBe(expected);
  });

  it("falls back to a Chinese voice and then the first available voice", () => {
    const first = createVoice("voice-first", "en-US");
    const chinese = createVoice("voice-chinese", "zh-HK");
    const synthesis = installSpeechMocks([first, chinese]);
    const { result } = renderHook(() =>
      useSpeech({ voiceURI: "missing-voice" }),
    );

    act(() => {
      result.current.enable();
      result.current.speak("Chinese fallback.");
    });
    expect(utteranceAt(synthesis, 0).voice).toBe(chinese);

    act(() => {
      fireUtterance(utteranceAt(synthesis, 0), "end");
      synthesis.setVoices([first]);
      synthesis.emitVoicesChanged();
      result.current.speak("First fallback.");
    });
    expect(utteranceAt(synthesis, 1).voice).toBe(first);
  });

  it("pauses, resumes, and cancels browser speech while clearing the queue", () => {
    const synthesis = window.speechSynthesis as unknown as SpeechSynthesisMock;
    const { result } = renderHook(() => useSpeech());

    act(() => {
      result.current.enable();
      result.current.speak("Current. Queued.");
      result.current.pause();
      result.current.resume();
      result.current.cancel();
    });

    expect(synthesis.pause).toHaveBeenCalledTimes(1);
    expect(synthesis.resume).toHaveBeenCalledTimes(1);
    expect(synthesis.cancel).toHaveBeenCalledTimes(1);

    act(() => {
      fireUtterance(utteranceAt(synthesis, 0), "end");
    });
    expect(synthesis.speak).toHaveBeenCalledTimes(1);
    expect(result.current.speaking).toBe(false);
  });

  it("updates speaking state on utterance start, end, and error", () => {
    const synthesis = window.speechSynthesis as unknown as SpeechSynthesisMock;
    const { result } = renderHook(() => useSpeech());

    act(() => {
      result.current.enable();
      result.current.speak("Ends normally. Errors next.");
    });
    expect(result.current.speaking).toBe(false);

    act(() => {
      fireUtterance(utteranceAt(synthesis, 0), "start");
    });
    expect(result.current.speaking).toBe(true);

    act(() => {
      fireUtterance(utteranceAt(synthesis, 0), "end");
    });
    expect(result.current.speaking).toBe(false);

    act(() => {
      fireUtterance(utteranceAt(synthesis, 1), "start");
    });
    expect(result.current.speaking).toBe(true);

    act(() => {
      fireUtterance(utteranceAt(synthesis, 1), "error");
    });
    expect(result.current.speaking).toBe(false);
  });

  it("reports unsupported browsers and keeps every control safe", () => {
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
      configurable: true,
      value: undefined,
    });

    const { result } = renderHook(() => useSpeech());

    expect(result.current.supported).toBe(false);
    expect(result.current.voices).toEqual([]);
    expect(() => {
      act(() => {
        result.current.enable();
        result.current.speak("No browser support.");
        result.current.pause();
        result.current.resume();
        result.current.cancel();
      });
    }).not.toThrow();
  });

  it("updates voices when the browser emits voiceschanged", () => {
    const synthesis = window.speechSynthesis as unknown as SpeechSynthesisMock;
    const { result } = renderHook(() => useSpeech());
    const loadedVoice = createVoice("loaded-later", "zh-CN");

    expect(result.current.voices).toEqual([]);

    act(() => {
      synthesis.setVoices([loadedVoice]);
      synthesis.emitVoicesChanged();
    });

    expect(result.current.voices).toEqual([loadedVoice]);
  });

  it("cancels speech and removes the voiceschanged listener on unmount", () => {
    const synthesis = window.speechSynthesis as unknown as SpeechSynthesisMock;
    const { result, unmount } = renderHook(() => useSpeech());

    act(() => {
      result.current.enable();
      result.current.speak("Clean up this speech.");
    });
    unmount();

    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
    expect(synthesis.removeEventListener).toHaveBeenCalledWith(
      "voiceschanged",
      synthesis.addEventListener.mock.calls[0][1],
    );
  });

  it("uses and restores onvoiceschanged when event listeners are unavailable", () => {
    const synthesis = createSpeechSynthesisMock();
    const previous = vi.fn();
    synthesis.onvoiceschanged = previous;
    Object.assign(synthesis, {
      addEventListener: undefined,
      removeEventListener: undefined,
    });
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: synthesis,
    });

    const { result, unmount } = renderHook(() => useSpeech());
    const loadedVoice = createVoice("fallback-listener", "zh-CN");

    act(() => {
      synthesis.setVoices([loadedVoice]);
      synthesis.emitVoicesChanged();
    });
    expect(result.current.voices).toEqual([loadedVoice]);

    unmount();
    expect(synthesis.onvoiceschanged).toBe(previous);
  });
});
