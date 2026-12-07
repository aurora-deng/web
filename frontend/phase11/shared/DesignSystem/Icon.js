const sprite = '/phase11/shared/DesignSystem/icons.svg?v=edf5e0c46f95b509';

export function icon(name) {
  return `<svg class="ds-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="${sprite}#${name}"></use></svg>`;
}

