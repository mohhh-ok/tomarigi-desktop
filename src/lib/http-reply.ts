// An answer of an API that Rust called, and why one failed
export interface HttpReply {
  status: number;
  body: string;
}

export type JudgeErrorKind = "auth" | "rate_limit" | "server" | "network" | "malformed";
