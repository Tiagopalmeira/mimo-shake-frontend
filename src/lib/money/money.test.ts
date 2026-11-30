import { describe, expect, it } from 'vitest';
import { formatBRL, formatKg, parseBRLToCents, roundHalfUpDiv, weightPriceCents } from './money';
import { DECIMAL_KEYS, digitsFromInput, digitsToCents, pressDecimalKey, pressDigitKey, sanitizeDecimalInput, type KeypadKey } from './keypad';
import { formatQty, parseQtyToBase } from './quantity';

describe('dinheiro e peso', () => {
  it('arredonda meio-para-cima no preço por peso (750 g × R$ 29,90 = R$ 22,43)', () => {
    expect(weightPriceCents(750, 2990)).toBe(2243);
    expect(weightPriceCents(412, 2990)).toBe(1232); // 12,3188
    expect(weightPriceCents(500, 1)).toBe(1); // 0,5 → 1
    expect(weightPriceCents(499, 1)).toBe(0);
    expect(weightPriceCents(0, 2990)).toBe(0);
  });

  it('roundHalfUpDiv é meio-para-cima (não bancário) e simétrico para negativos', () => {
    expect(roundHalfUpDiv(22425, 1000)).toBe(22);
    expect(roundHalfUpDiv(22500, 1000)).toBe(23);
    expect(roundHalfUpDiv(2500, 1000)).toBe(3); // bancário daria 2
    expect(roundHalfUpDiv(-2500, 1000)).toBe(-3);
    expect(() => roundHalfUpDiv(1.5, 2)).toThrow();
  });

  it('formata reais', () => {
    expect(formatBRL(0)).toBe('R$ 0,00');
    expect(formatBRL(5)).toBe('R$ 0,05');
    expect(formatBRL(123456)).toBe('R$ 1.234,56');
    expect(formatBRL(-190)).toBe('− R$ 1,90');
    expect(formatKg(750)).toBe('0,750');
    expect(formatKg(1412)).toBe('1,412');
  });

  it('lê valores digitados em reais sem float', () => {
    expect(parseBRLToCents('12,00')).toBe(1200);
    expect(parseBRLToCents('1.234,5')).toBe(123450);
    expect(parseBRLToCents('0,1')).toBe(10);
    expect(parseBRLToCents('3')).toBe(300);
    expect(parseBRLToCents('abc')).toBeNull();
    expect(parseBRLToCents('')).toBeNull();
  });

  it('quantidades de estoque em unidade base', () => {
    expect(parseQtyToBase('18,4', 'G')).toBe(18400);
    expect(parseQtyToBase('0,125', 'ML')).toBe(125);
    expect(parseQtyToBase('12', 'UN')).toBe(12);
    expect(parseQtyToBase('1,5', 'UN')).toBeNull();
    expect(formatQty(18400, 'G')).toBe('18,4 kg');
    expect(formatQty(6000, 'ML')).toBe('6 L');
    expect(formatQty(1200, 'UN')).toBe('1.200 un');
  });
});

describe('teclado: dígitos → centavos (maquininha)', () => {
  const type = (keys: KeypadKey[], start = '') => keys.reduce((d, k) => pressDigitKey(d, k), start);

  it('5,0,0,0 → R$ 50,00', () => {
    const d = type(['5', '0', '0', '0']);
    expect(d).toBe('5000');
    expect(digitsToCents(d)).toBe(5000);
    expect(formatBRL(digitsToCents(d))).toBe('R$ 50,00');
  });

  it('00, apagar, limpar e zeros à esquerda', () => {
    expect(type(['1', '00'])).toBe('100');
    expect(type(['0', '0', '7'])).toBe('7');
    expect(type(['1', '2', '⌫'])).toBe('1');
    expect(type(['1', '2', 'C'])).toBe('');
    expect(digitsToCents('')).toBe(0);
  });

  it('respeita o limite de dígitos', () => {
    expect(pressDigitKey('12345', '6', 5)).toBe('12345');
    expect(pressDigitKey('1234', '00', 5)).toBe('1234');
  });

  it('teclado físico: o texto formatado vira dígitos', () => {
    expect(digitsFromInput('R$ 50,005')).toBe('50005'); // digitou 5 no fim
    expect(digitsFromInput('R$ 50,0')).toBe('500'); // backspace
    expect(digitsFromInput('R$ 0,00')).toBe('');
  });

  it('teclado com vírgula para kg/L', () => {
    const v = ['1', '8', ',', '4', ',', '5', '5', '5'].reduce((s, k) => pressDecimalKey(s, k as KeypadKey), '');
    expect(v).toBe('18,455');
    expect(pressDecimalKey('', ',')).toBe('0,');
    expect(DECIMAL_KEYS).toContain(',');
    expect(sanitizeDecimalInput('0012.5abc')).toBe('12,5');
  });
});
