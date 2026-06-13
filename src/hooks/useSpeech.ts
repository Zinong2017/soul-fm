"use client";

import { useEffect, useRef, useState } from "react";

interface UseSpeechOptions {
  voiceURI?: string;
  rate?: number;
}

function getSpeechSynthesis(): SpeechSynthesis | null {
  if (
    typeof window === "undefined" ||
    !window.speechSynthesis ||
    typeof window.SpeechSynthesisUtterance !== "function"
  ) {
    return null;
  }

  return window.speechSynthesis;
}

function clampRate(rate: number): number {
  if (!Number.isFinite(rate)) {
    return 1;
  }

  return Math.min(1.3, Math.max(0.7, rate));
}

function splitSentences(text: string): string[] {
  return (
    text.match(/[^.!?。！？]+[.!?。！？]+|[^.!?。！？]+$/g)?.map((part) =>
      part.trim(),
    ) ?? []
  ).filter(Boolean);
}

function selectVoice(
  voices: SpeechSynthesisVoice[],
  voiceURI: string,
): SpeechSynthesisVoice | null {
  return (
    voices.find((voice) => voice.voiceURI === voiceURI) ??
    voices.find((voice) => voice.lang.toLowerCase().startsWith("zh-cn")) ??
    voices.find((voice) => voice.lang.toLowerCase().startsWith("zh")) ??
    voices[0] ??
    null
  );
}

export function useSpeech({ voiceURI = "", rate = 1 }: UseSpeechOptions = {}) {
  const synthesis = getSpeechSynthesis();
  const supported = synthesis !== null;
  const [enabled, setEnabled] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() =>
    synthesis?.getVoices() ?? [],
  );
  const enabledRef = useRef(false);
  const mountedRef = useRef(true);
  const voicesRef = useRef(voices);
  const voiceURIRef = useRef(voiceURI);
  const rateRef = useRef(rate);
  const queueRef = useRef<string[]>([]);
  const currentRef = useRef<SpeechSynthesisUtterance | null>(null);

  function playNext() {
    const browserSpeech = getSpeechSynthesis();
    if (!browserSpeech || currentRef.current || !enabledRef.current) {
      return;
    }

    const text = queueRef.current.shift();
    if (!text) {
      return;
    }

    const utterance = new window.SpeechSynthesisUtterance(text);
    utterance.voice = selectVoice(voicesRef.current, voiceURIRef.current);
    utterance.rate = clampRate(rateRef.current);
    currentRef.current = utterance;

    utterance.onstart = () => {
      if (currentRef.current === utterance && mountedRef.current) {
        setSpeaking(true);
      }
    };

    const finish = () => {
      if (currentRef.current !== utterance) {
        return;
      }

      currentRef.current = null;
      if (mountedRef.current) {
        setSpeaking(false);
      }
      playNext();
    };

    utterance.onend = finish;
    utterance.onerror = finish;
    browserSpeech.speak(utterance);
  }

  useEffect(() => {
    voiceURIRef.current = voiceURI;
    rateRef.current = rate;
  }, [rate, voiceURI]);

  useEffect(() => {
    mountedRef.current = true;
    const browserSpeech = getSpeechSynthesis();
    if (!browserSpeech) {
      return () => {
        mountedRef.current = false;
      };
    }

    const updateVoices = () => {
      const nextVoices = browserSpeech.getVoices();
      voicesRef.current = nextVoices;
      setVoices(nextVoices);
    };

    updateVoices();

    const addEventListener = browserSpeech.addEventListener;
    const removeEventListener = browserSpeech.removeEventListener;
    let previousHandler: typeof browserSpeech.onvoiceschanged = null;
    let fallbackHandler: typeof browserSpeech.onvoiceschanged = null;

    if (typeof addEventListener === "function") {
      addEventListener.call(browserSpeech, "voiceschanged", updateVoices);
    } else {
      previousHandler = browserSpeech.onvoiceschanged;
      fallbackHandler = function (event) {
        updateVoices();
        previousHandler?.call(browserSpeech, event);
      };
      browserSpeech.onvoiceschanged = fallbackHandler;
    }

    return () => {
      mountedRef.current = false;
      queueRef.current = [];
      currentRef.current = null;
      browserSpeech.cancel();

      if (
        typeof addEventListener === "function" &&
        typeof removeEventListener === "function"
      ) {
        removeEventListener.call(browserSpeech, "voiceschanged", updateVoices);
      } else if (browserSpeech.onvoiceschanged === fallbackHandler) {
        browserSpeech.onvoiceschanged = previousHandler;
      }
    };
  }, []);

  function enable() {
    enabledRef.current = true;
    setEnabled(true);
  }

  function speak(text: string) {
    if (!enabledRef.current || !getSpeechSynthesis()) {
      return;
    }

    queueRef.current.push(...splitSentences(text));
    playNext();
  }

  function pause() {
    getSpeechSynthesis()?.pause();
  }

  function resume() {
    getSpeechSynthesis()?.resume();
  }

  function cancel() {
    queueRef.current = [];
    currentRef.current = null;
    setSpeaking(false);
    getSpeechSynthesis()?.cancel();
  }

  return {
    supported,
    enabled,
    speaking,
    voices,
    enable,
    speak,
    pause,
    resume,
    cancel,
  };
}
