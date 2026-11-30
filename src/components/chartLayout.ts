/**
 * Como desenhar `n` barras sem estourar a largura (ex.: 30 dias do mês em 1440 px ou num tablet):
 * com muitas barras, os valores somem de cima das barras (ficam no title/aria) e só 1 a cada `labelEvery`
 * rótulos do eixo aparece.
 */
export function chartLayout(n: number): { showValues: boolean; labelEvery: number; gapPx: number } {
  if (n <= 12) return { showValues: true, labelEvery: 1, gapPx: 8 };
  if (n <= 16) return { showValues: false, labelEvery: 1, gapPx: 4 };
  return { showValues: false, labelEvery: Math.ceil(n / 10), gapPx: 2 };
}
