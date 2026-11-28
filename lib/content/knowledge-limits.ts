export const knowledgeFileBytes = 5 * 1024 * 1024;
// JSON escaping can double a plain-text file's wire size. Keep this route bounded.
export const knowledgeRequestBytes = knowledgeFileBytes * 2 + 16_384;
