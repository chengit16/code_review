import { AppError, type ReasoningEffort } from '@ocr/shared';

export interface AgentSchemeProps {
  id: string;
  name: string;
  description: string;
  modelName: string;
  baseUrl: string | null;
  apiKeyEnvVar: string;
  apiKeyCiphertext: string | null;
  apiKeyMask: string | null;
  reasoningEffort: ReasoningEffort;
  systemPrompt: string;
  maxSteps: number;
  isDefault: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** 面向外部响应的方案视图：严禁暴露加密密文或明文 API Key。 */
export interface AgentSchemePublicProps
  extends Omit<AgentSchemeProps, 'apiKeyCiphertext'> {
  hasApiKey: boolean;
}

const ENV_VAR_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;

/** Mastra 评审方案聚合根：封装模型、推理强度、加密密钥与环境变量兜底不变量。 */
export class AgentScheme {
  private constructor(private readonly props: AgentSchemeProps) {}

  static create(input: {
    id: string;
    name: string;
    description?: string;
    modelName: string;
    baseUrl?: string | null;
    apiKeyEnvVar?: string;
    apiKeyCiphertext?: string | null;
    apiKeyMask?: string | null;
    reasoningEffort?: ReasoningEffort;
    systemPrompt: string;
    maxSteps?: number;
    isDefault?: boolean;
    now: Date;
  }): AgentScheme {
    const name = input.name.trim();
    const modelName = input.modelName.trim();
    const systemPrompt = input.systemPrompt.trim();
    const apiKeyEnvVar = (
      input.apiKeyEnvVar ?? 'MASTRA_DEFAULT_API_KEY'
    ).trim();
    const maxSteps = input.maxSteps ?? 6;

    if (name.length === 0) {
      throw new AppError('VALIDATION_FAILED', '方案名称不能为空', 400);
    }
    if (modelName.length === 0) {
      throw new AppError('VALIDATION_FAILED', '模型名称不能为空', 400);
    }
    if (systemPrompt.length < 10) {
      throw new AppError(
        'VALIDATION_FAILED',
        '系统提示词不能少于 10 个字符',
        400,
      );
    }
    if (!ENV_VAR_PATTERN.test(apiKeyEnvVar)) {
      throw new AppError(
        'VALIDATION_FAILED',
        '密钥环境变量名必须为大写字母与下划线组合',
        400,
      );
    }
    if (maxSteps < 1 || maxSteps > 20) {
      throw new AppError(
        'VALIDATION_FAILED',
        '最大步数必须在 1 到 20 之间',
        400,
      );
    }

    const baseUrl =
      input.baseUrl === undefined || input.baseUrl === null
        ? null
        : input.baseUrl.trim() || null;

    return new AgentScheme({
      id: input.id,
      name,
      description: (input.description ?? '').trim(),
      modelName,
      baseUrl,
      apiKeyEnvVar,
      apiKeyCiphertext: input.apiKeyCiphertext ?? null,
      apiKeyMask: input.apiKeyMask ?? null,
      reasoningEffort: input.reasoningEffort ?? 'MEDIUM',
      systemPrompt,
      maxSteps,
      isDefault: input.isDefault ?? false,
      isActive: true,
      createdAt: input.now,
      updatedAt: input.now,
    });
  }

  static restore(props: AgentSchemeProps): AgentScheme {
    return new AgentScheme({ ...props });
  }

  get id(): string {
    return this.props.id;
  }

  get name(): string {
    return this.props.name;
  }

  get description(): string {
    return this.props.description;
  }

  get modelName(): string {
    return this.props.modelName;
  }

  get baseUrl(): string | null {
    return this.props.baseUrl;
  }

  get apiKeyEnvVar(): string {
    return this.props.apiKeyEnvVar;
  }

  get apiKeyCiphertext(): string | null {
    return this.props.apiKeyCiphertext;
  }

  get apiKeyMask(): string | null {
    return this.props.apiKeyMask;
  }

  get hasApiKey(): boolean {
    return (
      this.props.apiKeyCiphertext !== null &&
      this.props.apiKeyCiphertext.length > 0
    );
  }

  get reasoningEffort(): ReasoningEffort {
    return this.props.reasoningEffort;
  }

  get systemPrompt(): string {
    return this.props.systemPrompt;
  }

  get maxSteps(): number {
    return this.props.maxSteps;
  }

  get isDefault(): boolean {
    return this.props.isDefault;
  }

  get isActive(): boolean {
    return this.props.isActive;
  }

  get createdAt(): Date {
    return this.props.createdAt;
  }

  get updatedAt(): Date {
    return this.props.updatedAt;
  }

  /** 应用局部更新并保持领域不变量。 */
  patch(
    changes: Partial<{
      name: string;
      description: string;
      modelName: string;
      baseUrl: string | null;
      apiKeyEnvVar: string;
      apiKeyCiphertext: string | null;
      apiKeyMask: string | null;
      reasoningEffort: ReasoningEffort;
      systemPrompt: string;
      maxSteps: number;
      isDefault: boolean;
      isActive: boolean;
    }>,
    now: Date,
  ): AgentScheme {
    const apiKeyCiphertext =
      changes.apiKeyCiphertext === undefined
        ? this.props.apiKeyCiphertext
        : changes.apiKeyCiphertext;
    const apiKeyMask =
      changes.apiKeyMask === undefined
        ? this.props.apiKeyMask
        : changes.apiKeyMask;

    const created = AgentScheme.create({
      id: this.props.id,
      name: changes.name ?? this.props.name,
      description: changes.description ?? this.props.description,
      modelName: changes.modelName ?? this.props.modelName,
      baseUrl:
        changes.baseUrl === undefined ? this.props.baseUrl : changes.baseUrl,
      apiKeyEnvVar: changes.apiKeyEnvVar ?? this.props.apiKeyEnvVar,
      apiKeyCiphertext,
      apiKeyMask,
      reasoningEffort: changes.reasoningEffort ?? this.props.reasoningEffort,
      systemPrompt: changes.systemPrompt ?? this.props.systemPrompt,
      maxSteps: changes.maxSteps ?? this.props.maxSteps,
      isDefault: changes.isDefault ?? this.props.isDefault,
      now,
    });
    return AgentScheme.restore({
      ...created.props,
      isActive: changes.isActive ?? this.props.isActive,
      createdAt: this.props.createdAt,
      updatedAt: now,
    });
  }

  /** 序列化为对外安全的响应对象（显式剔除密文字段）。 */
  toJSON(): AgentSchemePublicProps {
    const { apiKeyCiphertext: _omit, ...safe } = this.props;
    return {
      ...safe,
      hasApiKey: this.hasApiKey,
    };
  }
}
