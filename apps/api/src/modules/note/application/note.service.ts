import { Inject, Injectable } from '@nestjs/common';
import { AppError, type Page, type PageQuery, pageOf } from '@ocr/shared';
import type { Note } from '../domain/note.entity';
import {
  NOTE_REPOSITORY,
  type NoteRepository,
} from '../domain/note.repository';

/** 笔记用例：编排、事务边界与资源级规则的落点。 */
@Injectable()
export class NoteService {
  constructor(
    @Inject(NOTE_REPOSITORY) private readonly repository: NoteRepository,
  ) {}

  async list(query: PageQuery): Promise<Page<Note>> {
    const { items, total } = await this.repository.list(query);
    return pageOf(items, total, query);
  }

  create(input: { title: string; body: string }): Promise<Note> {
    return this.repository.create(input);
  }

  /** 批量创建：整批在一个事务里，任一条失败全部回滚。 */
  bulkCreate(inputs: Array<{ title: string; body: string }>): Promise<Note[]> {
    return this.repository.createMany(inputs);
  }

  /** 软删除：记录保留，读路径立即不可见。 */
  async remove(id: string): Promise<void> {
    const removed = await this.repository.softDelete(id);
    if (!removed) throw AppError.notFound('笔记不存在');
  }

  async get(id: string): Promise<Note> {
    const note = await this.repository.findById(id);
    if (note === null) throw AppError.notFound('笔记不存在');
    return note;
  }
}
