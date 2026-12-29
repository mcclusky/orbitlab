export function syncRangeSliderVars(slider: HTMLInputElement, valueText: string): void {
  const min = Number(slider.min);
  const progress = (Number(slider.value) - min) / (Number(slider.max) - min);
  slider.style.setProperty('--progress', progress * 100 + '%');
  slider.setAttribute('aria-valuetext', valueText);
}

/** Wire a disclosure, returning a setter for changes made elsewhere in the UI. */
export function disclosure(id: string, dropdown = false) {
  const button = document.getElementById(id)!;
  const panel = document.getElementById(button.getAttribute('aria-controls')!)!;
  function setOpen(open: boolean) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open && dropdown) panel.scrollIntoView({ block: 'nearest' });
  }
  button.addEventListener('click', () => setOpen(panel.hidden));
  if (dropdown) {
    document.addEventListener('click', event => {
      if (!button.contains(event.target as Node)) setOpen(false);
    });
    document.addEventListener('focusin', event => {
      if (!button.parentElement!.contains(event.target as Node)) setOpen(false);
    });
    button.parentElement!.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !panel.hidden) {
        event.stopPropagation();
        setOpen(false);
        button.focus();
      }
    });
  }
  return setOpen;
}
