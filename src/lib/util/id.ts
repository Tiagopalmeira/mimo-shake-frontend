import { v7 as uuidv7 } from 'uuid';

/** UUID v7 (ordenável por tempo), gerado no aparelho — inclusive offline. */
export function newId(): string {
  return uuidv7();
}
