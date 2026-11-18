"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { AuthCard } from "@/components/auth-card";
import { Alert, Button, ErrorAlert, Field, Input, Spinner } from "@/components/ui";
import { api } from "@/lib/api";

function ResetForm() {
  const token = useSearchParams().get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const reset = useMutation({
    mutationFn: () => api.post("/auth/reset-password", { token, newPassword: password }),
  });
  const mismatch = confirm.length > 0 && password !== confirm;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!mismatch) reset.mutate();
  }

  if (!token) {
    return <Alert tone="danger" title="This reset link is not valid.">Request a new link from the sign-in page.</Alert>;
  }
  if (reset.isSuccess) {
    return (
      <Alert tone="success" title="Password changed">
        You can now <Link href="/login" className="font-medium underline">sign in</Link> with your new password.
      </Alert>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <ErrorAlert error={reset.error} />
      <Field label="New password" required hint="At least 10 characters with upper-case, lower-case and a number.">
        <Input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Field label="Confirm new password" required hint={mismatch ? "The passwords do not match." : undefined}>
        <Input type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </Field>
      <Button type="submit" loading={reset.isPending} disabled={mismatch} className="w-full">
        Set new password
      </Button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthCard title="Choose a new password">
      <Suspense fallback={<Spinner />}>
        <ResetForm />
      </Suspense>
    </AuthCard>
  );
}
