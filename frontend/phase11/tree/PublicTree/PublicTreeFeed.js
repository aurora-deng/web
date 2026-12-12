import {treeApi} from '../TreeApi/TreeApi.js?v=e1e72cb8b0c27f60';
import {wishesApi} from '../../wishes/WishesApi/WishesApi.js?v=e1e72cb8b0c27f60';

/** Every source, including ranked additions, must use the selected category. */
export class PublicTreeFeed {
  constructor(api){this.api=api;this.revision=0;}
  cancel(){++this.revision;this.controller?.abort();this.pending=null;}
  read(category='') {
    category=String(category);
    if(this.pending&&this.category===category)return this.pending;
    this.cancel();this.category=category;
    const revision=this.revision,controller=this.controller=new AbortController();
    const task=this.load(category,controller.signal).then(result=>
      !controller.signal.aborted&&revision===this.revision?result:null
    ).catch(error=>{if(controller.signal.aborted||revision!==this.revision)return null;throw error;})
      .finally(()=>{if(this.pending===task)this.pending=null;});
    this.pending=task;return task;
  }
  async load(category,signal) {
    const filter=category?{category}:{};
    const request=path=>this.api.request(path,{signal});
    const [feed,ranks,wishes]=await Promise.all([
      request(treeApi.getTreePosts({},new URLSearchParams({limit:'36',publicOnly:'true',...filter}))),
      request(treeApi.getTreeRanking({},new URLSearchParams(filter))),
      request(wishesApi.getWishesRank({})),
    ]);
    const ids=[...new Set([...wishes,...ranks.entries].map(item=>String(item.postId)))];
    const pages=[];
    for(let i=0;i<ids.length;i+=10){const batch=ids.slice(i,i+10);pages.push(request(treeApi.getTreePosts({},
      new URLSearchParams({limit:String(batch.length),ids:batch.join(','),publicOnly:'true',...filter}))));}
    const ranked=(await Promise.all(pages)).flatMap(page=>page.posts);
    const posts=[...new Map([...ranked,...feed.posts].filter(post=>post.treeChannel===true&&post.visibility==='members'&&
      (!category||String(post.categoryId)===category)).map(post=>[post.id,post])).values()];
    return {posts,ranks:ranks.entries,wishes};
  }
}
