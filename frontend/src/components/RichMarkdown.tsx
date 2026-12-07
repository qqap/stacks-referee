import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

interface Props {
  content: string;
  className?: string;
  compact?: boolean;
}

/**
 * Replaces LaTeX `\cite{key1, key2}` spans with backtick-wrapped cite tokens
 * that our custom `code` renderer styles as sleek interactive cobalt citation pills.
 */
function preprocessCitations(md: string): string {
  return (md || '').replace(/\\cite[tp]?\{([^}]+)\}/g, (_match, inner: string) => {
    const keys = inner
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    return keys.map((k) => `\`cite:${k}\``).join(' ');
  });
}

const CodeBlock: React.FC<{ language?: string; text: string }> = ({ language, text }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className="my-3 rounded-lg overflow-hidden border border-[#283145] bg-[#0b0e14]">
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#131824] border-b border-[#222a3c] text-[10.5px] text-[#98a6bf]">
        <span className="font-mono uppercase tracking-wider">{language || 'code'}</span>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="inline-flex items-center gap-1 text-[#aebad0] hover:text-white"
        >
          {copied ? <Check className="w-3 h-3 text-[#4ade80]" /> : <Copy className="w-3 h-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-[12px] leading-relaxed text-[#dbe3f0] font-mono">
        <code>{text}</code>
      </pre>
    </div>
  );
};

export const RichMarkdown: React.FC<Props> = ({ content, className = '', compact = false }) => {
  const processed = preprocessCitations(content);

  return (
    <div
      className={`${
        compact ? 'text-[12.5px] leading-[1.6] space-y-2' : 'text-[13.5px] leading-[1.65] space-y-2.5'
      } text-[#e6ebf3] break-words ${className}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1 className="text-[18px] font-semibold text-white tracking-tight pt-2 pb-1 border-b border-[#252d3e] mt-3 first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-[15.5px] font-semibold text-[#f3f6fb] tracking-tight pt-2 pb-1 border-b border-[#222938] mt-3 first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-[14px] font-semibold text-[#9ec5ff] pt-1.5 mt-2 first:mt-0">
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className="text-[13px] font-semibold text-[#cbd5e1] pt-1 mt-1.5">{children}</h4>
          ),
          p: ({ children }) => <p className="text-[#e3e8f1] leading-[1.68]">{children}</p>,
          strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
          em: ({ children }) => <em className="italic text-[#cbd5e1]">{children}</em>,
          ul: ({ children }) => (
            <ul className="list-disc pl-5 space-y-1.5 text-[#dde3ee] marker:text-[#5aa0ff]">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal pl-5 space-y-1.5 text-[#dde3ee] marker:text-[#7ab3ff] marker:font-mono marker:text-[12px]">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-[1.6] pl-0.5">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-[#4f95ff] bg-[#141a26] px-3.5 py-2 rounded-r-md text-[#cbd5e1] my-2">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="border-[#242c3d] my-3" />,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="text-[#7ab3ff] hover:text-[#a8ceff] underline underline-offset-2"
            >
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto rounded-lg border border-[#293246]">
              <table className="w-full text-left border-collapse text-[12.5px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-[#161c29] text-[#cbd5e1]">{children}</thead>,
          tbody: ({ children }) => <tbody className="divide-y divide-[#202737]">{children}</tbody>,
          tr: ({ children }) => <tr className="hover:bg-[#151a25]/70">{children}</tr>,
          th: ({ children }) => (
            <th className="px-3 py-2 font-semibold text-[#e8edf6] border-b border-[#293246] whitespace-nowrap">
              {children}
            </th>
          ),
          td: ({ children }) => <td className="px-3 py-2 text-[#d5dceb] align-top">{children}</td>,
          pre: ({ children }) => <>{children}</>,
          code: ({ className: codeClass, children }) => {
            const raw = String(children ?? '').replace(/\n$/, '');
            const langMatch = /language-(\w+)/.exec(codeClass || '');
            const isBlock = Boolean(langMatch) || raw.includes('\n');
            if (isBlock) {
              return <CodeBlock language={langMatch?.[1]} text={raw} />;
            }
            if (raw.startsWith('cite:')) {
              const bibKey = raw.slice(5);
              return (
                <span
                  title={`Citation key: \\cite{${bibKey}}`}
                  className="inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded bg-[#182642] border border-[#32518a] text-[#93c5fd] font-mono text-[11.5px] align-baseline"
                >
                  {bibKey}
                </span>
              );
            }
            return (
              <code className="px-1.5 py-0.5 rounded bg-[#181e2c] border border-[#2a3347] text-[#a5ccf8] font-mono text-[12px]">
                {raw}
              </code>
            );
          },
        }}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
};
