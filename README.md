# Soul FM

Soul FM 是一个可实际使用的 24 小时 AI 陪伴电台 Demo。它支持 DeepSeek 流式对话、浏览器语音播报、可编辑 DJ 人格、用户确认后写入的本地记忆，以及网易云音乐 API 选曲。

## 启动

```bash
npm install
Copy-Item .env.example .env.local
npm run dev
```

然后打开 `http://localhost:3000`。

在 `.env.local` 中填写服务端密钥：

```env
DEEPSEEK_API_KEY=你的密钥
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-v4-flash
NETEASE_API_BASE_URL=http://localhost:3000
```

`DEEPSEEK_API_KEY` 只在 Next.js 服务端路由中读取，不会发送到浏览器。请勿添加 `NEXT_PUBLIC_` 前缀，也不要提交 `.env.local`。

## 网易云音乐适配

`NETEASE_API_BASE_URL` 需要指向一个兼容以下接口的网易云音乐服务：

- `GET /cloudsearch?keywords=...&limit=5`
- `GET /song/url/v1?id=...&level=standard`

音乐服务未启动或歌曲没有试听地址时，对话仍可继续；界面会提供网易云歌曲外链作为降级方案。

## 使用方式

1. 点击“开始播放”，授权浏览器语音并触发当前时段的开场播报。
2. 在“给 DJ 留言”中实时对话，也可以直接要求选歌。
3. 展开“电台设置”，修改 DJ 人格、节目语气、音乐偏好、回复长度、语音和语速。
4. AI 提出记忆建议时，只有点击“记住”才会写入浏览器本地存储。
5. 已确认记忆可以随时编辑、删除或全部清空。

## 验证

```bash
npm run test:run
npm run lint
npm run build
```
