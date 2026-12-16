import { REVIEW_RUN_MODES } from '@ocr/shared';
import { z } from 'zod';

export const triggerReviewFormSchema = z.object({
  repositoryPath: z.string().trim().min(1, '仓库路径不能为空').max(200),
  mrIid: z
    .string()
    .trim()
    .refine(
      (value) => value.length === 0 || /^[1-9]\d*$/.test(value),
      'MR 编号必须为正整数',
    ),
  commitSha: z.string().trim().min(7, '提交 SHA 至少 7 位字符').max(64),
  mode: z.enum(REVIEW_RUN_MODES),
  legacyJobId: z.string().trim().max(120),
  diffContent: z
    .string()
    .trim()
    .min(1, '请粘贴待评审的 unified diff')
    .max(200_000),
});

export type TriggerReviewFormValues = z.infer<typeof triggerReviewFormSchema>;
