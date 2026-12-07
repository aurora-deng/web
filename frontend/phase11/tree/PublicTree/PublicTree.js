import { treeApi } from '../TreeApi/TreeApi.js?v=edf5e0c46f95b509';
import { wishesApi } from '../../wishes/WishesApi/WishesApi.js?v=edf5e0c46f95b509';
import { treeCard, playTreeCard } from '../../wishes/TreeCard/TreeCard.js?v=edf5e0c46f95b509';
import { storyText } from '../StoryPreview/StoryPreview.js?v=edf5e0c46f95b509';
import { hangingPlaque, mountTreeViewport } from '../TreeViewport/TreeViewport.js?v=edf5e0c46f95b509';
import {PublicTreeFeed} from './PublicTreeFeed.js?v=edf5e0c46f95b509';
const capacity=36;

export function mountPublicTree(root, api, openStory) {
  const viewport=mountTreeViewport(root);
  const ranking = root.querySelector('[data-wish-ranking]');
  const status = root.querySelector('[data-tree-status]');
  const retry = root.querySelector('[data-tree-retry]');
  const dialog = root.querySelector('[data-tree-cg]');
  let showing, previousSnapshot, category='';
  const feed=new PublicTreeFeed(api);
  const viewed = new Set();

  function card(post, rank, hanging=false) {
    const {title,excerpt}=storyText(post);
    const choose=event=>open(post.id,event.currentTarget,rank);
    return hanging ? hangingPlaque(title,excerpt,{rank,open:choose}) : treeCard(title,{rank,open:choose});
  }

  async function open(id, element, rank) {
    if (showing) return;
    showing = true;
    try {
      await openStory(id, async () => {
        let first = false;
        if (rank && !viewed.has(id)) {
          viewed.add(id);
          const claim = await api.request(wishesApi.postWishesCardsPostView({post:id}),{
            data:{outcome:'started'},signal:AbortSignal.timeout(1800),
          }).catch(()=>null);
          first=Boolean(claim?.recorded);
        }
        const outcome=await playTreeCard(dialog,element,{cinematic:first});
        if(first) void api.request(wishesApi.postWishesCardsPostView({post:id}),{data:{outcome}}).catch(()=>{});
      });
    } catch (error) {
      status.textContent = error.message;
    } finally { showing = false; }
  }

  function paint(posts, rankItems, wishItems) {
    const byId=new Map(posts.map(post=>[post.id,post]));
    const allRank=new Map(rankItems.map((item,index)=>[item.postId,index+1]));
    const wishes=new Map(wishItems.map(item=>[item.postId,item.rank]));
    const wishIds=[...wishes.keys()].filter(id=>byId.has(id));
    const signature=JSON.stringify(posts.map(post=>[post.id,post.version,allRank.get(post.id),wishes.get(post.id)]));
    if(signature===previousSnapshot) {
      status.textContent=posts.length ? `挂了 ${Math.min(posts.length,capacity)} 篇故事` : '还没有公开故事。你可以从广场发布第一篇。';
      return;
    }
    previousSnapshot=signature;
    const short=posts.slice(0,capacity).map(post=>card(post,allRank.get(post.id),true));
    viewport.replace(short);
    ranking.hidden=!wishIds.length;
    ranking.querySelector('div').replaceChildren(...wishIds.map(id=>card(byId.get(id),wishes.get(id))));
    status.textContent=posts.length ? `挂了 ${short.length} 篇故事${short.length>12?' · 列表可查看全部':''}` : '还没有公开故事。你可以从广场发布第一篇。';
  }

  async function refresh() {
    const selected=category;
      retry.hidden=true;
      status.textContent='正在读取公开故事…';
      try {
        const snapshot=await feed.read(selected);
        if(!snapshot||selected!==category)return;
        const {posts,ranks,wishes}=snapshot;
        paint(posts,ranks,wishes);
        if(!posts.length&&selected)status.textContent='这个领域还没有公开故事。';
        if (posts.length && status.textContent==='正在读取公开故事…')
          status.textContent=`挂了 ${Math.min(posts.length,capacity)} 篇故事`;
      } catch (error) {
        if(selected!==category)return;
        status.textContent=error.message;
        retry.hidden=false;
      }
  }
  function setCategory(value,{reload=true}={}) {
    const next=String(value||'');
    if(next!==category){category=next;feed.cancel();previousSnapshot=undefined;viewport.replace([]);ranking.hidden=true;}
    return reload?refresh():Promise.resolve();
  }
  addEventListener('pagehide',()=>feed.cancel(),{once:true});
  retry.onclick=refresh;
  return {refresh,setCategory,show:viewport.show};
}
