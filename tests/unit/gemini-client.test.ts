import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiError } from "@google/genai";
import { createGeminiClient, requireGeminiClient } from "@/lib/gemini/client";
import {
  GeminiConfigurationError,
  GeminiInvalidOutputError,
  GeminiTimeoutError,
  GeminiUpstreamError,
} from "@/lib/gemini/errors";
import {
  DEFAULT_GEMINI_TEMPERATURE,
  generateStructuredOutput,
  type GeminiJsonSchema,
} from "@/lib/gemini/structured-output";

const mockGenerateContent = vi.fn();
const mockGoogleGenAIConstructor = vi.fn();

vi.mock("@google/genai", () => {
  class MockApiError extends Error {
    status: number;
    constructor(options: { message: string; status: number }) {
      super(options.message);
      this.name = "ApiError";
      this.status = options.status;
    }
  }

  class MockGoogleGenAI {
    models = {
      generateContent: mockGenerateContent,
    };
    constructor(options: { apiKey: string }) {
      mockGoogleGenAIConstructor(options);
    }
  }

  return {
    ApiError: MockApiError,
    GoogleGenAI: MockGoogleGenAI,
  };
});

const SAMPLE_ZOD_SCHEMA = z.object({
  summary: z.string().min(1),
  tags: z.array(z.string()).min(1),
});

const SAMPLE_JSON_SCHEMA: GeminiJsonSchema = {
  type: "object",
  properties: {
    summary: { type: "string" },
    tags: { type: "array", items: { type: "string" } },
  },
  required: ["summary", "tags"],
  additionalProperties: false,
};

