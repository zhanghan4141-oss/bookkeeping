/** MCP 层鉴权/业务错误：handler 捕获后转 isError 结构化返回 */
export class McpAuthError extends Error {
  constructor(
    readonly status: 401 | 403,
    message: string,
    readonly scopes?: string[],
  ) {
    super(message);
  }
}

/** 工具结果里的错误帧（规范 §6.10 降级：isError 结构化 + 可自纠错信息） */
export function mcpError(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  return {
    content: [{ type: 'text' as const, text: msg }],
    isError: true,
  };
}