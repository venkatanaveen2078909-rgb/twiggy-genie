import { z } from 'zod';
import type { OpenHoursMode, PricingPolicyConfig, EtaConfig } from '@twiggy/domain';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://postgres:postgres@localhost:5432/twiggy_genie?schema=public'),
  JWT_SECRET: z
    .string()
    .min(16)
    .default('dev-only-twiggy-genie-jwt-secret-change-in-prod'),
  JWT_ISSUER: z.string().default('twiggy-genie'),
  JWT_AUDIENCE: z.string().default('twiggy-genie-api'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  EVAL_JWT_EXPIRES_IN: z.string().default('24h'),

  API_PORT: z.coerce.number().int().positive().default(4000),
  API_BASE_URL: z.string().url().default('http://localhost:4000'),
  MCP_SERVER_URL: z.string().url().default('http://localhost:4000/mcp'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),

  AI_PROVIDER: z.enum(['google', 'mock']).default('google'),
  AI_MODEL_ID: z.string().default('gemini-2.5-flash'),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional().default(''),

  OPEN_HOURS_MODE: z.enum(['flag', 'strict']).default('flag'),
  DELIVERY_SPEED_KMH: z.coerce.number().positive().default(25),
  DISPATCH_BUFFER_MINUTES: z.coerce.number().nonnegative().default(5),
  DELIVERY_FEE_INR: z.coerce.number().nonnegative().default(30),
  FREE_DELIVERY_THRESHOLD_INR: z.coerce.number().nonnegative().default(499),
  PLATFORM_FEE_INR: z.coerce.number().nonnegative().default(5),
  GST_RATE: z.coerce.number().min(0).max(1).default(0.05),
  HIGH_VALUE_THRESHOLD_INR: z.coerce.number().positive().default(2000),
  CONFIRMATION_TTL_SECONDS: z.coerce.number().int().positive().default(300),

  ORDER_WORKER_POLL_MS: z.coerce.number().int().positive().default(2000),
  ORDER_STAGE_DELAY_MS: z.coerce.number().int().positive().default(8000),
  LOG_LEVEL: z.string().default('info'),
});

export type AppConfig = z.infer<typeof envSchema> & {
  pricingPolicy: PricingPolicyConfig;
  etaConfig: EtaConfig;
  openHoursMode: OpenHoursMode;
};

let cachedConfig: AppConfig | null = null;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (env === process.env && cachedConfig) {
    return cachedConfig;
  }

  const parsed = envSchema.parse(env);

  if (parsed.NODE_ENV === 'production' && parsed.JWT_SECRET.startsWith('dev-only-')) {
    throw new Error('JWT_SECRET must be explicitly set to a strong secret in production.');
  }

  const config: AppConfig = {
    ...parsed,
    openHoursMode: parsed.OPEN_HOURS_MODE,
    pricingPolicy: {
      deliveryFeeInr: parsed.DELIVERY_FEE_INR,
      freeDeliveryThresholdInr: parsed.FREE_DELIVERY_THRESHOLD_INR,
      platformFeeInr: parsed.PLATFORM_FEE_INR,
      gstRate: parsed.GST_RATE,
      highValueThresholdInr: parsed.HIGH_VALUE_THRESHOLD_INR,
    },
    etaConfig: {
      deliverySpeedKmh: parsed.DELIVERY_SPEED_KMH,
      dispatchBufferMinutes: parsed.DISPATCH_BUFFER_MINUTES,
    },
  };

  if (env === process.env) {
    cachedConfig = config;
  }

  return config;
}

export function resetConfigCache(): void {
  cachedConfig = null;
}
