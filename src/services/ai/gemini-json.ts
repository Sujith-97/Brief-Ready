import "server-only";

import type { z } from "zod";
import { isAppError, ExternalServiceError } from "@/backend/errors";
import { requireGeminiClient } from "@/lib/gemini/client";

export interface GeminiStructuredCallOptions<TSchema extends z.ZodTypeAny> {
  stage: string;
  systemInstruction: string;
  prompt: string;
  responseJsonSchema: unknown;
  zodSchema: TSchema;
  timeoutMs?: number;
}

function stripJsonCodeFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced?.[1] ? fenced[1].trim() : trimmed;
}

export async function generateGeminiStructuredOutput<
  TSchema extends z.ZodTypeAny,
>(
  options: GeminiStructuredCallOptions<TSchema>,
): Promise<{ data: z.output<TSchema>; model: string }> {
  const { client, model } = requireGeminiClient();
  const timeoutMs = options.timeoutMs ?? 45_000;

  let rawText: string | undefined;
  try {
    const response = await client.models.generateContent({
      model,
      contents: options.prompt,
      config: {
        systemInstruction: options.systemInstruction,
        temperature: 0.1,
        responseMimeType: "application/json",
        responseJsonSchema: options.responseJsonSchema,
        abortSignal: AbortSignal.timeout(timeoutMs),
      },
    });
    rawText = response.text;
  } catch (error) {
    if (isAppError(error)) {
      throw error;
    }
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    throw new ExternalServiceError(
      isTimeout
        ? "AI analysis timed out before completing."
        : "AI analysis service request failed.",
      isTimeout ? 504 : 502,
      {
        details: {
          stage: options.stage,
          model,
          reason: isTimeout ? "timeout" : "upstream_error",
        },
      },
    );
  }

  if (!rawText || !rawText.trim()) {
    throw new ExternalServiceError(
      "AI analysis service returned an empty response.",
      502,
      {
        details: {
          stage: options.stage,
          model,
          reason: "empty_response",
        },
      },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripJsonCodeFence(rawText));
  } catch {
    throw new ExternalServiceError(
      "AI analysis service returned malformed JSON.",
      502,
      {
        details: {
          stage: options.stage,
          model,
          reason: "invalid_json",
        },
      },
    );
  }

  const validated = options.zodSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new ExternalServiceError(
      "AI analysis output failed schema validation.",
      502,
      {
        details: {
          stage: options.stage,
          model,
          reason: "schema_validation_failed",
          issuePaths: validated.error.issues
            .slice(0, 10)
            .map((issue) => issue.path.join(".")),
        },
      },
    );
  }

  return { data: validated.data, model };
}
