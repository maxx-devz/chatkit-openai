import AdminLayout from "../../../../../app/admin/layout";
import AdminShell from "../../../../../components/admin/admin-shell";
import AssistantBuilder from "../../../../../components/builder/assistant-builder";
import { DEFAULT_BUILDER_CONFIG } from "../../../../../lib/builder-config";

export default function AssistantSettingsFixture() {
  return (
    <AdminLayout>
      <AdminShell admin={{ id: "assistant-fixture-admin", name: "Fixture Administrator" }} active="builder" title="Assistant Settings">
        <AssistantBuilder initialData={{
          clients: [{ id: "1", name: "Northwind" }, { id: "2", name: "Blue Harbor" }],
          state: {
            clientId: "1",
            name: "Northwind",
            slug: "northwind",
            portalEnabled: true,
            aiEnabled: true,
            draft: { ...DEFAULT_BUILDER_CONFIG },
            live: Object.fromEntries(Object.entries(DEFAULT_BUILDER_CONFIG).reverse()),
            revision: 0,
            publishedVersion: 0,
            liveFingerprint: "northwind-live",
            history: [],
          },
        }} />
      </AdminShell>
    </AdminLayout>
  );
}
