import { Injectable } from '@nestjs/common';
import type { PageQuery } from '@ocr/shared';
import { PrismaService } from '../../../platform/prisma';
import type { Note } from '../domain/note.entity';
import type { NoteRepository } from '../domain/note.repository';
import { toNote } from './note.mapper';

/** 未删除条件：软删除的记录对读路径不可见。 */
const VISIBLE = { deletedAt: null } as const;

/** 笔记仓储的 Prisma 实现。 */
@Injectable()
export class NotePrismaRepository implements NoteRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: PageQuery): Promise<{ items: Note[]; total: number }> {
    const where = VISIBLE;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.note.findMany({
        where,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.note.count({ where }),
    ]);
    return { items: rows.map(toNote), total };
  }

  async create(input: { title: string; body: string }): Promise<Note> {
    const row = await this.prisma.note.create({
      data: { title: input.title, body: input.body },
    });
    return toNote(row);
  }

  /** 批量写入在一个事务里：任一条失败，整批回滚。 */
  createMany(inputs: Array<{ title: string; body: string }>): Promise<Note[]> {
    return this.prisma.withTransaction(async (tx) => {
      const rows = [];
      for (const input of inputs) {
        rows.push(await tx.note.create({ data: input }));
      }
      return rows.map(toNote);
    });
  }

  async findById(id: string): Promise<Note | null> {
    const row = await this.prisma.note.findFirst({
      where: { id, ...VISIBLE },
    });
    return row === null ? null : toNote(row);
  }

  /** 软删除：只置位 deletedAt；已删除或不存在返回 false。 */
  async softDelete(id: string): Promise<boolean> {
    const result = await this.prisma.note.updateMany({
      where: { id, ...VISIBLE },
      data: { deletedAt: new Date() },
    });
    return result.count > 0;
  }
}
