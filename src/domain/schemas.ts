/**
 * Single source of truth for request/response shapes.
 *
 * Everything crossing a trust boundary — HTTP body, route handler input, form
 * submit — is parsed here first. The inferred TS types are then re-exported so
 * callers never hand-write a parallel interface that can drift from the check.
 */
import { z } from 'zod';

export const MAX_TITLE = 200;
export const MAX_CONTENT = 5000;
export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 40;

/**
 * Tags arrive as either `["a","b"]` or, from a textarea, as free text with
 * `#hashtags`. Normalising in one place keeps "产品" and "  #产品 " from becoming
 * two different rows in the tag filter.
 */
export const tagSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_TAG_LENGTH)
  .transform((t) => t.replace(/^#+/, '').trim().toLowerCase())
  .refine((t) => t.length > 0, { message: '标签不能为空' });

export const tagsSchema = z
  .array(tagSchema)
  .max(MAX_TAGS, `最多 ${MAX_TAGS} 个标签`)
  .transform((tags) => Array.from(new Set(tags)));

export const createIdeaSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, '标题不能为空')
    .max(MAX_TITLE, `标题最多 ${MAX_TITLE} 字`),
  content: z
    .string()
    .trim()
    .min(1, '内容不能为空')
    .max(MAX_CONTENT, `内容最多 ${MAX_CONTENT} 字`),
  isPublic: z.boolean().default(true),
  tags: tagsSchema.default([]),
});
export type CreateIdeaInput = z.infer<typeof createIdeaSchema>;

export const updateIdeaSchema = createIdeaSchema.partial();
export type UpdateIdeaInput = z.infer<typeof updateIdeaSchema>;

export const listIdeasSchema = z.object({
  search: z.string().trim().max(200).optional(),
  mineOnly: z.coerce.boolean().optional(),
  tags: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (v === undefined ? undefined : Array.isArray(v) ? v : v.split(',')))
    .pipe(z.array(z.string().trim().min(1)).max(MAX_TAGS).optional()),
  sort: z.enum(['latest', 'popular']).default('latest'),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});
export type ListIdeasInput = z.infer<typeof listIdeasSchema>;

export const matchIdeasSchema = z.object({
  ranking: z.enum(['semantic', 'guarded-hybrid']).default('semantic'),
  /** Either an existing idea to base the search on… */
  ideaId: z.string().uuid().optional(),
  /** …or free text to match against (used by the compose box as you type). */
  text: z.string().trim().min(1).max(MAX_CONTENT).optional(),
  threshold: z.coerce.number().min(0).max(1).default(0.5),
  limit: z.coerce.number().int().min(1).max(50).default(10),
}).refine((v) => Boolean(v.ideaId) !== Boolean(v.text), {
  message: '必须提供 ideaId 或 text 其中之一',
});

export const createCommentSchema = z.object({
  content: z.string().trim().min(1, '评论不能为空').max(2000, '评论最多 2000 字'),
});

export const embeddingRequestSchema = z.object({
  text: z.string().trim().min(1, '文本不能为空').max(MAX_CONTENT),
});
