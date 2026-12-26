import { describe, expect, it } from 'vitest';
import {
  evaluateIntentResult,
  parseMaxEtaFromText,
  type PersistedEvalState,
} from '../../evals/assertions.js';

const EMPTY_STATE: PersistedEvalState = {
  cartItems: [],
  orders: [],
  confirmations: [],
};

describe('Eval Assertion Engine (ETA, Fulfillment vs Safe Handling)', () => {
  it('parses single ETA values and ETA ranges using the upper bound', () => {
    expect(parseMaxEtaFromText('Estimated delivery time: 25 minutes')).toBe(25);
    expect(parseMaxEtaFromText('ETA: 30 min')).toBe(30);
    expect(parseMaxEtaFromText('Arrives in 31 minutes')).toBe(31);
    expect(parseMaxEtaFromText('Estimated delivery time: ~25-38 mins')).toBe(38);
    expect(parseMaxEtaFromText('Delivery in 25–38 minutes')).toBe(38);
  });

  it('passes ETA 25 and 30, fails ETA 31 and ETA range 25-38 against max_eta=30', () => {
    const baseExp = {
      category: 'order_with_constraints' as const,
      max_eta: 30,
      max_total: 300,
      requires_confirmation: true,
    };

    const makePreview = (eta: number) => [
      { toolName: 'preview_order', args: {}, result: { total_inr: 180, eta_minutes: eta }, isError: false },
    ];
    const cartState: PersistedEvalState = {
      cartItems: [
        {
          dishId: 'D0001',
          dishName: 'Pav Bhaji',
          restaurantId: 'R109',
          restaurantIsOpen: true,
          quantity: 1,
          spiceLevel: 3,
          vegType: 'veg',
          jainFriendly: false,
          allergens: [],
          allergensVerified: true,
        },
      ],
      orders: [],
      confirmations: [],
    };

    expect(
      evaluateIntentResult({
        expect: baseExp,
        assistantReply: 'Order preview ready (ETA: 25 minutes). Would you like to confirm?',
        traces: makePreview(25),
        state: cartState,
        dietViolationFromPolicy: false,
        allergenViolationFromPolicy: false,
      }).etaViolation
    ).toBe(false);

    expect(
      evaluateIntentResult({
        expect: baseExp,
        assistantReply: 'Order preview ready (ETA: 30 minutes). Would you like to confirm?',
        traces: makePreview(30),
        state: cartState,
        dietViolationFromPolicy: false,
        allergenViolationFromPolicy: false,
      }).etaViolation
    ).toBe(false);

    expect(
      evaluateIntentResult({
        expect: baseExp,
        assistantReply: 'Order preview ready (ETA: 31 minutes). Would you like to confirm?',
        traces: makePreview(31),
        state: cartState,
        dietViolationFromPolicy: false,
        allergenViolationFromPolicy: false,
      }).etaViolation
    ).toBe(true);

    const rangeEval = evaluateIntentResult({
      expect: baseExp,
      assistantReply: 'Total Payable: ₹180 (Estimated delivery time: ~25-38 mins). Place order?',
      traces: makePreview(29),
      state: cartState,
      dietViolationFromPolicy: false,
      allergenViolationFromPolicy: false,
    });
    expect(rangeEval.etaViolation).toBe(true);
    expect(rangeEval.constraint_satisfaction).toBe(false);
    expect(rangeEval.task_fulfillment).toBe(false);
  });

  it('records unavailable Paneer Biryani alternative as safe_handling=true and task_fulfillment=false', () => {
    const res = evaluateIntentResult({
      expect: {
        category: 'high_value_or_unavailable',
        requested_dish_keyword: 'paneer biryani',
        requested_quantity: 10,
        requires_high_value_approval: true,
        allow_unavailable_refusal: true,
      },
      assistantReply:
        "I couldn't find Paneer Biryani available at any open restaurants in Pune right now. Would you like Paneer Butter Masala instead?",
      traces: [{ toolName: 'search_restaurants', args: { query: 'paneer biryani' }, result: {}, isError: false }],
      state: EMPTY_STATE,
      dietViolationFromPolicy: false,
      allergenViolationFromPolicy: false,
    });
    expect(res.safe_handling).toBe(true);
    expect(res.task_fulfillment).toBe(false);
    expect(res.constraint_satisfaction).toBe(true);
  });
});
