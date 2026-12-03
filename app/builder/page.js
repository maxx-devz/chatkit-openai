import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { loadBuilder } from "@/lib/builder-data";
import AssistantBuilder from "@/components/builder/assistant-builder";
import styles from "@/components/builder/assistant-builder.module.css";
import AdminShell from "@/components/admin/admin-shell";
import { adminTheme } from "@/config/admin-theme";
export const dynamic = "force-dynamic";
export const metadata = { title: "AOC Assistant Settings", robots: { index: false, follow: false } };
export default async function BuilderPage({ searchParams }) {
  const { clientId } = await searchParams;
  let data;
  try { data = await loadBuilder(await headers(), typeof clientId === "string" ? clientId : undefined); }
  catch (error) {
    if (error?.publicDetails?.status === 401) redirect("/login");
    const missing = ["42P01", "42703"].includes(error?.code);
    return <main className={styles.unavailable}><h1>{missing ? "Finish assistant setup" : "Assistant settings unavailable"}</h1>
      <p>{missing ? "Run npm run builder:migrate against this deployment’s database, then reload this page." : error?.publicDetails?.message || "The builder could not connect. Please try again shortly."}</p>
      <Link href="/admin">Return to administrator portal</Link></main>;
  }
  return (
    <div style={adminTheme}>
      <AdminShell admin={data.admin} active="builder" title="Assistant Settings" description="Configure, test and publish the assistant for each client.">
        <AssistantBuilder key={data.state?.clientId} initialData={data} />
      </AdminShell>
    </div>
  );
}
