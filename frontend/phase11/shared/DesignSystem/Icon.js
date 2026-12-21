const sprite = '/phase11/shared/DesignSystem/icons.svg?v=4af1763e8245ea0e';

export function icon(name) {
  return `<svg class="ds-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="${sprite}#${name}"></use></svg>`;
}

