import type { AIMessageChunk } from "@langchain/core/messages";
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { tool } from "@langchain/core/tools";
import { ChatDeepSeek } from "@langchain/deepseek";
import { ChatOpenAI } from "@langchain/openai";
import type { z } from "zod";
import type { EffectiveSettings } from "./configuration.js";
import {
  elideStaleToolResults,
  type ToolResultEntry,
} from "./contextEditing.js";

export interface PromptMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface ModelUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  /** Portion of inputTokens the provider served from its prompt cache. */
  readonly cachedInputTokens?: number;
  /** Output tokens the provider reports as reasoning, when separately reported. */
  readonly reasoningTokens?: number;
}

export interface ModelChunk {
  readonly text?: string;
  readonly reasoning?: string;
  readonly usage?: ModelUsage;
}

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: unknown;
}

export interface ToolSpec {
  readonly name: string;
  readonly description: string;
  readonly schema: z.ZodType;
}

export interface ToolResultMessage {
  readonly callId: string;
  readonly content: string;
}

/** A multi-step tool-calling exchange; the adapter owns provider message state. */
export interface ToolCallingConversation {
  step(options: {
    readonly signal: AbortSignal;
  }): AsyncGenerator<ModelChunk, readonly ToolCall[]>;
  addToolResults(results: readonly ToolResultMessage[]): void;
  /** Appends a user instruction to the live history, e.g. a salvage pass. */
  addUserMessage?(content: string): void;
  /** Number of earlier tool results replaced by an elision marker. */
  elidedResults?(): number;
}

export interface StreamingChatModel {
  stream(
    messages: readonly PromptMessage[],
    options: { readonly signal: AbortSignal },
  ): AsyncIterable<ModelChunk>;
  startToolConversation?(
    messages: readonly PromptMessage[],
    tools: readonly ToolSpec[],
  ): ToolCallingConversation;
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
  const details = usage["input_token_details"];
  const cachedInputTokens =
    typeof details === "object" && details !== null
      ? (details as Record<string, unknown>)["cache_read"]
      : undefined;
  const result: {
    inputTokens?: number;
    outputTokens?: number;
    cachedInputTokens?: number;
  } = {};
  if (isCount(inputTokens)) result.inputTokens = inputTokens;
  if (isCount(outputTokens)) result.outputTokens = outputTokens;
  if (isCount(cachedInputTokens)) result.cachedInputTokens = cachedInputTokens;
  return Object.keys(result).length === 0 ? undefined : result;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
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
          const output = modelChunkOf(chunk);
          if (output !== undefined) yield output;
        }
      },
      startToolConversation(messages, tools) {
        if (model.bindTools === undefined) {
          throw new Error("The selected model adapter does not support tools.");
        }
        const bound = model.bindTools(
          tools.map((spec) =>
            tool(async () => "", {
              name: spec.name,
              description: spec.description,
              schema: spec.schema as z.ZodObject,
            }),
          ),
        );
        const history: BaseMessage[] = langChainMessages(messages);
        const toolResults: (ToolResultEntry & {
          readonly index: number;
          readonly callId: string;
        })[] = [];
        let steps = 0;
        let elided = 0;
        return {
          elidedResults: () => elided,
          async *step(options) {
            steps += 1;
            for (const index of elideStaleToolResults(toolResults, steps)) {
              const entry = toolResults[index]!;
              history[entry.index] = new ToolMessage({
                content: entry.content,
                tool_call_id: entry.callId,
              });
              elided += 1;
            }
            const stream = await bound.stream(history, {
              signal: options.signal,
            });
            let full: AIMessageChunk | undefined;
            for await (const chunk of stream) {
              full = full === undefined ? chunk : full.concat(chunk);
              const output = modelChunkOf(chunk);
              if (output !== undefined) yield output;
            }
            if (full === undefined) return [];
            // The full chunk keeps tool_calls for pairing; LangChain's outbound converter drops reasoning_content.
            history.push(full);
            return (full.tool_calls ?? []).map((call, index) => ({
              id: call.id ?? `call-${history.length}-${index}`,
              name: call.name,
              args: call.args,
            }));
          },
          addToolResults(results) {
            for (const result of results) {
              toolResults.push({
                index: history.length,
                callId: result.callId,
                step: steps,
                content: result.content,
                elided: false,
              });
              history.push(
                new ToolMessage({
                  content: result.content,
                  tool_call_id: result.callId,
                }),
              );
            }
          },
          addUserMessage(content) {
            // A cancelled tool step can leave an AI tool-call message without
            // its results; close those calls before adding the new instruction.
            const last = history[history.length - 1];
            if (
              last instanceof AIMessage &&
              (last.tool_calls?.length ?? 0) > 0
            ) {
              for (const call of last.tool_calls ?? []) {
                history.push(
                  new ToolMessage({
                    content: "Interrupted before this tool call finished.",
                    tool_call_id: call.id ?? "interrupted-call",
                  }),
                );
              }
            }
            history.push(new HumanMessage(content));
          },
        };
      },
    };
  };
}

function modelChunkOf(chunk: AIMessageChunk): ModelChunk | undefined {
  const text = chunkText(chunk.content);
  const reasoning = reasoningText(chunk.additional_kwargs["reasoning_content"]);
  const usage = usageOf(chunk.usage_metadata);
  const output: ModelChunk = {
    ...(text.length > 0 ? { text } : {}),
    ...(reasoning === undefined ? {} : { reasoning }),
    ...(usage === undefined ? {} : { usage }),
  };
  return Object.keys(output).length > 0 ? output : undefined;
}
