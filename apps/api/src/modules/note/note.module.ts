import { Module } from '@nestjs/common';
import { NoteService } from './application/note.service';
import { NOTE_REPOSITORY } from './domain/note.repository';
import { NotePrismaRepository } from './infrastructure/note.prisma.repository';
import { NoteController } from './note.controller';

@Module({
  controllers: [NoteController],
  providers: [
    NoteService,
    { provide: NOTE_REPOSITORY, useClass: NotePrismaRepository },
  ],
})
export class NoteModule {}
