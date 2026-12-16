import { describe, expect, it, vi } from 'vitest';
import { AppError } from '@ocr/shared';
import { Note } from '../../domain/note.entity';
import type { NoteRepository } from '../../domain/note.repository';
import { NoteService } from '../note.service';

function note(id: string, title: string): Note {
  const now = new Date();
  return Note.restore({
    id,
    title,
    body: '',
    createdAt: now,
    updatedAt: now,
  });
}

function repository(overrides: Partial<NoteRepository> = {}): NoteRepository {
  return {
    list: async () => ({ items: [], total: 0 }),
    create: async (input) => note('n1', input.title),
    createMany: async (inputs) =>
      inputs.map((input, i) => note('n' + i, input.title)),
    findById: async () => null,
    softDelete: async () => false,
    ...overrides,
  };
}

describe('NoteService', () => {
  it('批量创建委托给仓储并保持顺序', async () => {
    const created = [note('a', 'a'), note('b', 'b')];
    const createMany = vi.fn(async () => created);
    const service = new NoteService(repository({ createMany }));

    const result = await service.bulkCreate([
      { title: 'a', body: '' },
      { title: 'b', body: '' },
    ]);
    expect(result).toBe(created);
    expect(createMany).toHaveBeenCalledWith([
      { title: 'a', body: '' },
      { title: 'b', body: '' },
    ]);
  });

  it('软删除成功返回 void，不存在抛 404', async () => {
    const service = new NoteService(
      repository({ softDelete: async () => true }),
    );
    await expect(service.remove('n1')).resolves.toBeUndefined();

    const missing = new NoteService(
      repository({ softDelete: async () => false }),
    );
    await expect(missing.remove('n1')).rejects.toBeInstanceOf(AppError);
    await expect(missing.remove('n1')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });
});
