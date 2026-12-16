import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import type { Page } from '@ocr/shared';
import { Public } from '../../pipeline/decorators';
import { NoteService } from './application/note.service';
import type { Note } from './domain/note.entity';
import { BulkCreateNotesDto } from './dto/bulk-create-notes.dto';
import { CreateNoteDto } from './dto/create-note.dto';
import { NoteIdParamDto } from './dto/note-id-param.dto';
import { NotePageResponseDto, NoteResponseDto } from './dto/note-response.dto';
import { PageQueryDto } from './dto/page-query.dto';

/** 笔记接入层：公开只读；写/删默认需要 JWT，避免示例接口被匿名批量修改。 */
@Controller('notes')
export class NoteController {
  constructor(private readonly service: NoteService) {}

  @Public()
  @Get()
  @ApiOperation({ operationId: 'listNotes', summary: '查询笔记列表' })
  @ApiOkResponse({ type: NotePageResponseDto })
  list(@Query() query: PageQueryDto): Promise<Page<Note>> {
    return this.service.list(query);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ operationId: 'getNote', summary: '查询笔记详情' })
  @ApiOkResponse({ type: NoteResponseDto })
  get(@Param() params: NoteIdParamDto): Promise<Note> {
    return this.service.get(params.id);
  }

  @Post()
  @ApiBearerAuth()
  @ApiOperation({ operationId: 'createNote', summary: '创建笔记' })
  @ApiCreatedResponse({ type: NoteResponseDto })
  create(@Body() body: CreateNoteDto): Promise<Note> {
    return this.service.create(body);
  }

  @Post('bulk')
  @ApiBearerAuth()
  @ApiOperation({ operationId: 'bulkCreateNotes', summary: '批量创建笔记' })
  @ApiCreatedResponse({ type: [NoteResponseDto] })
  bulk(@Body() body: BulkCreateNotesDto): Promise<Note[]> {
    return this.service.bulkCreate(body.items);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @ApiOperation({ operationId: 'deleteNote', summary: '删除笔记' })
  @ApiNoContentResponse()
  @HttpCode(204)
  async remove(@Param() params: NoteIdParamDto): Promise<void> {
    await this.service.remove(params.id);
  }
}
