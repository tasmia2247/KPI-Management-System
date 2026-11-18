"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert, Button, Card, ErrorAlert, Field, Input, Loadable, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";

type Settings = Record<string, number | string[]>;

const NUMBERS: [key: string, label: string, hint: string][] = [
  ["security.sessionIdleMinutes", "Session idle timeout (minutes)", "Users are signed out after this long without activity (5–720)."],
  ["security.maxFailedLogins", "Failed sign-ins before lockout", "3–20 attempts."],
  ["security.lockoutMinutes", "Lockout duration (minutes)", "1–1440."],
  ["security.passwordMinLength", "Minimum password length", "8–64 characters; upper-case, lower-case and a number are always required."],
  ["upload.maxFileSizeMb", "Maximum evidence file size (MB)", "1–50."],
];

export default function SettingsPage() {
  const client = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-settings"], queryFn: () => api.get<Settings>("/admin/settings") });
  const [form, setForm] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  const [seededFrom, setSeededFrom] = useState<Settings | undefined>();
  if (data && data !== seededFrom) {
    setSeededFrom(data);
    setForm(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v)])));
  }

  const save = useMutation({
    mutationFn: () =>
      api.patch<Settings>("/admin/settings", {
        settings: {
          ...Object.fromEntries(NUMBERS.map(([k]) => [k, Number(form[k])])),
          "upload.allowedExtensions": (form["upload.allowedExtensions"] ?? "")
            .split(",").map((s) => s.trim().toLowerCase().replace(/^\./, "")).filter(Boolean),
        },
      }),
    onSuccess: () => { setSaved(true); void client.invalidateQueries({ queryKey: ["admin-settings"] }); },
  });
  const set = (k: string, v: string) => { setSaved(false); setForm((f) => ({ ...f, [k]: v })); };

  return (
    <>
      <PageHeader
        title="System Settings"
        description="Technical security and upload settings. KPI scoring rules are not here: they belong to HR's Scoring Policy and cannot be changed by the Super Admin."
      />
      <Loadable isLoading={isLoading} error={error}>
        <Card className="max-w-3xl">
          <div className="space-y-4">
            {saved && <Alert tone="success">Settings saved. Changes are recorded in the audit trail.</Alert>}
            <ErrorAlert error={save.error} />
            <div className="grid gap-4 sm:grid-cols-2">
              {NUMBERS.map(([key, text, hint]) => (
                <Field key={key} label={text} hint={hint}>
                  <Input type="number" value={form[key] ?? ""} onChange={(e) => set(key, e.target.value)} />
                </Field>
              ))}
            </div>
            <Field label="Allowed evidence file types" hint="Comma-separated extensions. Supported: pdf, png, jpg, jpeg, docx, xlsx, pptx, csv, txt.">
              <Input value={form["upload.allowedExtensions"] ?? ""} onChange={(e) => set("upload.allowedExtensions", e.target.value)} />
            </Field>
            <Button loading={save.isPending} onClick={() => save.mutate()}>Save settings</Button>
          </div>
        </Card>
      </Loadable>
    </>
  );
}
