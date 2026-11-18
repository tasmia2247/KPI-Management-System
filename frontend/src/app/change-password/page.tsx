"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AuthCard } from "@/components/auth-card";
import { Alert, Button, ErrorAlert, Field, Input } from "@/components/ui";
import { api } from "@/lib/api";
import { useLogout, useMe } from "@/lib/session";

export default function ChangePasswordPage() {
  const router = useRouter();
  const client = useQueryClient();
  const { data } = useMe();
  const logout = useLogout();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const mismatch = confirm.length > 0 && password !== confirm;

  const change = useMutation({
    mutationFn: () =>
      api.post("/auth/change-password", { currentPassword: current, newPassword: password }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["me"] });
      router.replace("/dashboard");
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!mismatch) change.mutate();
  }

  return (
    <AuthCard title="Change your password" subtitle={data?.user.email}>
      <form onSubmit={submit} className="space-y-4">
        {data?.user.mustChangePassword && (
          <Alert tone="warning">You must choose a new password before continuing.</Alert>
        )}
        <ErrorAlert error={change.error} />
        <Field label="Current password" required>
          <Input type="password" autoComplete="current-password" required autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New password" required hint="At least 10 characters with upper-case, lower-case and a number.">
          <Input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label="Confirm new password" required hint={mismatch ? "The passwords do not match." : undefined}>
          <Input type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          <Button type="submit" loading={change.isPending} disabled={mismatch} className="flex-1">
            Change password
          </Button>
          {data?.user.mustChangePassword ? (
            <Button variant="secondary" onClick={logout}>Sign out</Button>
          ) : (
            <Button variant="secondary" onClick={() => router.back()}>Cancel</Button>
          )}
        </div>
      </form>
    </AuthCard>
  );
}
