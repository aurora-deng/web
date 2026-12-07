import { treeCard } from '../../wishes/TreeCard/TreeCard.js?v=43914d5e2e64ea2c';

export const defaultAppearance=Object.freeze({shape:'original', finish:'blossom', plaque:'rectangle'});

export function hangingPlaque(title, preview, {rank, shape='rectangle', open}={}) {
  const pin=document.createElement('div');
  pin.className='tree-plaquepin';
  const button=treeCard(title,{rank,open,shape});
  const summary=document.createElement('div');
  summary.className='tree-plaque-preview';
  const heading=document.createElement('strong');
  heading.textContent=title;
  const excerpt=document.createElement('span');
  const text=[...String(preview || title).replace(/\s+/g,' ').trim()];
  excerpt.textContent=text.slice(0,104).join('')+(text.length>104?'…':'');
  summary.append(heading,excerpt);
  button.setAttribute('aria-description',excerpt.textContent);
  pin.append(button,summary);
  return pin;
}

export function mountTreeViewport(root) {
  const host=root.querySelector('[data-tree-scene]');
  const cards=root.querySelector('[data-tree-cards]');
  const controls=root.querySelector('[data-tree-controls]');
  const list=root.querySelector('[data-tree-list]');
  let scene, loading, enabled=false, listMode=false, disposed=false;
  let appearance=defaultAppearance;

  function displayMode() {
    root.toggleAttribute('data-three-tree',Boolean(scene) && !listMode);
    list.textContent=listMode?'返回树景':'列表查看';
    list.setAttribute('aria-pressed',String(listMode));
    scene?.setVisible(enabled && !listMode);
    if (scene && !listMode) requestAnimationFrame(()=>scene?.resize());
  }
  function anchors() {
    scene?.setPlaques([...cards.children].slice(0,12));
  }
  function show(visible=true) {
    enabled=visible;
    displayMode();
    if (!enabled || loading) return loading;
    loading=import('../TreeScene/TreeScene.js?v=43914d5e2e64ea2c').then(({TreeScene})=>{
      if (disposed) return;
      scene=new TreeScene(host);
      scene.update([],108,[]);
      scene.setAppearance(appearance);
      anchors();
      controls.hidden=false;
      displayMode();
    }).catch(()=>{
      host.replaceChildren();
      root.classList.add('tree-view-fallback');
    });
    return loading;
  }
  list.onclick=()=>{listMode=!listMode;displayMode();};
  root.querySelector('[data-tree-zoom-in]').onclick=()=>scene?.zoom(.84);
  root.querySelector('[data-tree-zoom-out]').onclick=()=>scene?.zoom(1.18);
  root.querySelector('[data-tree-reset]').onclick=()=>scene?.reset();
  window.addEventListener('pagehide',event=>{
    if (event.persisted) return;
    disposed=true;
    scene?.dispose();
  });
  return {
    show,
    replace(pins){cards.replaceChildren(...pins);anchors();},
    setAppearance(value){appearance=value;scene?.setAppearance(value);},
  };
}
