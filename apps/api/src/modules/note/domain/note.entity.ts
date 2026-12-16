import { AppError } from '@ocr/shared';

/** 笔记实体属性。 */
export interface NoteProps {
  id: string;
  title: string;
  body: string;
  createdAt: Date;
  updatedAt: Date;
}

/** 笔记实体：状态变更只能经实体方法。 */
export class Note {
  private constructor(private readonly props: NoteProps) {}

  static create(input: {
    id: string;
    title: string;
    body?: string;
    now: Date;
  }): Note {
    const title = input.title.trim();
    if (title.length === 0) {
      throw new AppError('VALIDATION_FAILED', '标题不能为空', 400);
    }
    return new Note({
      id: input.id,
      title,
      body: input.body ?? '',
      createdAt: input.now,
      updatedAt: input.now,
    });
  }

  static restore(props: NoteProps): Note {
    return new Note({ ...props });
  }

  get id(): string {
    return this.props.id;
  }

  get title(): string {
    return this.props.title;
  }

  get body(): string {
    return this.props.body;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  get updatedAt(): Date {
    return this.props.updatedAt;
  }

  /** 改名：空白标题违反不变量。 */
  rename(title: string, now: Date): Note {
    const next = title.trim();
    if (next.length === 0) {
      throw new AppError('VALIDATION_FAILED', '标题不能为空', 400);
    }
    return Note.restore({ ...this.props, title: next, updatedAt: now });
  }

  toJSON(): NoteProps {
    return { ...this.props };
  }
}
