import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/radio/defaults";
import type {
  ConfirmedMemory,
  RadioSettings,
  Track,
} from "@/lib/radio/types";
import { RadioApp } from "./RadioApp";

const persistentState = vi.hoisted(() => ({
  settings: {} as RadioSettings,
  memories: [] as ConfirmedMemory[],
  storageAvailable: true,
  updateSettings: vi.fn(),
  confirmMemory: vi.fn(),
  updateMemory: vi.fn(),
  deleteMemory: vi.fn(),
  clearMemories: vi.fn(),
  resetSettings: vi.fn(),
}));

const speech = vi.hoisted(() => ({
  supported: true,
  enabled: false,
  speaking: false,
  voices: [] as SpeechSynthesisVoice[],
  enable: vi.fn(),
  speak: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("@/hooks/usePersistentRadioState", () => ({
  usePersistentRadioState: () => persistentState,
}));

vi.mock("@/hooks/useSpeech", () => ({
  useSpeech: () => speech,
}));

function cloneSettings(): RadioSettings {
  return {
    ...DEFAULT_SETTINGS,
    musicGenres: [...DEFAULT_SETTINGS.musicGenres],
    musicLanguages: [...DEFAULT_SETTINGS.musicLanguages],
    blockedGenres: [...DEFAULT_SETTINGS.blockedGenres],
    schedule: DEFAULT_SETTINGS.schedule.map((slot) => ({ ...slot })),
  };
}

function streamResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const pending = [...chunks];

  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = pending.shift();
        if (chunk === undefined) {
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(chunk));
      },
    }),
    {
      status,
      headers: { "Content-Type": "application/x-ndjson" },
    },
  );
}

function eventLines(events: unknown[]): string {
  return events.map((event) => JSON.stringify(event)).join("\n") + "\n";
}

function voice(voiceURI: string, name: string): SpeechSynthesisVoice {
  return {
    default: false,
    lang: "zh-CN",
    localService: true,
    name,
    voiceURI,
  };
}

async function sendMessage(message: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("给 DJ 留言"), message);
  await user.click(screen.getByRole("button", { name: "发送" }));
}

