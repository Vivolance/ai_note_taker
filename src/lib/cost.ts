import { getModelInfo } from '@/config/constants';

/** Estimated USD cost of a request, or null when the model's price is unknown. */
export function estimateCostUsd(model: string | null, inputTokens: number, outputTokens: number): number | null {
  const info = getModelInfo(model);
  if (!info) return null;
  return (inputTokens * info.inputPricePerMTok + outputTokens * info.outputPricePerMTok) / 1_000_000;
}

export function formatUsd(value: number): string {
  if (value < 0.01) return '< $0.01';
  return `$${value.toFixed(2)}`;
}
