import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';

// 在阶段详情和交付历史回读正文。保留普通文本的空行，不发起图片请求或打开链接。
export const MarkdownText = memo(function MarkdownText({ text, prefix, file }: { text: string; prefix?: string; file?: boolean }) {
  if (!file && !/[*_`~]|\[|^[ \t]*(?:#{1,6}\s|>|[-+]\s|\d+[.)]\s)/m.test(text)) {
    return <div className="whitespace-pre-wrap break-words">{prefix}{text}</div>;
  }
  return <div className="sg-prose sg-writing-read break-words">
    {prefix}
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} skipHtml={file} rehypePlugins={file ? [rehypeSanitize] : []} components={{
      a: ({ children }) => <span className="sg-writing-link">{children}</span>,
      img: ({ alt }) => <span>{alt}</span>,
      input: ({ checked }) => <span>{checked ? '☑ ' : '☐ '}</span>,
    }}>{text}</ReactMarkdown>
  </div>;
});
