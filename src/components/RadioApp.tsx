"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { usePersistentRadioState } from "@/hooks/usePersistentRadioState";
import { useSpeech } from "@/hooks/useSpeech";
import { DEFAULT_SETTINGS } from "@/lib/radio/defaults";
import { getProgramForHour } from "@/lib/radio/schedule";
import type {
  ChatMessage,
  MemoryCandidate,
  MusicIntent,
  ProgramId,
  RadioStreamEvent,
  Track,
} from "@/lib/radio/types";
import styles from "./radio.module.css";

export interface RadioAppProps {
  now?: Date;
  currentHour?: number;
}

type RadioStatus = "空闲" | "连接中" | "播报中" | "就绪" | "错误";
type MusicStatus = "空闲" | "搜索中" | "就绪" | "不可用";

const OPENING_MESSAGE = "请根据当前节目自然地开始今天的播报。";

function createMessage(role: ChatMessage["role"], content: string): ChatMessage {
  return {
    id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    role,
    content,
  };
}

function parseList(value: string): string[] {
  return value
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function publicRadioError(code: string): string {
  if (code === "missing_configuration") {
    return "未配置 AI 服务。请在服务端设置 DEEPSEEK_API_KEY 后重试。";
  }

  return "AI 电台暂时不可用，请稍后重试。";
}

function isStreamEvent(value: unknown): value is RadioStreamEvent {
  return Boolean(
    value &&
      typeof value === "object" &&
      "type" in value &&
      typeof value.type === "string",
  );
}

export function RadioApp({ now, currentHour }: RadioAppProps) {
  const {
    settings,
    memories,
    storageAvailable,
    updateSettings,
    confirmMemory,
    updateMemory,
    deleteMemory,
    clearMemories,
    resetSettings,
  } = usePersistentRadioState();
  const speech = useSpeech({
    voiceURI: settings.ttsVoiceURI,
    rate: settings.ttsRate,
  });
  const [currentMoment, setCurrentMoment] = useState(() => now ?? new Date());
  const hour = currentHour ?? now?.getHours() ?? currentMoment.getHours();
  const defaultProgram = getProgramForHour(hour);
  const program =
    settings.schedule.find((slot) => slot.id === defaultProgram.id) ??
    defaultProgram;
  const displayTime = (now ?? currentMoment).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [liveAssistant, setLiveAssistant] = useState("");
  const [candidate, setCandidate] = useState<MemoryCandidate | null>(null);
  const [track, setTrack] = useState<Track | null>(null);
  const [radioStatus, setRadioStatus] = useState<RadioStatus>("空闲");
  const [musicStatus, setMusicStatus] = useState<MusicStatus>("空闲");
  const [radioError, setRadioError] = useState("");
  const [musicMessage, setMusicMessage] = useState("");
  const [started, setStarted] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [genreDraft, setGenreDraft] = useState(() =>
    settings.musicGenres.join(", "),
  );
  const [languageDraft, setLanguageDraft] = useState(() =>
    settings.musicLanguages.join(", "),
  );
  const [blockedDraft, setBlockedDraft] = useState(() =>
    settings.blockedGenres.join(", "),
  );
  const requestController = useRef<AbortController | null>(null);
  const musicController = useRef<AbortController | null>(null);
  const playbackAuthorized = useRef(false);
  const radioRequestVersion = useRef(0);
  const musicRequestVersion = useRef(0);
  const ttsEnabled = useRef(settings.ttsEnabled);
  const messagesRef = useRef<ChatMessage[]>([]);

  useEffect(() => {
    ttsEnabled.current = settings.ttsEnabled;
  }, [settings.ttsEnabled]);

  useEffect(() => {
    if (now || currentHour !== undefined) return;
    const timer = window.setInterval(() => setCurrentMoment(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, [currentHour, now]);

  useEffect(() => {
    return () => {
      radioRequestVersion.current += 1;
      musicRequestVersion.current += 1;
      requestController.current?.abort();
      musicController.current?.abort();
    };
  }, []);

  const visibleMessages = useMemo(
    () => messages.filter((message) => message.content.trim()),
    [messages],
  );

  async function searchMusic(intent: MusicIntent) {
    musicController.current?.abort();
    const controller = new AbortController();
    musicController.current = controller;
    const requestVersion = ++musicRequestVersion.current;
    const isCurrent = () => requestVersion === musicRequestVersion.current;
    setMusicStatus("搜索中");
    setMusicMessage(intent.reason);
    try {
      const response = await fetch(
        `/api/music/search?q=${encodeURIComponent(intent.query)}`,
        { signal: controller.signal },
      );
      const payload = (await response.json()) as {
        tracks?: Track[];
        status?: string;
        message?: string;
      };

      if (!isCurrent()) return;

      if (!response.ok || payload.status === "music_unavailable") {
        setMusicStatus("不可用");
        setMusicMessage(
          payload.message ?? "音乐服务暂时不可用，可以继续与 DJ 对话。",
        );
        return;
      }

      const nextTrack = payload.tracks?.[0] ?? null;
      setTrack(nextTrack);
      setMusicStatus(nextTrack ? "就绪" : "不可用");
      setMusicMessage(nextTrack ? intent.reason : "没有找到合适的曲目。" );
    } catch {
      if (!isCurrent() || controller.signal.aborted) return;
      setMusicStatus("不可用");
      setMusicMessage("音乐服务暂时不可用，可以继续与 DJ 对话。");
    }
  }

  async function requestBroadcast(nextMessages: ChatMessage[]) {
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    const requestVersion = ++radioRequestVersion.current;
    const isCurrent = () => requestVersion === radioRequestVersion.current;
    setRadioStatus("连接中");
    setRadioError("");
    setLiveAssistant("");
    let assistantText = "";
    let buffer = "";
    let errorSeen = false;

    const handleEvent = (event: RadioStreamEvent) => {
      if (!isCurrent()) return;
      if (event.type === "text_delta") {
        assistantText += event.delta;
        setLiveAssistant(assistantText);
        setRadioStatus("播报中");
      } else if (event.type === "segment_end") {
        if (playbackAuthorized.current && ttsEnabled.current) {
          speech.speak(event.text);
        }
      } else if (event.type === "music_intent") {
        void searchMusic(event.value);
      } else if (event.type === "memory_candidate") {
        setCandidate(event.value);
      } else if (event.type === "error") {
        errorSeen = true;
        setRadioError(publicRadioError(event.code));
        setRadioStatus("错误");
      } else if (event.type === "done") {
        if (!errorSeen) setRadioStatus("就绪");
      }
    };

    const parseLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const value: unknown = JSON.parse(trimmed);
        if (isStreamEvent(value)) handleEvent(value);
      } catch {
        // Ignore malformed or unknown stream lines and continue the broadcast.
      }
    };

    try {
      const response = await fetch("/api/radio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          program,
          settings,
          memories,
          messages: nextMessages.slice(-12),
        }),
        signal: controller.signal,
      });

      if (!isCurrent()) return;

      if (!response.body) {
        throw new Error("Radio stream is unavailable");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (!isCurrent()) {
          await reader.cancel();
          return;
        }
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        lines.forEach(parseLine);
        if (done) break;
      }
      parseLine(buffer);

      if (!response.ok && !errorSeen) {
        throw new Error("Radio request failed");
      }

      if (assistantText && isCurrent()) {
        const assistantMessage = createMessage("assistant", assistantText);
        messagesRef.current = [...messagesRef.current, assistantMessage];
        setMessages(messagesRef.current);
        setLiveAssistant("");
      }

      if (isCurrent() && !errorSeen) setRadioStatus("就绪");
    } catch (error) {
      if (!isCurrent() || controller.signal.aborted) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
      setRadioError("AI 电台暂时不可用，请稍后重试。");
      setRadioStatus("错误");
    }
  }

  function sendUserMessage(content: string) {
    const userMessage = createMessage("user", content);
    const nextMessages = [...messagesRef.current, userMessage];
    messagesRef.current = nextMessages;
    setMessages(nextMessages);
    void requestBroadcast(nextMessages);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draft.trim();
    if (!content) return;
    setDraft("");
    sendUserMessage(content);
  }

  function handleStart() {
    if (started) return;
    playbackAuthorized.current = true;
    setStarted(true);
    speech.enable();
    const opening = createMessage("user", OPENING_MESSAGE);
    void requestBroadcast([...messagesRef.current, opening]);
  }

  function updateProgram(
    id: ProgramId,
    field: "title" | "tone",
    value: string,
  ) {
    updateSettings({
      schedule: settings.schedule.map((slot) =>
        slot.id === id ? { ...slot, [field]: value } : slot,
      ),
    });
  }

  return (
    <main className={styles.shell}>
      <header className={styles.masthead}>
        <a className={styles.brand} href="#top" aria-label="Soul FM 首页">
          <span className={styles.signal} aria-hidden="true" />
          SOUL FM
        </a>
        <p>24 小时 AI 陪伴电台</p>
        <span className={styles.clock}>{displayTime}</span>
      </header>

      <section className={styles.hero} id="top">
        <div className={styles.onAir}>
          <span>ON AIR</span>
          <strong>{settings.djName}</strong>
        </div>
        <p className={styles.eyebrow}>NOW BROADCASTING · 现在播出</p>
        <h1>{program.title}</h1>
        <p className={styles.tone}>{program.tone}</p>
        <div className={styles.statusRow} aria-live="polite">
          <span>电台状态：{radioStatus}</span>
          <span>音乐状态：{musicStatus}</span>
          <span>{storageAvailable ? "记忆已存于本机" : "本机记忆不可用"}</span>
        </div>
        <div className={styles.controls}>
          <button className={styles.primaryButton} onClick={handleStart}>
            {started ? "电台已开启" : "开始播放"}
          </button>
          <button type="button" onClick={speech.pause} disabled={!started}>
            暂停语音
          </button>
          <button type="button" onClick={speech.resume} disabled={!started}>
            继续语音
          </button>
          <button type="button" onClick={speech.cancel} disabled={!started}>
            停止语音
          </button>
        </div>
        {!speech.supported && (
          <p className={styles.notice}>当前浏览器不支持语音播报，文字对话仍可使用。</p>
        )}
      </section>

      <div className={styles.contentGrid}>
        <section className={styles.chatPanel} aria-labelledby="chat-title">
          <div className={styles.sectionHeading}>
            <div>
              <p className={styles.eyebrow}>LIVE LINE · 直播连线</p>
              <h2 id="chat-title">和 {settings.djName} 说点什么</h2>
            </div>
            <span>{speech.speaking ? "正在播音" : "文字在线"}</span>
          </div>

          <div className={styles.messages}>
            {visibleMessages.length === 0 && !liveAssistant && (
              <div className={styles.emptyMessage}>
                <span>00:00</span>
                <p>夜色、通勤、发呆或工作，都可以从一句话开始。</p>
              </div>
            )}
            {visibleMessages.map((message) => (
              <article
                className={
                  message.role === "user" ? styles.userMessage : styles.djMessage
                }
                key={message.id}
              >
                <span>{message.role === "user" ? "你" : settings.djName}</span>
                <p>{message.content}</p>
              </article>
            ))}
            {liveAssistant && (
              <article className={styles.djMessage}>
                <span>{settings.djName} · LIVE</span>
                <p>{liveAssistant}</p>
              </article>
            )}
          </div>

          {radioError && <p className={styles.error}>{radioError}</p>}
          {candidate && (
            <aside className={styles.memoryCandidate}>
              <span>建议记住</span>
              <strong>{candidate.text}</strong>
              <p>{candidate.reason}</p>
              <div>
                <button
                  type="button"
                  onClick={() => {
                    confirmMemory(candidate.text);
                    setCandidate(null);
                  }}
                >
                  记住
                </button>
                <button type="button" onClick={() => setCandidate(null)}>
                  忽略
                </button>
              </div>
            </aside>
          )}

          <form className={styles.chatForm} onSubmit={handleSubmit}>
            <label htmlFor="listener-message">给 DJ 留言</label>
            <div>
              <input
                id="listener-message"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="比如：今天有点累，放首轻一点的歌"
                maxLength={4000}
              />
              <button type="submit">发送</button>
            </div>
          </form>
        </section>

        <aside className={styles.sideColumn}>
          <section className={styles.trackPanel} aria-labelledby="track-title">
            <div className={styles.record} aria-hidden="true">
              <span />
            </div>
            <p className={styles.eyebrow}>NOW PLAYING · 正在选曲</p>
            <h2 id="track-title">{track?.name ?? "尚未选曲"}</h2>
            {track ? (
              <>
                <p>{track.artist}</p>
                {track.audioUrl && <audio controls src={track.audioUrl} />}
                <a href={track.externalUrl} target="_blank" rel="noreferrer">
                  在网易云音乐打开
                </a>
              </>
            ) : (
              <p>告诉 DJ 你此刻的心情，它会尝试找一首合适的歌。</p>
            )}
            {musicMessage && <p className={styles.musicMessage}>{musicMessage}</p>}
          </section>

          <details className={styles.settingsPanel}>
            <summary>电台设置</summary>
            <div className={styles.settingsBody}>
              <label>
                DJ 名称
                <input
                  value={settings.djName}
                  onChange={(event) => updateSettings({ djName: event.target.value })}
                />
              </label>
              <label>
                DJ 人格
                <textarea
                  value={settings.personaPrompt}
                  onChange={(event) =>
                    updateSettings({ personaPrompt: event.target.value })
                  }
                />
              </label>
              <label>
                偏好音乐类型
                <input
                  value={genreDraft}
                  onChange={(event) => {
                    setGenreDraft(event.target.value);
                    updateSettings({ musicGenres: parseList(event.target.value) });
                  }}
                />
              </label>
              <label>
                偏好语言
                <input
                  value={languageDraft}
                  onChange={(event) => {
                    setLanguageDraft(event.target.value);
                    updateSettings({ musicLanguages: parseList(event.target.value) });
                  }}
                />
              </label>
              <label>
                屏蔽音乐类型
                <input
                  value={blockedDraft}
                  onChange={(event) => {
                    setBlockedDraft(event.target.value);
                    updateSettings({ blockedGenres: parseList(event.target.value) });
                  }}
                />
              </label>
              <div className={styles.twoColumns}>
                <label>
                  回复长度
                  <select
                    value={settings.responseLength}
                    onChange={(event) =>
                      updateSettings({
                        responseLength: event.target.value as "short" | "medium",
                      })
                    }
                  >
                    <option value="short">简短</option>
                    <option value="medium">适中</option>
                  </select>
                </label>
                <label>
                  主动程度
                  <select
                    value={settings.initiative}
                    onChange={(event) =>
                      updateSettings({
                        initiative: event.target.value as
                          | "quiet"
                          | "balanced"
                          | "active",
                      })
                    }
                  >
                    <option value="quiet">安静</option>
                    <option value="balanced">平衡</option>
                    <option value="active">主动</option>
                  </select>
                </label>
              </div>
              <label>
                清晨节目标题
                <input
                  value={settings.schedule.find((slot) => slot.id === "morning")?.title ?? ""}
                  onChange={(event) =>
                    updateProgram("morning", "title", event.target.value)
                  }
                />
              </label>
              <label>
                深夜节目语气
                <textarea
                  value={settings.schedule.find((slot) => slot.id === "late-night")?.tone ?? ""}
                  onChange={(event) =>
                    updateProgram("late-night", "tone", event.target.value)
                  }
                />
              </label>
              <label className={styles.checkLabel}>
                <input
                  type="checkbox"
                  checked={settings.ttsEnabled}
                  onChange={(event) => {
                    ttsEnabled.current = event.target.checked;
                    if (!event.target.checked) speech.cancel();
                    updateSettings({ ttsEnabled: event.target.checked });
                  }}
                />
                启用语音播报
              </label>
              <div className={styles.twoColumns}>
                <label>
                  语音
                  <select
                    value={settings.ttsVoiceURI}
                    onChange={(event) =>
                      updateSettings({ ttsVoiceURI: event.target.value })
                    }
                  >
                    <option value="">自动选择</option>
                    {speech.voices.map((voice) => (
                      <option key={voice.voiceURI} value={voice.voiceURI}>
                        {voice.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  语速
                  <input
                    type="number"
                    min="0.7"
                    max="1.3"
                    step="0.1"
                    value={settings.ttsRate}
                    onChange={(event) =>
                      updateSettings({ ttsRate: Number(event.target.value) })
                    }
                  />
                </label>
              </div>

              <div className={styles.memoryList}>
                <h3>已确认记忆</h3>
                {memories.length === 0 && <p>还没有保存任何记忆。</p>}
                {memories.map((memory, index) => (
                  <div key={memory.id}>
                    <label>
                      编辑记忆 {index + 1}
                      <input
                        value={memory.text}
                        onChange={(event) =>
                          updateMemory(memory.id, event.target.value)
                        }
                      />
                    </label>
                    <button
                      type="button"
                      aria-label={`删除记忆 ${index + 1}`}
                      onClick={() => deleteMemory(memory.id)}
                    >
                      删除
                    </button>
                  </div>
                ))}
              </div>

              <div className={styles.dangerActions}>
                {confirmClear ? (
                  <button
                    type="button"
                    onClick={() => {
                      clearMemories();
                      setConfirmClear(false);
                    }}
                  >
                    确认清空
                  </button>
                ) : (
                  <button type="button" onClick={() => setConfirmClear(true)}>
                    清空全部记忆
                  </button>
                )}
                {confirmReset ? (
                  <button
                    type="button"
                    onClick={() => {
                      resetSettings();
                      setGenreDraft(DEFAULT_SETTINGS.musicGenres.join(", "));
                      setLanguageDraft(DEFAULT_SETTINGS.musicLanguages.join(", "));
                      setBlockedDraft(DEFAULT_SETTINGS.blockedGenres.join(", "));
                      setConfirmReset(false);
                    }}
                  >
                    确认恢复默认
                  </button>
                ) : (
                  <button type="button" onClick={() => setConfirmReset(true)}>
                    恢复默认设置
                  </button>
                )}
              </div>
            </div>
          </details>
        </aside>
      </div>
    </main>
  );
}
