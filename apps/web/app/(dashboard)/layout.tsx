import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { listCompanies } from "@/lib/repo/companies";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const companies = session.user.orgId
    ? await listCompanies(session.user.orgId)
    : [];

  return (
    <AppShell
      user={{
        name: session.user.name ?? session.user.email ?? "User",
        email: session.user.email ?? "",
      }}
      role={session.user.role ?? "member"}
      companies={companies.map((c) => ({
        companyGuid: c.companyGuid,
        companyName: c.companyName,
        isActive: c.isActive,
      }))}
    >
      {children}
    </AppShell>
  );
}
