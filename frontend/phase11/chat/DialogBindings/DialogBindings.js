import { createChatScope } from '../ChatScope/ChatScope.js?v=e1e72cb8b0c27f60';
export const dependencies={"resources":[],"commands":[],"types":[],"events":true};
/** Dialog UI subscriptions. All listeners belong to the page lifecycle. */
export function bindDialog(context) {
  const scope=createChatScope(context,dependencies);
  const {listen}=scope;
document.querySelectorAll('[data-close-dialog]').forEach(button => {
  listen(button, 'click', () => button.closest('dialog').close());
});
document.querySelectorAll('dialog').forEach(dialog => {
  listen(dialog, 'click', event => {
    if (event.target === dialog) dialog.close();
  });
});
}
