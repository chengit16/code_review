import type { PageQuery } from '@ocr/shared';
import type { Note } from './note.entity';

/** 仓储注入令牌。 */
export const NOTE_REPOSITORY = Symbol('NOTE_REPOSITORY');

/** 笔记仓储端口：domain 只声明能力，不关心存储实现。 */
export interface NoteRepository {
  list(query: PageQuery): Promise<{ items: Note[]; total: number }>;
  create(input: { title: string; body: string }): Promise<Note>;
  createMany(inputs: Array<{ title: string; body: string }>): Promise<Note[]>;
  findById(id: string): Promise<Note | null>;
  softDelete(id: string): Promise<boolean>;
}
