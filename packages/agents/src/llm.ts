/**
 * Groq (OpenAI-compatible) and Gemini clients that return the raw JSON text of
 * the model's answer and the tokens used. Both ask for JSON-only output.
 */

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface LlmReply {
  text: string;
  tokens: number;
}

export interface LlmClient {
  complete(system: string, user: string): Promise<LlmReply>;
}

export class GroqClient implements LlmClient {
  constructor(private apiKey: string, private model: string, private fetcher: Fetcher = (u, i) => fetch(u, i)) {
    if (!apiKey) throw new Error("GROQ_API_KEY is not set");
  }
  async complete(system: string, user: string): Promise<LlmReply> {
    const res = await this.fetcher("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.2,
        max_completion_tokens: 1200,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { total_tokens?: number };
    };
    return { text: j.choices?.[0]?.message?.content ?? "", tokens: j.usage?.total_tokens ?? 0 };
  }
}

export class GeminiClient implements LlmClient {
  constructor(private apiKey: string, private model: string, private fetcher: Fetcher = (u, i) => fetch(u, i)) {
    if (!apiKey) throw new Error("GEMINI_API_KEY is not set");
  }
  async complete(system: string, user: string): Promise<LlmReply> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`;
    const res = await this.fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        // Thinking models spend output tokens before answering; leave room for both.
        generationConfig: { temperature: 0.2, maxOutputTokens: 4096, responseMimeType: "application/json" },
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      usageMetadata?: { totalTokenCount?: number };
    };
    const text = (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
    return { text, tokens: j.usageMetadata?.totalTokenCount ?? 0 };
  }
}
