import { createZodDto } from 'nestjs-zod';
import { pageQuerySchema } from '@ocr/shared';

/** 分页查询 DTO：schema 留在 shared，DTO 跟随使用它的模块。 */
export class PageQueryDto extends createZodDto(pageQuerySchema) {}
