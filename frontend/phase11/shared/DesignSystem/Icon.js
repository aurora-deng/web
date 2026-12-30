const sprite = '/phase11/shared/DesignSystem/icons.svg?v=1474e7a552157b3a';

export function icon(name) {
  return `<svg class="ds-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="${sprite}#${name}"></use></svg>`;
}