describe("Gemini client & structured output helper", () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalGeminiModel = process.env.GEMINI_MODEL;

  beforeEach(() => {
    mockGenerateContent.mockReset();
    mockGoogleGenAIConstructor.mockReset();
    process.env.GEMINI_API_KEY = "test-fake-gemini-key";
    delete process.env.GEMINI_MODEL;
  });

  afterEach(() => {
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }

    if (originalGeminiModel === undefined) {
      delete process.env.GEMINI_MODEL;
    } else {
      process.env.GEMINI_MODEL = originalGeminiModel;
    }
  });

  it("1. creates a Gemini client handle with valid configuration", () => {
    process.env.GEMINI_MODEL = "gemini-2.5-pro";

    const handle = createGeminiClient();
    expect(handle).not.toBeNull();
    expect(handle?.model).toBe("gemini-2.5-pro");
    expect(mockGoogleGenAIConstructor).toHaveBeenCalledWith({
      apiKey: "test-fake-gemini-key",
    });

    const requiredHandle = requireGeminiClient();
    expect(requiredHandle.model).toBe("gemini-2.5-pro");
  });

  it("2. handles missing or placeholder API key configuration explicitly", () => {
    delete process.env.GEMINI_API_KEY;
    expect(createGeminiClient()).toBeNull();
    expect(() => requireGeminiClient()).toThrow(GeminiConfigurationError);

    process.env.GEMINI_API_KEY = "your-google-gemini-api-key";
    expect(createGeminiClient()).toBeNull();
    expect(() => requireGeminiClient()).toThrow(GeminiConfigurationError);
  });

  it("2b. rejects structured output calls when API key is missing", async () => {
    delete process.env.GEMINI_API_KEY;

    await expect(
      generateStructuredOutput({
        systemInstruction: "Return JSON.",
        userPrompt: "Analyze sample input.",
        responseJsonSchema: SAMPLE_JSON_SCHEMA,
        schema: SAMPLE_ZOD_SCHEMA,
      }),
    ).rejects.toBeInstanceOf(GeminiConfigurationError);
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it("3. returns validated structured data for valid JSON output", async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        summary: "Portal authentication required",
        tags: ["auth", "mvp"],
      }),
    });

    const result = await generateStructuredOutput({
      systemInstruction: "Extract structured JSON strictly.",
      userPrompt: "Users must log in with email and password.",
      responseJsonSchema: SAMPLE_JSON_SCHEMA,
      schema: SAMPLE_ZOD_SCHEMA,
    });

    expect(result).toEqual({
      summary: "Portal authentication required",
      tags: ["auth", "mvp"],
    });

    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const callArgs = mockGenerateContent.mock.calls[0]?.[0] as {
      model: string;
      contents: string;
      config: {
        systemInstruction: string;
        temperature: number;
        responseMimeType: string;
        responseJsonSchema: GeminiJsonSchema;
        abortSignal: AbortSignal;
        httpOptions: { timeout: number };
      };
    };

    expect(callArgs.model).toBe("gemini-2.5-flash");
    expect(callArgs.contents).toBe("Users must log in with email and password.");
    expect(callArgs.config.systemInstruction).toBe(
      "Extract structured JSON strictly.",
    );
    expect(callArgs.config.temperature).toBe(DEFAULT_GEMINI_TEMPERATURE);
    expect(callArgs.config.responseMimeType).toBe("application/json");
    expect(callArgs.config.responseJsonSchema).toEqual(SAMPLE_JSON_SCHEMA);
    expect(callArgs.config.abortSignal).toBeInstanceOf(AbortSignal);
    expect(callArgs.config.httpOptions.timeout).toBeGreaterThan(0);
  });

  it("4. throws GeminiInvalidOutputError on malformed JSON without repairing", async () => {
    mockGenerateContent.mockResolvedValue({
      text: "```json\n{\"summary\": \"broken\"\n```",
    });

    await expect(
      generateStructuredOutput({
        systemInstruction: "Return raw JSON.",
        userPrompt: "Test malformed output.",
        responseJsonSchema: SAMPLE_JSON_SCHEMA,
        schema: SAMPLE_ZOD_SCHEMA,
      }),
    ).rejects.toMatchObject({
      name: "GeminiInvalidOutputError",
      code: "GEMINI_INVALID_OUTPUT_ERROR",
      reason: "MALFORMED_JSON",
    });
  });

  it("5. throws GeminiInvalidOutputError when JSON fails Zod schema validation", async () => {
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        summary: "Missing tags array",
        tags: [],
      }),
    });

    let caught: unknown;
    try {
      await generateStructuredOutput({
        systemInstruction: "Return raw JSON.",
        userPrompt: "Test schema mismatch.",
        responseJsonSchema: SAMPLE_JSON_SCHEMA,
        schema: SAMPLE_ZOD_SCHEMA,
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(GeminiInvalidOutputError);
    const err = caught as GeminiInvalidOutputError;
    expect(err.reason).toBe("SCHEMA_VALIDATION_FAILED");
    expect(err.validationIssues?.length).toBeGreaterThan(0);
    expect(err.validationIssues?.[0]?.path).toBe("tags");
  });

  it("6. wraps Gemini upstream API errors and masks any leaked key strings", async () => {
    mockGenerateContent.mockRejectedValue(
      new ApiError({
        status: 429,
        message: "Rate limit exceeded for ?key=AIzaSySecretTestKey1234567890",
      }),
    );

    let caught: unknown;
    try {
      await generateStructuredOutput({
        systemInstruction: "Return raw JSON.",
        userPrompt: "Test upstream error.",
        responseJsonSchema: SAMPLE_JSON_SCHEMA,
        schema: SAMPLE_ZOD_SCHEMA,
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(GeminiUpstreamError);
    const err = caught as GeminiUpstreamError;
    expect(err.upstreamStatus).toBe(429);
    expect(err.message).not.toContain("AIzaSySecretTestKey1234567890");
    expect(err.message).toContain("[REDACTED]");
  });

  it("7. throws GeminiTimeoutError and aborts signal when request exceeds timeoutMs", async () => {
    let observedSignal: AbortSignal | undefined;
    mockGenerateContent.mockImplementation(
      (params: { config: { abortSignal: AbortSignal } }) => {
        observedSignal = params.config.abortSignal;
        return new Promise(() => {
          // Intentionally never resolves to simulate hung upstream call.
        });
      },
    );

    let caught: unknown;
    try {
      await generateStructuredOutput({
        systemInstruction: "Return raw JSON.",
        userPrompt: "Test timeout handling.",
        responseJsonSchema: SAMPLE_JSON_SCHEMA,
        schema: SAMPLE_ZOD_SCHEMA,
        timeoutMs: 15,
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(GeminiTimeoutError);
    expect(caught).toMatchObject({
      code: "GEMINI_TIMEOUT_ERROR",
      timeoutMs: 15,
    });

    expect(observedSignal?.aborted).toBe(true);
  });

  it("8. throws GeminiInvalidOutputError on empty model response", async () => {
    mockGenerateContent.mockResolvedValue({
      text: "   ",
      candidates: [{ finishReason: "SAFETY" }],
      promptFeedback: { blockReason: "SAFETY" },
    });

    await expect(
      generateStructuredOutput({
        systemInstruction: "Return raw JSON.",
        userPrompt: "Test empty response.",
        responseJsonSchema: SAMPLE_JSON_SCHEMA,
        schema: SAMPLE_ZOD_SCHEMA,
      }),
    ).rejects.toMatchObject({
      name: "GeminiInvalidOutputError",
      code: "GEMINI_INVALID_OUTPUT_ERROR",
      reason: "EMPTY_RESPONSE",
      finishReason: "SAFETY",
      blockReason: "SAFETY",
    });
  });
});
