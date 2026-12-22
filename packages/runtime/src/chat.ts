import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatDeepSeek } from "@langchain/deepseek";
import { ChatOpenAI } from "@langchain/openai";
import type { EffectiveSettings } from "./configuration.js";

export interface PromptMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface ModelUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export interface ModelChunk {
  readonly text?: string;
  readonly reasoning?: string;
  readonly usage?: ModelUsage;
}

export interface StreamingChatModel {
  stream(
    messages: readonly PromptMessage[],
    options: { readonly signal: AbortSignal },
  ): AsyncIterable<ModelChunk>;
}

export type ModelFactory = (
  settings: EffectiveSettings,
  apiKey: string | undefined,
) => StreamingChatModel;

function langChainMessages(messages: readonly PromptMessage[]): BaseMessage[] {
  return messages.map((message) => {
    switch (message.role) {
      case "system":
        return new SystemMessage(message.content);
      case "user":
        return new HumanMessage(message.content);
      case "assistant":
        return new AIMessage(message.content);
    }
  });
}

function chunkText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (part): part is { type: "text"; text: string } =>
        typeof part === "object" &&
        part !== null &&
        "type" in part &&
        part.type === "text" &&
        "text" in part &&
        typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("");
}

function reasoningText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const text = value
      .filter(
        (part): part is { type: "text"; text: string } =>
          typeof part === "object" &&
          part !== null &&
          "type" in part &&
          part.type === "text" &&
          "text" in part &&
          typeof part.text === "string",
      )
      .map((part) => part.text)
      .join("");
    return text.length === 0 ? undefined : text;
  }
  return undefined;
}

function usageOf(value: unknown): ModelUsage | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const usage = value as Record<string, unknown>;
  const inputTokens = usage["input_tokens"];
  const outputTokens = usage["output_tokens"];
  const result: { inputTokens?: number; outputTokens?: number } = {};
  if (
    typeof inputTokens === "number" &&
    Number.isInteger(inputTokens) &&
    inputTokens >= 0
  ) {
    result.inputTokens = inputTokens;
  }
  if (
    typeof outputTokens === "number" &&
    Number.isInteger(outputTokens) &&
    outputTokens >= 0
  ) {
    result.outputTokens = outputTokens;
  }
  return Object.keys(result).length === 0 ? undefined : result;
}

export function createLangChainModelFactory(): ModelFactory {
  return (settings, apiKey) => {
    if (settings.provider.requiresApiKey && !apiKey) {
      throw new Error(
        `Set an API key for ${settings.provider.name} before starting a chat.`,
      );
    }

    let model: BaseChatModel;
    if (settings.provider.adapter === "deepseek") {
      if (apiKey === undefined) {
        throw new Error(
          `Set an API key for ${settings.provider.name} before starting a chat.`,
        );
      }
      model = new ChatDeepSeek({
        apiKey,
        model: settings.modelId,
        temperature: settings.temperature,
        maxTokens: settings.maxOutputTokens,
        streaming: true,
        configuration: { baseURL: settings.provider.baseUrl },
      });
    } else {
      // An explicit placeholder prevents LangChain from reading OPENAI_API_KEY for unauthenticated endpoints.
      model = new ChatOpenAI({
        apiKey: apiKey ?? "nexa-no-auth",
        model: settings.modelId,
        temperature: settings.temperature,
        maxTokens: settings.maxOutputTokens,
        streaming: true,
        configuration: { baseURL: settings.provider.baseUrl, organization: "" },
      });
    }

    return {
      async *stream(messages, options) {
        const stream = await model.stream(langChainMessages(messages), {
          signal: options.signal,
        });
        for await (const chunk of stream) {
          const text = chunkText(chunk.content);
          const reasoning = reasoningText(
            chunk.additional_kwargs["reasoning_content"],
          );
          const usage = usageOf(chunk.usage_metadata);
          const output: ModelChunk = {
            ...(text.length > 0 ? { text } : {}),
            ...(reasoning === undefined ? {} : { reasoning }),
            ...(usage === undefined ? {} : { usage }),
          };
          if (Object.keys(output).length > 0) yield output;
        }
      },
    };
  };
}