describe("RadioApp", () => {
  beforeEach(() => {
    persistentState.settings = cloneSettings();
    persistentState.memories = [];
    persistentState.storageAvailable = true;
    persistentState.updateSettings.mockReset();
    persistentState.confirmMemory.mockReset();
    persistentState.updateMemory.mockReset();
    persistentState.deleteMemory.mockReset();
    persistentState.clearMemories.mockReset();
    persistentState.resetSettings.mockReset();

    speech.supported = true;
    speech.enabled = false;
    speech.speaking = false;
    speech.voices = [voice("voice-zh", "中文女声")];
    speech.enable.mockReset();
    speech.speak.mockReset();
    speech.pause.mockReset();
    speech.resume.mockReset();
    speech.cancel.mockReset();

    vi.stubGlobal("fetch", vi.fn<typeof fetch>());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("derives the current program from the supplied hour", () => {
    render(<RadioApp currentHour={9} />);

    expect(
      screen.getByRole("heading", { name: "通勤路上" }),
    ).toBeInTheDocument();
    expect(screen.getByText("电台状态：空闲")).toBeInTheDocument();
    expect(screen.getByText("音乐状态：空闲")).toBeInTheDocument();
  });

  it("waits for the first play click before enabling speech and requesting an opening", async () => {
    const fetchMock = vi.mocked(fetch).mockResolvedValue(
      streamResponse([eventLines([{ type: "done" }])]),
    );
    const user = userEvent.setup();
    render(<RadioApp currentHour={23} />);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(speech.enable).not.toHaveBeenCalled();
    expect(speech.speak).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "开始播放" }));

    expect(speech.enable).toHaveBeenCalledOnce();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const request = fetchMock.mock.calls[0];
    expect(request[0]).toBe("/api/radio");
    expect(request[1]).toMatchObject({ method: "POST" });
    const body = JSON.parse(String(request[1]?.body));
    expect(body.program.id).toBe("late-night");
    expect(body.messages).toEqual([
      expect.objectContaining({
        role: "user",
        content: "请根据当前节目自然地开始今天的播报。",
      }),
    ]);
  });

  it("appends the user message and fragmented assistant deltas", async () => {
    vi.mocked(fetch).mockResolvedValue(
      streamResponse([
        '{"type":"text_delta","delta":"晚',
        '安"}\n{"type":"text_delta","delta":"，今',
        '天辛苦了。"}\nnot-json\n{"type":"unknown"}\n{"type":"done"}\n',
      ]),
    );
    render(<RadioApp currentHour={23} />);

    await sendMessage("我刚下班");

    expect(screen.getByText("我刚下班")).toBeInTheDocument();
    expect(await screen.findByText("晚安，今天辛苦了。")).toBeInTheDocument();
    expect(screen.getByText("电台状态：就绪")).toBeInTheDocument();
  });

  it("searches for a music intent and renders an external NetEase track", async () => {
    const track: Track = {
      id: "track-1",
      name: "夜航",
      artist: "林一峰",
      coverUrl: "https://img.example/night.jpg",
      audioUrl: null,
      externalUrl: "https://music.163.com/#/song?id=1",
    };
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        streamResponse([
          eventLines([
            {
              type: "music_intent",
              value: {
                query: "late-night soul",
                reason: "适合现在的夜色",
                tags: ["soul", "night"],
              },
            },
            { type: "done" },
          ]),
        ]),
      )
      .mockResolvedValueOnce(Response.json({ tracks: [track], status: "ok" }));
    render(<RadioApp currentHour={23} />);

    await sendMessage("放首歌吧");

    expect(await screen.findByText("夜航")).toBeInTheDocument();
    expect(screen.getByText("林一峰")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "在网易云音乐打开" });
    expect(link).toHaveAttribute("href", track.externalUrl);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
    expect(document.querySelector("audio")).not.toBeInTheDocument();
    expect(vi.mocked(fetch).mock.calls[1][0]).toBe(
      "/api/music/search?q=late-night%20soul",
    );
  });

  it("does not persist a memory candidate until the listener clicks remember", async () => {
    vi.mocked(fetch).mockResolvedValue(
      streamResponse([
        eventLines([
          { type: "text_delta", delta: "我会留意。" },
          {
            type: "memory_candidate",
            value: {
              text: "听众喜欢安静的清晨音乐。",
              reason: "听众明确表达了长期偏好。",
            },
          },
          { type: "done" },
        ]),
      ]),
    );
    const user = userEvent.setup();
    render(<RadioApp currentHour={7} />);

    await sendMessage("我早晨只听安静的歌");

    expect(await screen.findByText("听众喜欢安静的清晨音乐。")).toBeInTheDocument();
    expect(screen.getByText("听众明确表达了长期偏好。")).toBeInTheDocument();
    expect(persistentState.confirmMemory).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "记住" }));

    expect(persistentState.confirmMemory).toHaveBeenCalledWith(
      "听众喜欢安静的清晨音乐。",
    );
    expect(
      screen.queryByText("听众喜欢安静的清晨音乐。"),
    ).not.toBeInTheDocument();
  });

  it("edits every settings group and manages confirmed memories", async () => {
    persistentState.memories = [
      {
        id: "memory-1",
        text: "喜欢夜间灵魂乐",
        createdAt: "2026-06-13T08:00:00.000Z",
      },
    ];
    const user = userEvent.setup();
    render(<RadioApp currentHour={12} />);

    await user.click(screen.getByText("电台设置"));

    fireEvent.change(screen.getByLabelText("DJ 名称"), {
      target: { value: "Nova" },
    });
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      djName: "Nova",
    });

    fireEvent.change(screen.getByLabelText("DJ 人格"), {
      target: { value: "沉静、直接、偶尔幽默" },
    });
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      personaPrompt: "沉静、直接、偶尔幽默",
    });

    fireEvent.change(screen.getByLabelText("偏好音乐类型"), {
      target: { value: "爵士, 灵魂乐" },
    });
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      musicGenres: ["爵士", "灵魂乐"],
    });

    fireEvent.change(screen.getByLabelText("偏好语言"), {
      target: { value: "中文, 日文" },
    });
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      musicLanguages: ["中文", "日文"],
    });

    fireEvent.change(screen.getByLabelText("屏蔽音乐类型"), {
      target: { value: "重金属, 朋克" },
    });
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      blockedGenres: ["重金属", "朋克"],
    });

    fireEvent.change(screen.getByLabelText("回复长度"), {
      target: { value: "medium" },
    });
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      responseLength: "medium",
    });

    fireEvent.change(screen.getByLabelText("主动程度"), {
      target: { value: "active" },
    });
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      initiative: "active",
    });

    fireEvent.change(screen.getByLabelText("清晨节目标题"), {
      target: { value: "清晨试音" },
    });
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      schedule: expect.arrayContaining([
        expect.objectContaining({ id: "morning", title: "清晨试音" }),
      ]),
    });

    fireEvent.change(screen.getByLabelText("深夜节目语气"), {
      target: { value: "更安静一些" },
    });
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      schedule: expect.arrayContaining([
        expect.objectContaining({ id: "late-night", tone: "更安静一些" }),
      ]),
    });

    await user.click(screen.getByLabelText("启用语音播报"));
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      ttsEnabled: false,
    });

    fireEvent.change(screen.getByLabelText("语音"), {
      target: { value: "voice-zh" },
    });
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      ttsVoiceURI: "voice-zh",
    });

    fireEvent.change(screen.getByLabelText("语速"), {
      target: { value: "1.2" },
    });
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      ttsRate: 1.2,
    });

    fireEvent.change(screen.getByLabelText("编辑记忆 1"), {
      target: { value: "喜欢深夜爵士" },
    });
    expect(persistentState.updateMemory).toHaveBeenCalledWith(
      "memory-1",
      "喜欢深夜爵士",
    );

    await user.click(screen.getByRole("button", { name: "删除记忆 1" }));
    expect(persistentState.deleteMemory).toHaveBeenCalledWith("memory-1");

    await user.click(screen.getByRole("button", { name: "清空全部记忆" }));
    expect(persistentState.clearMemories).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "确认清空" }));
    expect(persistentState.clearMemories).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "恢复默认设置" }));
    expect(persistentState.resetSettings).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "确认恢复默认" }));
    expect(persistentState.resetSettings).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "missing_configuration",
      "未配置 AI 服务。请在服务端设置 DEEPSEEK_API_KEY 后重试。",
    ],
    ["upstream_error", "AI 电台暂时不可用，请稍后重试。"],
  ])("keeps settings and music usable for %s", async (code, message) => {
    vi.mocked(fetch).mockResolvedValue(
      streamResponse(
        [
          eventLines([
            {
              type: "error",
              code,
              message: "private upstream detail",
            },
          ]),
        ],
        500,
      ),
    );
    const user = userEvent.setup();
    render(<RadioApp currentHour={12} />);

    await sendMessage("你好");

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByText("电台状态：错误")).toBeInTheDocument();
    expect(screen.getByText("音乐状态：空闲")).toBeInTheDocument();
    expect(screen.getByText("尚未选曲")).toBeInTheDocument();

    await user.click(screen.getByText("电台设置"));
    fireEvent.change(screen.getByLabelText("DJ 名称"), {
      target: { value: "Still usable" },
    });
    expect(persistentState.updateSettings).toHaveBeenCalledWith({
      djName: "Still usable",
    });
  });

  it("tracks radio and music status independently", async () => {
    let resolveMusic!: (response: Response) => void;
    const musicResponse = new Promise<Response>((resolve) => {
      resolveMusic = resolve;
    });
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        streamResponse([
          eventLines([
            {
              type: "music_intent",
              value: {
                query: "quiet piano",
                reason: "保持专注",
                tags: ["piano"],
              },
            },
            { type: "done" },
          ]),
        ]),
      )
      .mockImplementationOnce(() => musicResponse);
    render(<RadioApp currentHour={14} />);

    await sendMessage("来点钢琴");

    expect(await screen.findByText("电台状态：就绪")).toBeInTheDocument();
    expect(screen.getByText("音乐状态：搜索中")).toBeInTheDocument();

    resolveMusic(
      Response.json(
        {
          tracks: [],
          status: "music_unavailable",
          message: "音乐服务暂时不可用，可以继续与 DJ 对话。",
        },
        { status: 503 },
      ),
    );

    expect(await screen.findByText("音乐状态：不可用")).toBeInTheDocument();
    expect(
      screen.getByText("音乐服务暂时不可用，可以继续与 DJ 对话。"),
    ).toBeInTheDocument();
    expect(screen.getByText("电台状态：就绪")).toBeInTheDocument();
  });

  it("speaks completed segments only after the user starts playback", async () => {
    vi.mocked(fetch).mockResolvedValue(
      streamResponse([
        eventLines([
          { type: "text_delta", delta: "你好。" },
          { type: "segment_end", text: "你好。" },
          { type: "done" },
        ]),
      ]),
    );
    const user = userEvent.setup();
    render(<RadioApp currentHour={8} />);

    expect(speech.speak).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "开始播放" }));

    await waitFor(() => expect(speech.speak).toHaveBeenCalledWith("你好。"));
  });

  it("does not let an older radio request overwrite a newer reply", async () => {
    let resolveFirst!: (response: Response) => void;
    const firstResponse = new Promise<Response>((resolve) => {
      resolveFirst = resolve;
    });
    vi.mocked(fetch)
      .mockImplementationOnce(() => firstResponse)
      .mockResolvedValueOnce(
        streamResponse([
          eventLines([
            { type: "text_delta", delta: "新的回复" },
            { type: "done" },
          ]),
        ]),
      );
    render(<RadioApp currentHour={12} />);

    await sendMessage("第一条");
    await sendMessage("第二条");
    expect(await screen.findByText("新的回复")).toBeInTheDocument();

    resolveFirst(
      streamResponse([
        eventLines([
          { type: "text_delta", delta: "过期回复" },
          { type: "done" },
        ]),
      ]),
    );

    await waitFor(() =>
      expect(screen.queryByText("过期回复")).not.toBeInTheDocument(),
    );
  });

  it("keeps an error state when an error event is followed by done", async () => {
    vi.mocked(fetch).mockResolvedValue(
      streamResponse([
        eventLines([
          { type: "error", code: "upstream_error", message: "private" },
          { type: "done" },
        ]),
      ], 500),
    );
    render(<RadioApp currentHour={12} />);

    await sendMessage("你好");

    expect(await screen.findByText("电台状态：错误")).toBeInTheDocument();
    expect(
      screen.getByText("AI 电台暂时不可用，请稍后重试。"),
    ).toBeInTheDocument();
  });

  it("preserves list input drafts while updating parsed settings", async () => {
    const user = userEvent.setup();
    render(<RadioApp currentHour={12} />);
    await user.click(screen.getByText("电台设置"));
    const input = screen.getByLabelText("偏好音乐类型");

    await user.clear(input);
    await user.type(input, "爵士, 灵魂乐");

    expect(input).toHaveValue("爵士, 灵魂乐");
    expect(persistentState.updateSettings).toHaveBeenLastCalledWith({
      musicGenres: ["爵士", "灵魂乐"],
    });
  });
});
