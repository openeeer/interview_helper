import { BookOpen, MessageSquare, Mic, type LucideIcon } from "lucide-react";
import type { TabType } from "@/components/TabContext";

export interface WorkspaceTab {
  id: TabType;
  label: string;
  icon: LucideIcon;
  shortcutKey: string;
  description: string;
}

export const WORKSPACE_TABS: WorkspaceTab[] = [
  {
    id: "copilot",
    label: "Помощник",
    icon: Mic,
    shortcutKey: "C",
    description: "Транскрипция и ответы",
  },
  {
    id: "ask-ai",
    label: "Спросить ИИ",
    icon: MessageSquare,
    shortcutKey: "A",
    description: "Чат с контекстом и снимками",
  },
  {
    id: "notes",
    label: "Заметки",
    icon: BookOpen,
    shortcutKey: "N",
    description: "Сохранённые ответы и экспорт",
  },
];
