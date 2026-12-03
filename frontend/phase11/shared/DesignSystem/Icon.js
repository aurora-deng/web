const sprite = '/phase11/shared/DesignSystem/icons.svg?v=74eb42af2b9b3227';

export function icon(name) {
  return `<svg class="ds-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="${sprite}#${name}"></use></svg>`;
}

