// Preferencias de interfaz en el navegador (tema, Memoria contraída, bienvenida vista).
// Nunca datos: esos viven en Supabase.

export function readPref(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function writePref(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* modo privado o bloqueado */ }
}
