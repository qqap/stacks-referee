import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { Check, Copy, FileText } from 'lucide-react';

export interface InlineCitationRef {
  kind: 'bib_key' | 'arxiv' | 'doi';
  value: string;
}

interface Props {
  content: string;
  className?: string;
  compact?: boolean;
  onPreviewCitation?: (ref: InlineCitationRef) => void;
}

/**
 * 1. Normalizes `\[...\]` -> `$$...$$` and `\(...\)` -> `$...$` outside fenced/inline code blocks
 *    so KaTeX renders all standard LaTeX math notations seamlessly.
 * 2. Replaces LaTeX `\cite{key1, key2}` spans with backtick-wrapped cite tokens styled as cobalt pills.
 */
function preprocessMarkdown(md: string): string {
  const src = md || '';
  // Split around fenced code blocks so we never mutate code samples
  const parts = src.split(/(```[\s\S]*?```)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part; // inside fenced code block
      let out = part;
      // Display math \[ ... \] -> $$ ... $$
      out = out.replace(/\\\[([\s\S]+?)\\\]/g, (_m, inner: string) => `\n$$\n${inner.trim()}\n$$\n`);
      // Inline math \( ... \) -> $...$
      out = out.replace(/\\\((.+?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);
      // Citations \cite{a, b} -> clickable cobalt cite pills
      out = out.replace(/\\cite[tp]?\{([^}]+)\}/g, (_match, inner: string) => {
        const keys = inner
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean);
        return keys.map((k) => `\`cite:${k}\``).join(' ');
      });
      // Inline arXiv:2502.14258 (whether plain or already inside backticks) -> clickable arxiv pill
      out = out.replace(/`?arXiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?)`?/gi, (_m, id: string) => `\`arxiv:${id}\``);
      // Inline DOI: 10.xxxx/... (plain or backtick-wrapped, trimming trailing punctuation) -> clickable doi pill
      out = out.replace(
        /`?DOI:\s*(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)`?/gi,
        (_m, doiRaw: string) => {
          const clean = doiRaw.replace(/[.,;)\]]+$/, '');
          const trail = doiRaw.slice(clean.length);
          return `\`doi:${clean}\`${trail}`;
        }
      );
      return out;
    })
    .join('');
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

export const RichMarkdown: React.FC<Props> = ({ content, className = '', compact = false, onPreviewCitation }) => {
  const processed = preprocessMarkdown(content);

  return (
    <div
      className={`${
        compact ? 'text-[12.5px] leading-[1.62] space-y-2' : 'text-[13.5px] leading-[1.68] space-y-2.5'
      } text-[#e6ebf3] break-words rich-md-katex ${className}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false }]]}
        components={{
          h1: ({ children }) => (
            <h1 className={`${compact ? 'text-[14.5px] pt-1 mt-2' : 'text-[18px] pt-2 mt-3'} font-semibold text-white tracking-tight pb-1 border-b border-[#252d3e] first:mt-0`}>
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className={`${compact ? 'text-[13.5px] pt-1 mt-2' : 'text-[15.5px] pt-2 mt-3'} font-semibold text-[#f3f6fb] tracking-tight pb-1 border-b border-[#222938] first:mt-0`}>
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className={`${compact ? 'text-[12.5px] pt-1 mt-1.5' : 'text-[14px] pt-1.5 mt-2'} font-semibold text-[#9ec5ff] first:mt-0`}>
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className={`${compact ? 'text-[12px] pt-0.5 mt-1' : 'text-[13px] pt-1 mt-1.5'} font-semibold text-[#cbd5e1]`}>{children}</h4>
          ),
          p: ({ children }) => <p className={`${compact ? 'text-[#dce3ef] leading-[1.62]' : 'text-[#e3e8f1] leading-[1.68]'}`}>{children}</p>,
          strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
          em: ({ children }) => <em className="italic text-[#cbd5e1]">{children}</em>,
          ul: ({ children }) => (
            <ul className={`list-disc pl-4 ${compact ? 'space-y-1' : 'space-y-1.5'} text-[#dde3ee] marker:text-[#5aa0ff]`}>{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className={`list-decimal pl-4 ${compact ? 'space-y-1' : 'space-y-1.5'} text-[#dde3ee] marker:text-[#7ab3ff] marker:font-mono marker:text-[11.5px]`}>
              {children}
            </ol>
          ),
          li: ({ children }) => <li className={`${compact ? 'leading-[1.58]' : 'leading-[1.62]'} pl-0.5`}>{children}</li>,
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
            const renderCitePill = (kind: InlineCitationRef['kind'], value: string, label: string, titleText: string) => {
              const cls =
                'inline-flex items-center gap-1 px-1.5 py-0.2 mx-0.5 rounded bg-[#182642] border border-[#32518a] text-[#93c5fd] hover:bg-[#223661] hover:text-white hover:border-[#5aa0ff] font-mono text-[11.5px] align-baseline transition-colors cursor-pointer';
              if (onPreviewCitation) {
                return (
                  <button
                    type="button"
                    onClick={() => onPreviewCitation({ kind, value })}
                    title={`${titleText} — click for 1-click PDF preview`}
                    className={cls}
                  >
                    <FileText className="w-2.5 h-2.5 shrink-0 opacity-85" />
                    {label}
                  </button>
                );
              }
              return (
                <span title={titleText} className={cls}>
                  {label}
                </span>
              );
            };
            if (raw.startsWith('cite:')) {
              const bibKey = raw.slice(5);
              return renderCitePill('bib_key', bibKey, bibKey, `Citation key: \\cite{${bibKey}}`);
            }
            if (raw.startsWith('arxiv:')) {
              const axId = raw.slice(6);
              return renderCitePill('arxiv', axId, `arXiv:${axId}`, `arXiv:${axId}`);
            }
            if (raw.startsWith('doi:')) {
              const doiVal = raw.slice(4);
              return renderCitePill('doi', doiVal, `DOI:${doiVal}`, `DOI ${doiVal}`);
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
