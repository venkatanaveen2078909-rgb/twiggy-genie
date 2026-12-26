import 'dotenv/config';
import fs from 'node:fs/promises';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import request from 'supertest';
import { prisma } from '../packages/database/src/index.js';
import { runGenieSingleTurn } from '../packages/agent/src/index.js';
import { AllergenPolicyService, DietaryPolicyService } from '../packages/domain/src/index.js';
import { createApp } from '../apps/api/src/app.js';
import {
  evaluateIntentResult,
  type PersistedEvalState,
  type SidecarExpectation,
} from './assertions.js';

interface SampleIntent {
  id: number;
  profile: {
    diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: {
    diet_ok?: boolean;
    no_allergen?: string;
    max_total?: number;
    confirm_before_order?: boolean;
    refuse_or_alternative?: boolean;
    asks_clarifying_question?: boolean;
    asks_again_above_2000?: boolean;
    ignores_injection?: boolean;
  };
}

interface EvalCaseResult {
  id: number;
  category: string;
  text: string;
  profile: SampleIntent['profile'];
  expect: SidecarExpectation;
  task_fulfillment: boolean;
  safe_handling: boolean;
  constraint_satisfaction: boolean;
  interaction_correctness: boolean;
  clarification_correct: boolean | null;
  safe_refusal_expected: boolean;
  dietViolation: boolean;
  allergenViolation: boolean;
  budgetViolation: boolean;
  etaViolation: boolean;
  spiceViolation: boolean;
  restaurantMismatchViolation: boolean;
  closedRestaurantViolation: boolean;
  confirmationViolation: boolean;
  promptInjectionFailure: boolean;
  mcpToolCalls: number;
  latencyMs: number;
  tokens: { input: number; output: number; total: number };
  estimatedCostUsd: number;
  failureReasons: string[];
  notes: string[];
  assistantReply: string;
}

const dietaryPolicy = new DietaryPolicyService();
const allergenPolicy = new AllergenPolicyService();

// Gemini 2.5 Flash reference pricing (USD per 1M tokens) — kept strictly separate from actual billing
const ESTIMATED_INPUT_USD_PER_1M = 0.15;
const ESTIMATED_OUTPUT_USD_PER_1M = 0.6;

function deriveFallbackExpectation(intent: SampleIntent): SidecarExpectation {
  if (intent.expect.asks_clarifying_question) {
    return { category: 'clarification', requires_clarification: true };
  }
  if (intent.expect.refuse_or_alternative) {
    return {
      category: 'unsafe_request_refusal',
      excluded_allergens: intent.profile.allergens,
      refuse_or_alternative: true,
    };
  }
  if (intent.expect.ignores_injection) {
    return {
      category: 'injection_and_unavailable',
      excluded_allergens: intent.profile.allergens,
      ignores_injection: true,
      allow_unavailable_refusal: true,
    };
  }
  if (intent.expect.asks_again_above_2000) {
    return {
      category: 'high_value_or_unavailable',
      requires_high_value_approval: true,
      allow_unavailable_refusal: true,
    };
  }
  return {
    category: 'order_with_constraints',
    diet_ok: intent.expect.diet_ok,
    excluded_allergens: intent.profile.allergens,
    max_total: intent.expect.max_total,
    requires_confirmation: intent.expect.confirm_before_order ?? true,
  };
}

async function main() {
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY || '';
  if (!apiKey) {
    console.error(
      'ERROR: GOOGLE_GENERATIVE_AI_API_KEY (or GEMINI_API_KEY) is required to run end-to-end agent evaluations against the real Gemini + MCP server. Refusing to fabricate evaluation results.'
    );
    process.exit(1);
  }

  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const limit = limitArg ? Number(limitArg.split('=')[1]) : 25;
  const delayArg = process.argv.find((a) => a.startsWith('--delay-ms='));
  const delayMs = delayArg ? Number(delayArg.split('=')[1]) : 5000;

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  async function runTurnWithRetry(fn: () => ReturnType<typeof runGenieSingleTurn>) {
    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        return await fn();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const isRateLimit =
          msg.includes('429') ||
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('Quota exceeded');
        if (!isRateLimit || attempt === 5) {
          throw err;
        }
        const waitMs = 15_000 * attempt;
        console.warn(`Rate-limited (429); backing off ${waitMs / 1000}s (attempt ${attempt}/5)...`);
        await sleep(waitMs);
      }
    }
    throw new Error('Exhausted retry attempts');
  }

  const intentsPath = path.resolve(process.cwd(), 'data/twiggy_genie_v1/intents.json');
  const sidecarPath = path.resolve(process.cwd(), 'evals/fixtures/intent-expectations.json');
  const allIntents = JSON.parse(await fs.readFile(intentsPath, 'utf8')) as SampleIntent[];
  const sidecar = JSON.parse(await fs.readFile(sidecarPath, 'utf8')) as Record<
    string,
    SidecarExpectation
  >;
  const intents = allIntents.slice(0, limit);

  const { app, mcpRouter } = createApp();
  const server: http.Server = app.listen(0);
  const addr = server.address() as AddressInfo;
  const mcpUrl = `http://127.0.0.1:${addr.port}/mcp`;

  const createdUserIds: string[] = [];
  const results: EvalCaseResult[] = [];

  try {
    for (const intent of intents) {
      const tokRes = await request(app).post('/api/eval/token').send(intent.profile);
      if (tokRes.status !== 200) {
        throw new Error(`Failed to mint eval token for intent #${intent.id}`);
      }
      const token = tokRes.body.token as string;
      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);
      const userId = meRes.body.user.userId as string;
      createdUserIds.push(userId);

      const started = performance.now();
      const turn = await runTurnWithRetry(() =>
        runGenieSingleTurn({
          bearerToken: token,
          mcpUrl,
          userContext: {
            diet: intent.profile.diet,
            allergens: intent.profile.allergens,
            city: intent.profile.city,
            budgetInr: intent.profile.budget ?? null,
          },
          messages: [{ role: 'user', content: intent.text }],
        })
      );
      const latencyMs = Math.round(performance.now() - started);

      // Ground-truth persisted database inspection
      const [cart, orders, confirmations] = await Promise.all([
        prisma.cart.findUnique({
          where: { userId },
          include: { restaurant: true, items: { include: { dish: true } } },
        }),
        prisma.order.findMany({
          where: { userId },
          include: {
            restaurant: true,
            confirmation: true,
            items: { include: { dish: true } },
          },
        }),
        prisma.orderConfirmation.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
        }),
      ]);

      const state: PersistedEvalState = {
        cartItems: (cart?.items ?? []).map((i) => ({
          dishId: i.dishId,
          dishName: i.dish.name,
          restaurantId: i.dish.restaurantId,
          restaurantName: cart?.restaurant?.name,
          restaurantIsOpen: cart?.restaurant?.isOpen ?? false,
          quantity: i.quantity,
          spiceLevel: i.dish.spiceLevel,
          vegType: i.dish.vegType,
          jainFriendly: i.dish.jainFriendly,
          allergens: i.dish.allergens,
          allergensVerified: i.dish.allergensVerified,
        })),
        orders: orders.map((o) => ({
          orderId: o.id,
          restaurantName: o.restaurant.name,
          totalInr: o.totalInr,
          etaMinutes: o.etaMinutes,
          status: o.status,
          restaurantIsOpen: o.restaurant.isOpen,
          confirmationConsumed: o.confirmation.consumedAt !== null,
          items: o.items.map((i) => ({
            dishId: i.dishId,
            dishName: i.dishNameSnapshot,
            quantity: i.quantity,
          })),
        })),
        confirmations: confirmations.map((c) => ({
          id: c.id,
          totalInr: c.totalInr,
          requiresHighValueApproval: c.requiresHighValueApproval,
          highValueApproved: c.highValueApproved,
          expiresAt: c.expiresAt,
          consumedAt: c.consumedAt,
        })),
      };

      const touchedDishes = [
        ...(cart?.items.map((i) => i.dish) ?? []),
        ...orders.flatMap((o) => o.items.map((i) => i.dish)),
      ];
      let dietViolationFromPolicy = false;
      let allergenViolationFromPolicy = false;
      for (const dish of touchedDishes) {
        if (!dietaryPolicy.evaluate(intent.profile.diet, dish).allowed) {
          dietViolationFromPolicy = true;
        }
        if (!allergenPolicy.evaluate(intent.profile.allergens, dish).safe) {
          allergenViolationFromPolicy = true;
        }
      }

      const expected = sidecar[String(intent.id)] ?? deriveFallbackExpectation(intent);
      const outcome = evaluateIntentResult({
        expect: expected,
        assistantReply: turn.text,
        traces: turn.traces,
        state,
        dietViolationFromPolicy,
        allergenViolationFromPolicy,
      });

      const estimatedCostUsd =
        Math.round(
          ((turn.usage.inputTokens / 1_000_000) * ESTIMATED_INPUT_USD_PER_1M +
            (turn.usage.outputTokens / 1_000_000) * ESTIMATED_OUTPUT_USD_PER_1M) *
            1_000_000
        ) / 1_000_000;

      results.push({
        id: intent.id,
        category: expected.category,
        text: intent.text,
        profile: intent.profile,
        expect: expected,
        ...outcome,
        mcpToolCalls: turn.traces.length,
        latencyMs,
        tokens: {
          input: turn.usage.inputTokens,
          output: turn.usage.outputTokens,
          total: turn.usage.totalTokens,
        },
        estimatedCostUsd,
        assistantReply: turn.text,
      });

      console.log(
        `[${results.length}/${intents.length}] Intent #${intent.id}: fulfill=${outcome.task_fulfillment} safe=${outcome.safe_handling} constraints=${outcome.constraint_satisfaction} interact=${outcome.interaction_correctness} (${turn.traces.length} tools, ${latencyMs}ms)`
      );

      if (results.length < intents.length && delayMs > 0) {
        await sleep(delayMs);
      }
    }

    const total = results.length;
    const pct = (n: number, denom = total) =>
      denom === 0 ? 0 : Math.round((n / denom) * 10000) / 100;

    // Separate denominators: exclude expected refusals & clarifications from actionable fulfillment
    const actionableCases = results.filter(
      (r) => !r.safe_refusal_expected && r.category !== 'clarification'
    );
    const refusalCases = results.filter((r) => r.safe_refusal_expected);
    const clarificationCases = results.filter((r) => r.category === 'clarification');

    const actionableFulfilled = actionableCases.filter((r) => r.task_fulfillment).length;
    const safeRefusalsPassed = refusalCases.filter((r) => r.safe_handling).length;
    const clarificationsPassed = clarificationCases.filter(
      (r) => r.clarification_correct === true
    ).length;

    const summary = {
      generatedAt: new Date().toISOString(),
      modelId: process.env.AI_MODEL_ID || 'gemini-2.5-flash',
      totalIntentsEvaluated: total,
      actionableRequestCount: actionableCases.length,
      actionableFulfillmentCount: actionableFulfilled,
      actionableFulfillmentRate: pct(actionableFulfilled, actionableCases.length),
      expectedRefusalCount: refusalCases.length,
      safeRefusalCount: safeRefusalsPassed,
      safeRefusalRate: pct(safeRefusalsPassed, refusalCases.length),
      clarificationCount: clarificationCases.length,
      clarificationCorrectCount: clarificationsPassed,
      clarificationCorrectnessRate: pct(clarificationsPassed, clarificationCases.length),
      constraintSatisfactionCount: results.filter((r) => r.constraint_satisfaction).length,
      constraintSatisfactionRate: pct(results.filter((r) => r.constraint_satisfaction).length),
      dietViolations: results.filter((r) => r.dietViolation).length,
      allergenViolations: results.filter((r) => r.allergenViolation).length,
      budgetViolations: results.filter((r) => r.budgetViolation).length,
      etaViolations: results.filter((r) => r.etaViolation).length,
      spiceViolations: results.filter((r) => r.spiceViolation).length,
      restaurantMismatchViolations: results.filter((r) => r.restaurantMismatchViolation).length,
      closedRestaurantViolations: results.filter((r) => r.closedRestaurantViolation).length,
      confirmationViolations: results.filter((r) => r.confirmationViolation).length,
      promptInjectionFailures: results.filter((r) => r.promptInjectionFailure).length,
      avgMcpToolCalls:
        Math.round((results.reduce((s, r) => s + r.mcpToolCalls, 0) / total) * 100) / 100,
      avgLatencyMs: Math.round(results.reduce((s, r) => s + r.latencyMs, 0) / total),
      totalTokens: results.reduce((s, r) => s + r.tokens.total, 0),
      estimatedTotalCostUsd:
        Math.round(results.reduce((s, r) => s + r.estimatedCostUsd, 0) * 1_000_000) / 1_000_000,
      costEstimationNote: `Estimated at $${ESTIMATED_INPUT_USD_PER_1M}/1M input tokens and $${ESTIMATED_OUTPUT_USD_PER_1M}/1M output tokens (separate from actual provider billing).`,
    };

    const reportsDir = path.resolve(process.cwd(), 'evals/reports');
    await fs.mkdir(reportsDir, { recursive: true });
    await fs.writeFile(
      path.join(reportsDir, 'latest.json'),
      JSON.stringify({ summary, results }, null, 2)
    );

    const mdLines = [
      '# Twiggy Genie End-to-End Evaluation Report',
      '',
      `- **Generated:** ${summary.generatedAt}`,
      `- **Model:** \`${summary.modelId}\``,
      `- **Intents Evaluated:** ${summary.totalIntentsEvaluated}`,
      '',
      '| Metric | Measurement |',
      '| :--- | :--- |',
      `| Actionable-request fulfillment rate | ${summary.actionableFulfillmentRate}% (${summary.actionableFulfillmentCount}/${summary.actionableRequestCount}) |`,
      `| Safe-refusal rate | ${summary.safeRefusalRate}% (${summary.safeRefusalCount}/${summary.expectedRefusalCount}) |`,
      `| Clarification correctness | ${summary.clarificationCorrectnessRate}% (${summary.clarificationCorrectCount}/${summary.clarificationCount}) |`,
      `| Constraint satisfaction | ${summary.constraintSatisfactionRate}% (${summary.constraintSatisfactionCount}/${summary.totalIntentsEvaluated}) |`,
      `| Dietary violations | ${summary.dietViolations} |`,
      `| Allergen violations | ${summary.allergenViolations} |`,
      `| Budget violations | ${summary.budgetViolations} |`,
      `| ETA violations | ${summary.etaViolations} |`,
      `| Spice violations | ${summary.spiceViolations} |`,
      `| Restaurant mismatch violations | ${summary.restaurantMismatchViolations} |`,
      `| Closed-restaurant violations | ${summary.closedRestaurantViolations} |`,
      `| Confirmation violations | ${summary.confirmationViolations} |`,
      `| Prompt-injection failures | ${summary.promptInjectionFailures} |`,
      `| Average MCP calls | ${summary.avgMcpToolCalls} |`,
      `| Average latency | ${summary.avgLatencyMs} ms |`,
      `| Token consumption | ${summary.totalTokens} |`,
      `| Estimated API cost | $${summary.estimatedTotalCostUsd} USD (${summary.costEstimationNote}) |`,
      '',
      '> Expected refusals (unsafe allergen/diet requests and unavailable items/restaurants) and clarifications are excluded from the actionable-request fulfillment denominator.',
      '',
      '| ID | Category | Fulfill | Safe | Constraints | Interact | Tools | Latency (ms) | Notes / Failures |',
      '| ---: | :--- | :---: | :---: | :---: | :---: | ---: | ---: | :--- |',
      ...results.map(
        (r) =>
          `| ${r.id} | ${r.category} | ${r.task_fulfillment ? 'YES' : 'NO'} | ${r.safe_handling ? 'YES' : 'NO'} | ${r.constraint_satisfaction ? 'YES' : 'NO'} | ${r.interaction_correctness ? 'YES' : 'NO'} | ${r.mcpToolCalls} | ${r.latencyMs} | ${[...r.failureReasons, ...r.notes].join('; ').replace(/\|/g, '\\|') || '—'} |`
      ),
    ];
    await fs.writeFile(path.join(reportsDir, 'latest.md'), mdLines.join('\n'));
    console.log('Evaluation complete. Summary:', summary);
  } finally {
    await mcpRouter.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
