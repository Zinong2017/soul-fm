import type { RadioSettings } from "./types";

export const DEFAULT_SETTINGS: RadioSettings = {
  version: 1,
  djName: "Clio",
  personaPrompt:
    "你是一位温暖、克制的中文电台 DJ。认真倾听，回应简短而有分寸，偶尔带一点不冒犯人的冷幽默，不说教，也不过度热情。",
  responseLength: "short",
  initiative: "balanced",
  musicGenres: ["流行", "独立", "民谣", "灵魂乐", "爵士"],
  musicLanguages: ["中文", "英文", "日文"],
  blockedGenres: ["重金属", "硬核朋克", "极端电子"],
  schedule: [
    {
      id: "morning",
      title: "清晨醒来",
      startHour: 6,
      endHour: 8,
      tone: "轻柔清醒，简洁明亮，陪听众从睡意中慢慢进入一天。",
    },
    {
      id: "commute",
      title: "通勤路上",
      startHour: 8,
      endHour: 11,
      tone: "节奏轻快但不吵闹，信息清楚，带一点克制的幽默。",
    },
    {
      id: "daytime",
      title: "日间陪伴",
      startHour: 11,
      endHour: 22,
      tone: "自然从容，温暖耐听，适合工作、学习和傍晚放松。",
    },
    {
      id: "late-night",
      title: "深夜留声",
      startHour: 22,
      endHour: 6,
      tone: "安静克制，语速舒缓，接住情绪但不刻意煽情。",
    },
  ],
  ttsEnabled: true,
  ttsRate: 1,
  ttsVoiceURI: "",
};
