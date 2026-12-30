import prices from './prices.json' with { type: 'json' };
import type { Plan } from './license.ts';

export function validatePrices(p: typeof prices) {
  if (p.mode !== 'TEST' || p.currency !== 'LKR' ||
      ![p.setup, p.monthly, p.annual].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000) ||
      !p.monthly || !p.annual) throw new Error('Expected TEST prices in whole Sri Lankan rupees.');
  return Object.freeze(p);
}

export const rates = validatePrices(prices);
export const money = (rupees: number) => 'LKR ' + rupees.toLocaleString('en-US');

export function quote(action: string, plan: Plan) {
  if (!['activate','renew','replace','cancel','resume'].includes(action) ||
      !['monthly','annual'].includes(plan)) throw new Error('Invalid subscription action or term.');
  const setup = action === 'activate' ? rates.setup : 0;
  const term = action === 'activate' || action === 'renew' ? rates[plan] : 0;
  return { currency: rates.currency, mode: rates.mode, setup, term, total: setup + term };
}
