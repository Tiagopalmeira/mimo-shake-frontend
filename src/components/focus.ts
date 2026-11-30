/** Primeiro campo digitável do diálogo; sem campo, o primeiro botão. */
export function initialFocusTarget(root: HTMLElement): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>('[data-autofocus]:not([disabled])') ??
    root.querySelector<HTMLElement>('input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled])') ??
    root.querySelector<HTMLElement>('button:not([disabled])')
  );
}
