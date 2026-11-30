import type { Unit } from '@/lib/api/types';

// Estoque é guardado na unidade base inteira (UN, G, ML). A tela mostra G como kg e ML como L.

export function displayUnit(unit: Unit): string {
  return unit === 'G' ? 'kg' : unit === 'ML' ? 'L' : 'un';
}

export function baseUnitLabel(unit: Unit): string {
  return unit === 'G' ? 'g' : unit === 'ML' ? 'ml' : 'un';
}

/** Fator entre a unidade exibida e a base: kg→g e L→ml = 1000. */
export function unitFactor(unit: Unit): number {
  return unit === 'UN' ? 1 : 1000;
}

/** Número com até 3 casas, vírgula decimal, sem zeros à direita: 18400 G → "18,4" */
export function formatQtyNumber(base: number, unit: Unit): string {
  const factor = unitFactor(unit);
  const neg = base < 0;
  const abs = Math.abs(Math.round(base));
  const int = Math.floor(abs / factor);
  const frac = abs % factor;
  let s = String(int).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (factor > 1 && frac) s += ',' + String(frac).padStart(3, '0').replace(/0+$/, '');
  return (neg ? '−' : '') + s;
}

/** 18400 G → "18,4 kg" */
export function formatQty(base: number, unit: Unit): string {
  return `${formatQtyNumber(base, unit)} ${displayUnit(unit)}`;
}

/** "18,4" em kg → 18400 g. Inteiro na base; null se inválido. Feito por string, sem float. */
export function parseQtyToBase(text: string, unit: Unit): number | null {
  const s = text.trim().replace('.', ',');
  if (!s || !/^\d*(,\d*)?$/.test(s)) return null;
  const [i = '', d = ''] = s.split(',');
  const factor = unitFactor(unit);
  if (factor === 1) {
    if (d && /[1-9]/.test(d)) return null; // unidade não aceita fração
    return Number(i || '0');
  }
  const decimals = d.slice(0, 3).padEnd(3, '0');
  return Number(i || '0') * factor + Number(decimals);
}
