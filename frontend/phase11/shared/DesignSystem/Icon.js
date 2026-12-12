const sprite = '/phase11/shared/DesignSystem/icons.svg?v=aaa21dfee9a5e099';

export function icon(name) {
  return `<svg class="ds-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="${sprite}#${name}"></use></svg>`;
}

