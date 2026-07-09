"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { trpc } from "@/lib/trpc";

export default function SettingsPage() {
  const me = trpc.user.me.useQuery();
  const models = trpc.user.models.useQuery();
  const utils = trpc.useUtils();

  const [name, setName] = useState("");
  const [fontSize, setFontSize] = useState(14);
  const [tabSize, setTabSize] = useState(2);
  const [keymap, setKeymap] = useState("default");
  const [defaultModel, setDefaultModel] = useState("claude-sonnet-5");
  const [telemetry, setTelemetry] = useState(true);

  useEffect(() => {
    if (me.data) {
      setName(me.data.name ?? "");
      setFontSize(me.data.editorFontSize);
      setTabSize(me.data.editorTabSize);
      setKeymap(me.data.editorKeymap);
      setDefaultModel(me.data.defaultModelId);
    }
  }, [me.data]);

  const update = trpc.user.updateSettings.useMutation({
    onSuccess: () => {
      toast.success("Settings saved");
      void utils.user.me.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="mx-auto max-w-2xl px-6 py-8">
      <h1 className="mb-6 text-2xl font-bold tracking-tight">Settings</h1>

      <div className="space-y-6">
        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="mb-4 font-semibold">Profile</h2>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Display name</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Email</Label>
              <Input value={me.data?.email ?? ""} disabled />
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="mb-4 font-semibold">Editor</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Font size</Label>
              <Input
                type="number"
                min={10}
                max={24}
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value))}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Tab size</Label>
              <Input
                type="number"
                min={1}
                max={8}
                value={tabSize}
                onChange={(e) => setTabSize(Number(e.target.value))}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Keymap</Label>
              <Select value={keymap} onValueChange={setKeymap}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">Default</SelectItem>
                  <SelectItem value="vim">Vim</SelectItem>
                  <SelectItem value="emacs">Emacs</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Default model</Label>
              <Select value={defaultModel} onValueChange={setDefaultModel}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {models.data
                    ?.filter((m) => m.available)
                    .map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.label}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-semibold">Product analytics</h2>
              <p className="text-sm text-muted-foreground">
                Help improve LiveStudio with anonymous usage data.
              </p>
            </div>
            <Switch checked={telemetry} onCheckedChange={setTelemetry} />
          </div>
        </section>

        <div className="flex justify-end">
          <Button
            onClick={() =>
              update.mutate({
                name: name.trim() || undefined,
                editorFontSize: fontSize,
                editorTabSize: tabSize,
                editorKeymap: keymap as "default" | "vim" | "emacs",
                defaultModelId: defaultModel,
                telemetryEnabled: telemetry,
              })
            }
            disabled={update.isPending}
            className="gap-2"
          >
            {update.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Save changes
          </Button>
        </div>
      </div>
    </div>
  );
}
