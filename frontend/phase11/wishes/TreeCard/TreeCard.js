const names = { completed: 'completed', skipped: 'skipped', reduced: 'reduced' };
function decorativeEffectsDisabled() {
  try { return localStorage.getItem('nebula:reduce-tree-effects')==='true'; }
  catch { return false; }
}
export const treeMotionReduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches || decorativeEffectsDisabled();

function applyTreeMotion() {
  document.documentElement.toggleAttribute('data-tree-reduced-motion',treeMotionReduced());
}

export function mountTreeMotionSetting(toggle) {
  toggle.checked=decorativeEffectsDisabled();
  toggle.onchange=()=>{
    try { localStorage.setItem('nebula:reduce-tree-effects',String(toggle.checked)); }
    catch { toggle.checked=decorativeEffectsDisabled(); }
    applyTreeMotion();
  };
}

applyTreeMotion();
window.addEventListener('storage',event=>{
  if(event.key==='nebula:reduce-tree-effects' || event.key===null)applyTreeMotion();
});

export function treeCard(text, { rank, open, shape='rectangle' } = {}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tree-card';
  button.dataset.plaqueShape=shape;
  const seal=document.createElement('span');
  seal.className='tree-card-seal';
  seal.setAttribute('aria-hidden','true');
  seal.textContent='福';
  const face = document.createElement('span');
  face.className = 'tree-card-face';
  face.textContent = text;
  button.append(seal,face);
  if (rank) {
    const badge = document.createElement('span');
    badge.className = 'tree-card-rank';
    badge.textContent = `TOP ${rank}`;
    button.append(badge);
  }
  if (open) button.onclick = open;
  return button;
}

export async function playTreeCard(animationDialog, card, { cinematic = false } = {}) {
  if (treeMotionReduced()) return names.reduced;
  const light = navigator.connection?.saveData || (navigator.deviceMemory && navigator.deviceMemory < 4);
  if (!animationDialog || light) {
    const animation = card.animate([{ transform:'rotateY(0)' }, { transform:'rotateY(360deg)' }],
      { duration:600, easing:'cubic-bezier(.2,.9,.2,1)' });
    await animation.finished.catch(() => {});
    return light ? names.reduced : names.completed;
  }
  const face = animationDialog.querySelector('[data-cg-face]');
  face.replaceChildren(card.cloneNode(true));
  face.firstElementChild.tabIndex = -1;
  let outcome = names.skipped;
  const events = new AbortController();
  const options = {signal:events.signal};
  animationDialog.toggleAttribute('data-cinematic',cinematic);
  animationDialog.showModal();
  try {
    await new Promise(resolve => {
      const finish = (value) => { outcome = value; resolve(); };
      const timer = setTimeout(() => finish(names.completed),cinematic?1800:940);
      animationDialog.addEventListener('click', () => { clearTimeout(timer); finish(names.skipped); }, options);
      animationDialog.addEventListener('cancel', event => {
        event.preventDefault();
        clearTimeout(timer);
        finish(names.skipped);
      }, options);
      animationDialog.addEventListener('keydown', event => {
        if (event.code !== 'Space') return;
        event.preventDefault();
        clearTimeout(timer);
        finish(names.skipped);
      }, options);
      animationDialog.addEventListener('close', () => { clearTimeout(timer); finish(names.skipped); }, options);
    });
  } finally {
    events.abort();
    if (animationDialog.open) animationDialog.close();
    face.replaceChildren();
  }
  return outcome;
}
