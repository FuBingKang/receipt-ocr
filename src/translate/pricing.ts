/** 费用估算：参考单价（每百万 token），仅供预估，以服务商实际账单为准 */

export interface PriceInfo {
  label: string;
  input: number;
  output: number;
  currency: '¥' | '$';
}

export const PRICING: Record<string, PriceInfo> = {
  'deepseek-chat': { label: 'DeepSeek', input: 1, output: 2, currency: '¥' },
  'deepseek-reasoner': { label: 'DeepSeek R1', input: 4, output: 16, currency: '¥' },
  'qwen-turbo': { label: '通义 Turbo', input: 0.3, output: 0.6, currency: '¥' },
  'qwen-plus': { label: '通义 Plus', input: 0.8, output: 2, currency: '¥' },
  'qwen-max': { label: '通义 Max', input: 2, output: 6, currency: '¥' },
  'glm-4-flash': { label: 'GLM Flash', input: 0, output: 0, currency: '¥' },
  'glm-4-air': { label: 'GLM Air', input: 0.5, output: 0.5, currency: '¥' },
  'gpt-4o-mini': { label: 'GPT-4o mini', input: 0.15, output: 0.6, currency: '$' },
  'gpt-4o': { label: 'GPT-4o', input: 2.5, output: 10, currency: '$' },
  'gpt-4.1-mini': { label: 'GPT-4.1 mini', input: 0.4, output: 1.6, currency: '$' },
};

export function estimateCost(model: string, inputTokens: number, outputTokens: number): string | null {
  const price = PRICING[model];
  if (!price) return null;
  if (price.input === 0 && price.output === 0) return `${price.currency}0 · 免费模型`;
  const amount = (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
  const digits = amount < 0.01 ? 4 : 2;
  return `约 ${price.currency}${amount.toFixed(digits)}（参考价）`;
}
