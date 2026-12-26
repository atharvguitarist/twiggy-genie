/** An expected failure with a stable code that API clients, MCP clients and the agent can act on. */
export class DomainError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
