import { createGoogleGenerativeAI } from '@ai-sdk/google';

export class MissingProviderKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MissingProviderKeyError';
  }
}

export function resolveConfiguredModel() {
  const provider = (process.env.AI_PROVIDER || 'google').toLowerCase();
  const modelId = process.env.AI_MODEL_ID || 'gemini-2.5-flash';
  const apiKey =
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    '';

  if (provider === 'google') {
    if (!apiKey) {
      throw new MissingProviderKeyError(
        'GOOGLE_GENERATIVE_AI_API_KEY (or GEMINI_API_KEY) is not configured. Set it in .env to run Gemini inference.'
      );
    }
    const google = createGoogleGenerativeAI({ apiKey });
    return google(modelId);
  }

  throw new Error(`Unsupported AI_PROVIDER: ${provider}`);
}
