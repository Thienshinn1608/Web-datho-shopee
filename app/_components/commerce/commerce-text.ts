/** Translate before substituting data so catalog names and amounts remain untouched. */
export function commerceText(t: (value: string) => string, source: string, ...values: unknown[]) {
  return t(source).replace(/\{(\d+)\}/g, (placeholder, index: string) => Number(index) < values.length ? String(values[Number(index)]) : placeholder);
}
