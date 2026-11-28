/** Database errors may include failing rows, credentials or customer PII. */
export function reportServerError(context: string, error: unknown) {
  const candidate = error as { name?: unknown; code?: unknown } | null;
  const name = typeof candidate?.name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(candidate.name) ? candidate.name : 'UnknownError';
  const code = typeof candidate?.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(candidate.code) ? candidate.code : undefined;
  console.error(context, { name, ...(code ? { code } : {}) });
}
