"use client";

import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { MarkdownCodeBlock } from "@/components/ui/MarkdownCodeBlock";

// Tightened schema: disallow raw HTML, images (we don't need them in AI
// responses), and scheme-unsafe URLs. Keeps the common GFM output.
const schema = {
  ...defaultSchema,
  tagNames: (defaultSchema.tagNames ?? []).filter((t) => t !== "img"),
  attributes: {
    ...defaultSchema.attributes,
    // remark-math marks the temporary <code> nodes with these classes.
    // Preserve only those markers through sanitization; rehype-katex then
    // replaces them with its generated, non-user-authored MathML/HTML tree.
    code: [["className", /^language-./, "math-inline", "math-display"]],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: ["http", "https", "mailto"],
    src: ["http", "https"],
  },
};

function safeUrlTransform(url: string): string {
  const trimmed = (url ?? "").trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    (lower.startsWith("data:") && !lower.startsWith("data:image/"))
  ) {
    return "";
  }
  return trimmed;
}

const LATEX_MARKER = /\\[a-zA-Z]+|[_^=]|(?:\d|[a-zA-Z])\s*[+*/-]\s*(?:\d|[a-zA-Z])/;

/**
 * remark-math intentionally accepts dollar delimiters, while models sometimes
 * return the equivalent LaTeX delimiters or omit their backslashes entirely.
 * Normalize those common variants before Markdown parsing so KaTeX receives
 * an actual math node instead of plain square-bracket text.
 */
export function normalizeMathDelimiters(markdown: string): string {
  const withStandardDelimiters = markdown
    .replace(/\\\[\s*([\s\S]*?)\s*\\\]/g, (_match, formula: string) =>
      `\n$$\n${formula.trim()}\n$$\n`,
    )
    .replace(/\\\((.*?)\\\)/g, (_match, formula: string) =>
      `$${formula.trim()}$`,
    );

  return withStandardDelimiters
    .split(/\r?\n/)
    .map((line) => {
      const bracketedFormula = line.trim().match(/^\[\s*(.+?)\s*\]$/);
      if (!bracketedFormula || !LATEX_MARKER.test(bracketedFormula[1])) {
        return line;
      }

      const indentation = line.match(/^\s*/)?.[0] ?? "";
      return `${indentation}$$\n${bracketedFormula[1]}\n${indentation}$$`;
    })
    .join("\n");
}

type SafeMarkdownProps = Omit<
  Options,
  "remarkPlugins" | "rehypePlugins" | "urlTransform"
> & {
  children: string;
};

const markdownComponents: Components = {
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children, ...props }) => {
    const language = /(?:^|\s)language-([^\s]+)/.exec(className ?? "")?.[1];
    const content = String(children);
    const isBlock = Boolean(language) || content.includes("\n");

    if (isBlock) {
      return (
        <MarkdownCodeBlock
          code={content.replace(/\n$/, "")}
          language={language}
        />
      );
    }

    return (
      <code className={className} {...props}>
        {children}
      </code>
    );
  },
};

export default function SafeMarkdown(props: SafeMarkdownProps) {
  const { children, components, ...markdownProps } = props;

  return (
    <ReactMarkdown
      {...markdownProps}
      components={{ ...components, ...markdownComponents }}
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[[rehypeSanitize, schema], [rehypeKatex, { strict: false }]]}
      urlTransform={safeUrlTransform}
    >
      {normalizeMathDelimiters(children)}
    </ReactMarkdown>
  );
}
