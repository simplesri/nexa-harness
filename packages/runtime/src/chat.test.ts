import { beforeEach, describe, expect, it, vi } from "vitest";

const fakeModelState = vi.hoisted(() => ({
  options: [] as unknown[],
  messages: [] as { content: unknown }[],
  signal: undefined as AbortSignal | undefined,
}));

vi.mock("@langchain/deepseek", () => ({
  ChatDeepSeek: class {
    constructor(options: unknown) {
      fakeModelState.options.push(options);
    }

    async stream(
      messages: { content: unknown }[],
      options: { signal: AbortSignal },
    ) {
      fakeModelState.messages = messages;
      fakeModelState.signal = options.signal;
      return (async function* () {
        yield {
          content: "A response",
          additional_kwargs: { reasoning_content: "provider reasoning" },
          usage_metadata: { input_tokens: 12, output_tokens: 5 },
        };
        yield {
          content: [{ type: "text", text: " in chunks" }],
          additional_kwargs: {},
          usage_metadata: { input_tokens: -1 },
        };
      })();
    }
  },
}));

vi.mock("@langchain/openai", () => ({
  ChatOpenAI: class {
    constructor(options: unknown) {
      fakeModelState.options.push(options);
    }
  },
}));

import { resolveEffectiveSettings } from "./configuration.js";
import { createLangChainModelFactory } from "./chat.js";

const settings = resolveEffectiveSettings(
  {
    schemaVersion: 1,
    defaultProviderId: "deepseek",
    defaultModel: "deepseek-chat",
    defaultTemperature: 0.2,
    maxOutputTokens: 2048,
    providers: [
      {
        id: "deepseek",
        name: "DeepSeek",
        adapter: "deepseek",
        defaultModel: "deepseek-chat",
        requiresApiKey: true,
        supportsCustomBaseUrl: false,
        supportsModelDiscovery: true,
      },
    ],
  },
  { schemaVersion: 1 },
);

describe("LangChain streaming adapter", () => {
  beforeEach(() => {
    fakeModelState.options = [];
    fakeModelState.messages = [];
    fakeModelState.signal = undefined;
  });

  it("maps prompts and exposes only provider-emitted text, reasoning and valid usage", async () => {
    const signal = new AbortController().signal;
    const model = createLangChainModelFactory()(settings, "test-key");
    const chunks = [];
    for await (const chunk of model.stream(
      [
        { role: "system", content: "system prompt" },
        { role: "user", content: "user prompt" },
      ],
      { signal },
    )) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual([
      {
        text: "A response",
        reasoning: "provider reasoning",
        usage: { inputTokens: 12, outputTokens: 5 },
      },
      { text: " in chunks" },
    ]);
    expect(fakeModelState.messages.map((message) => message.content)).toEqual([
      "system prompt",
      "user prompt",
    ]);
    expect(fakeModelState.signal).toBe(signal);
  });

  it("requires credentials before constructing a configured provider", () => {
    expect(() => createLangChainModelFactory()(settings, undefined)).toThrow(
      /API key/u,
    );
    expect(fakeModelState.options).toHaveLength(0);
  });

  it("does not fall back to environment credentials for an explicitly unauthenticated endpoint", () => {
    const localSettings = resolveEffectiveSettings(
      {
        schemaVersion: 1,
        defaultProviderId: "openai-compatible",
        defaultModel: "local-model",
        defaultTemperature: 0.2,
        maxOutputTokens: 2048,
        providers: [
          {
            id: "openai-compatible",
            name: "Local endpoint",
            adapter: "openai-compatible",
            defaultModel: "local-model",
            requiresApiKey: false,
            supportsCustomBaseUrl: true,
            supportsModelDiscovery: false,
          },
        ],
      },
      {
        schemaVersion: 1,
        endpointOverrides: { "openai-compatible": "http://localhost:1234/v1" },
      },
    );

    createLangChainModelFactory()(localSettings, undefined);
    expect(fakeModelState.options).toEqual([
      {
        apiKey: "nexa-no-auth",
        model: "local-model",
        temperature: 0.2,
        maxTokens: 2048,
        streaming: true,
        configuration: {
          baseURL: "http://localhost:1234/v1",
          organization: "",
        },
      },
    ]);
  });
});
