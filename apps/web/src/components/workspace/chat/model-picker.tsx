"use client";

import { Check, ChevronDown, Sparkles, Eye, Brain, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { trpc } from "@/lib/trpc";

const familyLabels: Record<string, string> = {
  claude: "Claude",
  gpt: "OpenAI",
  gemini: "Gemini",
  deepseek: "DeepSeek",
  llama: "Llama",
  other: "Other",
};

export function ModelPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (modelId: string) => void;
}) {
  const models = trpc.user.models.useQuery();
  const current = models.data?.find((m) => m.id === value);

  const grouped = (models.data ?? []).reduce<Record<string, typeof models.data>>((acc, m) => {
    (acc[m.family] ??= [] as unknown as typeof models.data)!.push(m);
    return acc;
  }, {});

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-xs">
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          <span className="max-w-28 truncate">{current?.label ?? value}</span>
          <ChevronDown className="h-3 w-3 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {Object.entries(grouped).map(([family, list]) => (
          <div key={family}>
            <DropdownMenuLabel>{familyLabels[family] ?? family}</DropdownMenuLabel>
            {list!.map((m) => (
              <DropdownMenuItem
                key={m.id}
                disabled={!m.available}
                onClick={() => m.available && onChange(m.id)}
                className="gap-2"
              >
                <span className="flex-1 truncate">{m.label}</span>
                {m.supportsVision && <Eye className="h-3 w-3 text-muted-foreground" />}
                {m.supportsReasoning && <Brain className="h-3 w-3 text-muted-foreground" />}
                {!m.available ? (
                  <Badge variant="secondary" className="gap-1 text-[9px]">
                    <Lock className="h-2.5 w-2.5" /> {m.minPlan}
                  </Badge>
                ) : m.id === value ? (
                  <Check className="h-4 w-4" />
                ) : null}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
