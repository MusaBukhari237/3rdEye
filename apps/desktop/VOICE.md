# Live voice in 3rdEye

Checked on December 5, 2026. Prices are USD. The dock mic records a clip and sends it to Capture or Chat. A live call needs its own voice service.

| Account | What 3rdEye can use | Cost |
| --- | --- | --- |
| ChatGPT plan or Codex login | ChatGPT Work has its own Live conversation. The documented third-party plan integration uses the Responses API, and its preview excludes audio input and transcription. A Codex login can power the text chat after a recording is understood by an audio-capable model. | Eligible text requests use the plan allowance or credits. |
| Gemini Live API key | Gemini 3.8 Live and Gemini 3.1 Flash Live Preview support two-way audio and function calls. | The pricing page lists a free tier that can use data to improve Google's products. Standard paid audio is $0.005 per minute of input and $0.018 per minute of output, with text and other modalities billed separately. |
| OpenAI API key | GPT-Live 1.1 supports full-duplex voice with a delegated backend. The Realtime API supports WebRTC and tool calls. | GPT-Live 1.1 is $0.05 per active minute or $0.02 per WebRTC standby minute, plus backend use. Realtime 2.1 Mini audio is $10 per million input tokens and $20 per million output tokens, with text metered separately. |

Sources for plan access and limits. [ChatGPT plan usage](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites), [Plan preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), [ChatGPT Work and Codex](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex).

Sources for voice access and prices. [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing), [OpenAI GPT-Live 1.1](https://developers.openai.com/api/docs/models/gpt-live-1.1), [OpenAI API pricing](https://developers.openai.com/api/docs/pricing).

For a future opt-in call, keep a separate **Start a call** action. With a Gemini key, the server would store the key in the existing secret store and issue a short-lived client token for one WebSocket session. Send audio only while the call is open, give mute and end buttons persistent space, and show when the assistant is listening or working. Let the voice model hand work to an existing 3rdEye chat so its permissions and activity history still apply. Add a call duration limit, show the selected plan and estimated cost before the first call, and save a transcript only when requested. OpenAI can use the same UI with a server-created WebRTC session. [Gemini ephemeral tokens](https://ai.google.dev/gemini-api/docs/ephemeral-tokens), [OpenAI WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc).
