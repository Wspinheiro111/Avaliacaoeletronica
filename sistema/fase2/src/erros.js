// Erros HTTP no mesmo formato da fase 1: Error com `status`.
export const fail = (status, message, extra = {}) => { throw Object.assign(new Error(message), { status, ...extra }); };
export const ensure = (ok, status, message) => { if (!ok) fail(status, message); };
