export interface HinglishNormalization {
  originalText: string;
  normalizedHint: string;
  detectedPhrases: string[];
}

const HINGLISH_REPLACEMENTS: Array<[RegExp, string, string]> = [
  [/\bteekha\b|\bchatpata\b|\bmirchi\b|\btikha\b/gi, 'spicy', 'teekha/chatpata -> spicy'],
  [/\bmeetha\b|\bmithai\b/gi, 'dessert sweet', 'meetha/mithai -> dessert'],
  [/\bjaldi\b|\bfatafat\b|\bturant\b/gi, 'fast delivery low ETA', 'jaldi/fatafat -> fast ETA'],
  [/\bsasta\b|\bkam daam\b|\bbudget mein\b|\bkam budget\b/gi, 'cheaper budget friendly', 'sasta -> cheaper'],
  [/\bbina pyaz lehsun\b|\bshudh\b/gi, 'jain friendly', 'bina pyaz lehsun -> jain'],
  [/\bdo plate\b|\b2 plate\b|\bdo pieces\b|\bdouble\b/gi, 'quantity 2', 'do plate -> quantity 2'],
  [/\bmera usual\b|\bpehle jaisa\b|\broz wala\b/gi, 'usual previous order', 'mera usual -> usual order'],
  [/\bkahan pahuncha\b|\border kahan hai\b|\bstatus batao\b/gi, 'track my order status', 'kahan pahuncha -> track order'],
  [/\bcancel kar do\b|\bhata do\b/gi, 'cancel or remove', 'cancel kar do -> cancel/remove'],
  [/\bthoda kam\b|\bpehle se kam\b|\bhalka\b/gi, 'mild less spicy', 'halka/kam -> mild'],
  [/\bbhookh lagi hai\b|\bkuch accha\b/gi, 'food recommendation', 'bhookh lagi hai -> recommendation'],
];

/**
 * Normalizes Hinglish ordering expressions into clear intent hints without
 * modifying the user's underlying safety constraints (diet or allergens).
 */
export function normalizeHinglishIntent(text: string): HinglishNormalization {
  let working = text;
  const detectedPhrases: string[] = [];

  for (const [pattern, replacement, label] of HINGLISH_REPLACEMENTS) {
    if (pattern.test(working)) {
      detectedPhrases.push(label);
      working = working.replace(pattern, replacement);
    }
  }

  return {
    originalText: text,
    normalizedHint: working,
    detectedPhrases,
  };
}
