import "server-only";

import { GoogleGenAI } from "@google/genai";
import { getServerEnv } from "@/lib/env.server";

export interface GeminiClientHandle {
  client: GoogleGenAI;
  model: string;
}

/**
 * Server-only Google Gemini API client factory.
 * Never import this module inside "use client" components.
 */
export function createGeminiClient(): GeminiClientHandle | null {
  const { geminiApiKey, geminiModel, isGeminiConfigured } = getServerEnv();

  if (!isGeminiConfigured || !geminiApiKey) {
    return null;
  }

  return {
    client: new GoogleGenAI({ apiKey: geminiApiKey }),
    model: geminiModel,
  };
}

export function requireGeminiClient(): GeminiClientHandle {
  const handle = createGeminiClient();
  if (!handle) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in .env.local on the server.",
    );
  }
  return handle;
}
