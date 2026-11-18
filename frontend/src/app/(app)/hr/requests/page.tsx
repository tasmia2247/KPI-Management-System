"use client";

import { RequestsView } from "@/components/requests-view";
import { PageHeader } from "@/components/ui";

export default function HrApprovalsPage() {
  return (
    <>
      <PageHeader
        title="Approvals"
        description="Manager proposals that need an HR decision: new or changed KRA/KPI definitions, and revisions to tasks that already have progress."
      />
      <RequestsView />
    </>
  );
}
