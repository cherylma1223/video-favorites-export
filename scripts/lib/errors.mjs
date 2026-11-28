// 统一错误类型 —— 退出码即契约，上层模型据此决策，不用猜日志
export const EXIT = { OK: 0, PRECHECK: 2, RATE_LIMIT: 3, DOM_CHANGED: 4 };

export class ExportError extends Error {
  constructor(message, exitCode) { super(message); this.name = "ExportError"; this.exitCode = exitCode; }
}

export class PrecheckError extends ExportError {
  constructor(message) { super(message); this.name = "PrecheckError"; this.exitCode = EXIT.PRECHECK; }
}

export class RateLimitError extends ExportError {
  constructor(message) { super(message); this.name = "RateLimitError"; this.exitCode = EXIT.RATE_LIMIT; }
}

export class DomChangedError extends ExportError {
  constructor(message) { super(message); this.name = "DomChangedError"; this.exitCode = EXIT.DOM_CHANGED; }
}
