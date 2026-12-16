import type { Note as NoteRow } from '../../../platform/prisma/generated/client';
import { Note } from '../domain/note.entity';

/** 存储行 → 领域实体。 */
export function toNote(row: NoteRow): Note {
  return Note.restore({
    id: row.id,
    title: row.title,
    body: row.body,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}
