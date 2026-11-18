"use client";

import Link from "next/link";
import { RequestsView } from "@/components/requests-view";
import { Button, PageHeader } from "@/components/ui";

export default function ManagerRequestsPage() {
  return (
    <>
      <PageHeader
        title="My Requests"
        description="Status of the library requests and task revisions you have sent to HR."
        actions={<Link href="/hr/library"><Button variant="secondary">Open KRA/KPI Library</Button></Link>}
      />
      <RequestsView />
    </>
  );
}
