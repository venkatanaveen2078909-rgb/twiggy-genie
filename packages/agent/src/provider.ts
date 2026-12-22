import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { loadConfig } from '@twiggy/config';

export class MissingProviderKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MissingProviderKeyError';
  }
}

export function resolveConfiguredModel() {
  const config = loadConfig();
  const apiKey =
    config.GOOGLE_GENERATIVE_AI_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    '';

  if (config.AI_PROVIDER === 'google') {
    if (!apiKey) {
      throw new MissingProviderKeyError(
        'GOOGLE_GENERATIVE_AI_API_KEY (or GEMINI_API_KEY) is not configured. Set it in .env to run Gemini inference.'
      );
    }
    const google = createGoogleGenerativeAI({ apiKey });
    return google(config.AI_MODEL_ID);
  }

  throw new Error(`Unsupported AI_PROVIDER: ${config.AI_PROVIDER}`);
}
