"use client";

import { Check, Copy } from "lucide-react";
import { Highlight, themes } from "prism-react-renderer";
import { useEffect, useRef, useState } from "react";
import { copyToClipboard } from "@/lib/copy-to-clipboard";

interface MarkdownCodeBlockProps {
  code: string;
  language?: string;
}

const LANGUAGE_NAMES: Record<string, string> = {
  bash: "Bash",
  c: "C",
  cpp: "C++",
  cs: "C#",
  csharp: "C#",
  css: "CSS",
  dockerfile: "Dockerfile",
  go: "Go",
  graphql: "GraphQL",
  html: "HTML",
  java: "Java",
  javascript: "JavaScript",
  js: "JavaScript",
  json: "JSON",
  jsx: "JSX",
  kotlin: "Kotlin",
  markdown: "Markdown",
  md: "Markdown",
  php: "PHP",
  plaintext: "Текст",
  powershell: "PowerShell",
  ps1: "PowerShell",
  py: "Python",
  python: "Python",
  ruby: "Ruby",
  rust: "Rust",
  sh: "Shell",
  shell: "Shell",
  sql: "SQL",
  swift: "Swift",
  text: "Текст",
  ts: "TypeScript",
  tsx: "TSX",
  typescript: "TypeScript",
  xml: "XML",
  yaml: "YAML",
  yml: "YAML",
};

const PRISM_ALIASES: Record<string, string> = {
  cs: "csharp",
  html: "markup",
  js: "javascript",
  md: "markdown",
  ps1: "powershell",
  py: "python",
  sh: "bash",
  shell: "bash",
  ts: "typescript",
  xml: "markup",
  yml: "yaml",
};

function getLanguageLabel(language?: string): string {
  if (!language) return "Код";
  const normalized = language.toLowerCase();
  return LANGUAGE_NAMES[normalized] ?? language;
}

export function MarkdownCodeBlock({
  code,
  language,
}: MarkdownCodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const normalizedLanguage = language?.toLowerCase() ?? "text";
  const prismLanguage = PRISM_ALIASES[normalizedLanguage] ?? normalizedLanguage;

  useEffect(() => {
    return () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    };
  }, []);

  async function copyCode() {
    const didCopy = await copyToClipboard(code);
    if (didCopy) {
      setCopied(true);
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setCopied(false), 1800);
    } else {
      setCopied(false);
    }
  }

  return (
    <div className="not-prose my-3 overflow-hidden rounded-lg border border-border-subtle bg-surface-inset text-text-primary shadow-sm">
      <div className="flex min-h-9 items-center justify-between gap-3 border-b border-border-subtle bg-surface-overlay px-3 py-1.5">
        <span className="truncate text-[11px] font-medium text-text-secondary">
          {getLanguageLabel(language)}
        </span>
        <button
          type="button"
          onClick={() => void copyCode()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded px-1.5 py-1 text-[11px] text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={copied ? "Скопировано" : "Копировать код"}
          aria-label={copied ? "Код скопирован" : "Копировать код"}
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-accent-text" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          <span>{copied ? "Готово" : "Копировать"}</span>
        </button>
      </div>

      <Highlight
        theme={themes.vsDark}
        code={code}
        language={prismLanguage}
      >
        {({ tokens, getLineProps, getTokenProps }) => (
          <pre className="custom-scrollbar m-0 overflow-x-auto bg-transparent p-3 font-mono text-[13px] leading-6">
            <code>
              {tokens.map((line, lineIndex) => (
                <span
                  key={lineIndex}
                  {...getLineProps({ line })}
                  className="block min-w-max"
                >
                  {line.map((token, tokenIndex) => (
                    <span
                      key={tokenIndex}
                      {...getTokenProps({ token })}
                    />
                  ))}
                </span>
              ))}
            </code>
          </pre>
        )}
      </Highlight>
    </div>
  );
}
