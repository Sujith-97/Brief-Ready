import "server-only";

import { GoogleGenAI } from "@google/genai";
import { ConfigurationError } from "@/backend/errors";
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
    throw new ConfigurationError(
      "Gemini AI service is not configured.",
      {
        details: {
          missingEnvVars: ["GEMINI_API_KEY"],
        },
      },
    );
  }
  return handle;
}
