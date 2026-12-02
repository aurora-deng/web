const languages = {teen:'青少年', student:'高校学生', adult:'成年学习者'};

export const bookFormat = {
  type:'object', required:['title', 'sections'], additionalProperties:false,
  properties:{
    title:{type:'string', minLength:1, maxLength:100},
    sections:{type:'array', minItems:2, maxItems:6, items:{
      type:'object', required:['heading', 'text'], additionalProperties:false,
      properties:{heading:{type:'string', minLength:1, maxLength:80}, text:{type:'string', minLength:1, maxLength:8000}},
    }},
  },
};

export function bookPrompt(topic, audience, field) {
  const direction = topic.trim(), major = field.trim();
  if (!direction || !major || direction.length > 120 || major.length > 120 || !Object.hasOwn(languages, audience))
    throw new Error('请填写主题、目标读者和专业方向');
  return [
    {role:'system', content:'根据用户选的主题、读者和专业写一份中文专题读物草稿。用符合读者程度的例子和专业用语，把复习题写在章内正文。不要编造引用。只输出 JSON，格式为 {"title":"...","sections":[{"heading":"...","text":"..."}]}，2 至 6 章。书名和章名各占一行。正文使用纯文本，不添加新的标题标记。'},
    {role:'user', content:JSON.stringify({主题:direction, 读者:languages[audience], 专业:major})},
  ];
}

export function renderBookDraft(reply) {
  const raw = reply.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1');
  let value;
  try { value = JSON.parse(raw); } catch { throw new Error('本机模型没有输出可读的章节结构，请缩小主题后重试'); }
  const line = (text, max) => typeof text === 'string' && text.trim() && text.trim().length <= max && !/[\r\n]/.test(text);
  if (!value || !line(value.title, 100) || !Array.isArray(value.sections) || value.sections.length < 2 || value.sections.length > 6)
    throw new Error('草稿需要有效书名和 2 至 6 个章节');
  const chapters = value.sections.map(section => {
    if (!section || !line(section.heading, 80) || typeof section.text !== 'string' || !section.text.trim() || section.text.length > 8000)
      throw new Error('章节标题或内容超出限制');
    return `## ${section.heading.trim()}\n\n${section.text.trim().replace(/^\s*#{1,6}\s+/gm, '')}`;
  });
  return `# ${value.title.trim()}\n\n本机模型生成的草稿，请核对事实后使用。\n\n${chapters.join('\n\n')}\n`;
}
