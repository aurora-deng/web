/* Exercise the visible design-system control, retaining the native fallback. */
exports.chooseSelect = async (page, selector, value) => {
  const source = page.locator(selector);
  const index = await source.locator('option').evaluateAll((options, wanted) =>
    options.filter(option => !option.hidden).findIndex(option => option.value === wanted), value);
  if (index < 0) throw Error('Missing fixture option: ' + selector);
  if (await source.getAttribute('data-ds-select-source') !== null) {
    const control = page.locator(selector + ' + .ds-select');
    await control.locator('.ds-select-trigger').click();
    const search = control.locator('input[type=search]');
    if (await search.isVisible()) await search.fill('');
    await control.getByRole('option').nth(index).click();
  } else {
    await source.selectOption(value);
  }
  if (await source.inputValue() !== value) throw Error('Dropdown did not commit: ' + selector);
};
