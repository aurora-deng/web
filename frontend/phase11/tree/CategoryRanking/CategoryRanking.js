import { treeApi } from '../TreeApi/TreeApi.js?v=aaa21dfee9a5e099';
import { formatShortDateTime } from '../../shared/TimeFormat/TimeFormat.js?v=aaa21dfee9a5e099';
import { storyText } from '../StoryPreview/StoryPreview.js?v=aaa21dfee9a5e099';

export class CategoryRanking {
  constructor(api, { select, list, updated, onSnapshot, onOpen }) {
    Object.assign(this, { api, select, list, updated, onSnapshot, onOpen });
    this.category = '';
    this.generation = 0;
  }

  setCategory(category) {
    if (this.category !== category) {
      this.category = category;
      ++this.generation;
      this.pending = null;
      this.onSnapshot([], []);
      this.updated.textContent = '正在读取…';
      this.message('正在读取所选领域榜单…');
    }
    this.select.value = category;
    return this.refresh();
  }

  refresh() {
    if (this.pending) return this.pending;
    const category = this.category;
    const request = this.read(category, this.generation).catch(error => {
      if (this.pending === request) {
        this.message('榜单暂不可用。', true);
        this.onSnapshot([], []);
      }
      throw error;
    }).finally(() => {
      if (this.pending === request) this.pending = null;
    });
    this.pending = request;
    return request;
  }

  async read(category, generation) {
    const query = new URLSearchParams(category ? { category } : {});
    const data = await this.api.request(treeApi.getTreeRanking({}, query));
    const ids = data.entries.map(rank => rank.postId);
    const posts = ids.length ? (await this.api.request(treeApi.getTreePosts({}, new URLSearchParams({
      limit: '10', ids: ids.join(','), ...(category ? { category } : {}),
    })))).posts : [];
    if (generation !== this.generation) return;
    const postsById = new Map(posts.map(post => [post.id, post]));
    const ranks = data.entries.filter(rank => postsById.has(rank.postId));
    this.updated.textContent = data.settledAt ? `更新于 ${formatShortDateTime(data.settledAt)}` : '等待结算';
    const signature = JSON.stringify([ranks, posts]);
    if (this.signature === signature) return;
    this.signature = signature;
    this.list.replaceChildren();
    if (!ranks.length) this.message('近七日没有可上榜的故事。');
    for (const [index, rank] of ranks.entries()) {
      const post = postsById.get(rank.postId);
      const story = storyText(post);
      const row = document.createElement('li');
      row.className = 'rank-row';
      row.dataset.rank = index + 1;
      const open = document.createElement('button');
      open.type = 'button';
      open.dataset.postId = rank.postId;
      const position = document.createElement('strong');
      position.textContent = String(index + 1);
      position.className = 'rank-number';
      const summary = document.createElement('span');
      summary.className = 'rank-story';
      const caption = document.createElement('strong');
      caption.textContent = story.title;
      const author = document.createElement('small');
      author.textContent = post.authorName;
      summary.append(caption, author);
      if (story.example) {
        const badge = document.createElement('small');
        badge.className = 'story-example';
        badge.textContent = '站内示例';
        summary.append(badge);
      }
      const score = document.createElement('span');
      score.className = 'rank-score';
      score.textContent = `热度 ${Number(rank.score).toLocaleString('zh-CN', {maximumFractionDigits:3})}`;
      open.append(position, summary, score);
      open.onclick = () => this.onOpen(rank.postId);
      row.append(open);
      this.list.append(row);
    }
    this.onSnapshot(ranks, posts);
  }

  message(text, retry = false) {
    this.signature = '';
    const row = document.createElement('li');
    row.className = 'rank-message';
    row.textContent = text;
    if (retry) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '重试';
      button.onclick = () => this.refresh().catch(() => {});
      row.append(button);
    }
    this.list.replaceChildren(row);
  }
}
