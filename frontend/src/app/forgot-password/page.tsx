"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AuthCard } from "@/components/auth-card";
import { Alert, Button, ErrorAlert, Field, Input } from "@/components/ui";
import { api } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const request = useMutation({
    mutationFn: () => api.post("/auth/forgot-password", { email }),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    request.mutate();
  }

  return (
    <AuthCard title="Reset your password" subtitle="We will email you a link to choose a new password.">
      {request.isSuccess ? (
        <Alert tone="success" title="Check your email">
          If an active account exists for {email}, a reset link has been sent. It is valid for 30
          minutes. If no email arrives, contact the Super Admin to reset your password.
        </Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <ErrorAlert error={request.error} />
          <Field label="Email" required>
            <Input type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Button type="submit" loading={request.isPending} className="w-full">
            Send reset link
          </Button>
        </form>
      )}
      <p className="mt-4 text-center text-sm">
        <Link href="/login" className="text-brand-600 hover:underline">Back to sign in</Link>
      </p>
    </AuthCard>
  );
}
