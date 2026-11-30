// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MONEY_KEYS, pressDigitKey } from '@/lib/money/keypad';
import { MoneyField } from './fields';
import { Keypad } from './Keypad';

function Harness() {
  const [digits, setDigits] = useState('');
  return (
    <>
      <MoneyField label="Quanto o cliente entregou?" digits={digits} onDigits={setDigits} />
      <Keypad keys={MONEY_KEYS} onKey={(k) => setDigits((d) => pressDigitKey(d, k))} />
    </>
  );
}

afterEach(cleanup);

describe('teclado na tela + campo de dinheiro', () => {
  it('toque em 5,0,0,0 mostra R$ 50,00; apagar volta para R$ 5,00', () => {
    render(<Harness />);
    for (const k of ['5', '0', '0', '0']) fireEvent.click(screen.getByRole('button', { name: k }));
    const input = screen.getByLabelText('Quanto o cliente entregou?') as HTMLInputElement;
    expect(input.value).toBe('R$ 50,00');
    fireEvent.click(screen.getByRole('button', { name: 'Apagar' }));
    expect(input.value).toBe('R$ 5,00');
  });

  it('teclado físico: digitar no campo também preenche os centavos', () => {
    render(<Harness />);
    const input = screen.getByLabelText('Quanto o cliente entregou?') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '1234' } });
    expect(input.value).toBe('R$ 12,34');
    fireEvent.change(input, { target: { value: 'R$ 12,345' } });
    expect(input.value).toBe('R$ 123,45');
  });
});
