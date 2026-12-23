/** Error con un mensaje pensado para mostrarse en la app. */
export class UserError extends Error {}
/** No es culpa del recuerdo (por ejemplo, no hay internet): queda en espera y se reintenta al volver a abrir. */
export class LaterError extends UserError {}
