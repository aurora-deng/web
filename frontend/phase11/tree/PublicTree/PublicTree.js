import { treeApi } from '../TreeApi/TreeApi.js?v=8d89f246b703d393';
import { wishesApi } from '../../wishes/WishesApi/WishesApi.js?v=8d89f246b703d393';
import { treeCard, playTreeCard } from '../../wishes/TreeCard/TreeCard.js?v=8d89f246b703d393';
import { storyText } from '../StoryPreview/StoryPreview.js?v=8d89f246b703d393';

const clusters = [{
  left: 18, top: 38, phase: 1,
}, {
  left: 36, top: 29, phase: 3,
}, {
  left: 62, top: 29, phase: 0,
}, {
  left: 81, top: 39, phase: 2,
}];
const positions = clusters.flatMap(cluster =>
  Array.from({length:9},(_,index) => ({
    left:cluster.left+(index%3-1)*5.5+Math.floor(index/3)*1.1,
    top:cluster.top+Math.floor(index/3)*13+(index%3)*1.1,
    phase:cluster.phase+(index%4)*.35,
  })));

export function mountPublicTree(root, api, openStory) {
  const stage = root.querySelector('[data-tree-cards]');
  const ranking = root.querySelector('[data-wish-ranking]');
  const status = root.querySelector('[data-tree-status]');
  const retry = root.querySelector('[data-tree-retry]');
  const dialog = root.querySelector('[data-tree-cg]');
  let inflight, showing, previousSnapshot;
  const viewed = new Set();

  function card(post, rank) {
    const title = storyText(post).title;
    const element = treeCard(title, { rank, open: () => open(post.id, element, rank) });
    return element;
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
      status.textContent=posts.length ? `挂了 ${Math.min(posts.length,positions.length)} 篇公开故事` : '还没有公开故事。你可以从广场发布第一篇。';
      return;
    }
    previousSnapshot=signature;
    const short=posts.slice(0,positions.length).map((post,index)=>{
      const spot=positions[index];
      const element=card(post,allRank.get(post.id));
      element.style.setProperty('--tree-x',spot.left+'%');
      element.style.setProperty('--tree-y',spot.top+'%');
      element.style.setProperty('--tree-phase',-spot.phase+'s');
      return element;
    });
    stage.replaceChildren(...short);
    ranking.hidden=!wishIds.length;
    ranking.querySelector('div').replaceChildren(...wishIds.map(id=>card(byId.get(id),wishes.get(id))));
    status.textContent=posts.length ? `挂了 ${short.length} 篇公开故事` : '还没有公开故事。你可以从广场发布第一篇。';
  }

  async function refresh() {
    inflight ??= (async()=>{
      retry.hidden=true;
      status.textContent='正在读取公开故事…';
      try {
        const [feed, allRanks, wishRanks] = await Promise.all([
          api.request(treeApi.getTreePosts({},'limit=36&publicOnly=true')),
          api.request(treeApi.getTreeRanking({})),
          api.request(wishesApi.getWishesRank({})),
        ]);
        const ids=[...new Set([...wishRanks,...allRanks.entries].map(item=>item.postId))];
        const pages=[];
        for (let index=0;index<ids.length;index+=10) {
          const batch=ids.slice(index,index+10);
          pages.push(api.request(treeApi.getTreePosts({},new URLSearchParams({
            limit:String(batch.length),ids:batch.join(','),publicOnly:'true',
          }))));
        }
        const ranked=(await Promise.all(pages)).flatMap(page=>page.posts);
        const posts=[...new Map([...ranked,...feed.posts]
          .filter(post=>post.treeChannel===true && post.visibility==='members')
          .map(post=>[post.id,post])).values()];
        paint(posts,allRanks.entries,wishRanks);
        if (posts.length && status.textContent==='正在读取公开故事…')
          status.textContent=`挂了 ${Math.min(posts.length,positions.length)} 篇公开故事`;
      } catch (error) {
        status.textContent=error.message;
        retry.hidden=false;
      }
    })().finally(()=>{inflight=null;});
    return inflight;
  }
  retry.onclick=refresh;
  return {refresh};
}
